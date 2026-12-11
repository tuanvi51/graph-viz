import type { GraphBlob, GraphInputFormat, Prisma, PrismaClient, UserGraph } from '@prisma/client';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';

export type UserGraphWithBlob = UserGraph & { graphBlob: GraphBlob };

export class GraphsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findBlobByHash(graphHash: string): Promise<GraphBlob | null> {
    return this.prisma.graphBlob.findUnique({ where: { graphHash } });
  }

  async ensureBlobAndCreateUserGraphWithQuota(params: {
    blob: {
      graphHash: string;
      directed: boolean;
      weighted: boolean;
      hasNegativeEdge: boolean;
      vertexCount: number;
      edgeCount: number;
      sizeBytes: bigint;
      storageKey: string;
    };
    userGraph: {
      userId: string;
      title: string;
      originalFilename?: string | null;
      inputFormat: GraphInputFormat;
      labelMapStorageKey?: string | null;
      metadata?: Record<string, unknown>;
    };
    defaultMaxStorageBytes: bigint;
  }): Promise<{ userGraph: UserGraphWithBlob; blobStorageKeyUsed: string }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.userGraph.userId}))`;

      const quota = await tx.userQuota.findUnique({
        where: { userId: params.userGraph.userId },
      });
      const maxStorageBytes = quota?.maxStorageBytes ?? params.defaultMaxStorageBytes;

      const existingGraphs = await tx.userGraph.findMany({
        where: { userId: params.userGraph.userId, deletedAt: null },
        select: { graphBlob: { select: { sizeBytes: true } } },
      });
      const usedBytes = existingGraphs.reduce(
        (acc, item) => acc + item.graphBlob.sizeBytes,
        0n
      );

      if (usedBytes + params.blob.sizeBytes > maxStorageBytes) {
        throw new AppError(
          429,
          ERROR_CODES.QUOTA_EXCEEDED,
          'Bạn đã vượt hạn mức dung lượng lưu trữ đồ thị cho phép'
        );
      }

      await tx.graphBlob.createMany({
        data: [params.blob],
        skipDuplicates: true,
      });

      const blob = await tx.graphBlob.findUniqueOrThrow({
        where: { graphHash: params.blob.graphHash },
      });

      const userGraph = await tx.userGraph.create({
        data: {
          userId: params.userGraph.userId,
          graphBlobId: blob.id,
          title: params.userGraph.title,
          originalFilename: params.userGraph.originalFilename ?? null,
          inputFormat: params.userGraph.inputFormat,
          labelMapStorageKey: params.userGraph.labelMapStorageKey ?? null,
          metadata: (params.userGraph.metadata as Prisma.InputJsonValue | undefined) ?? undefined,
        },
        include: { graphBlob: true },
      });

      return { userGraph, blobStorageKeyUsed: blob.storageKey };
    });
  }

  async listUserGraphs(
    userId: string,
    options: { cursor?: string; limit: number }
  ): Promise<{ items: UserGraphWithBlob[]; nextCursor: string | null }> {
    const rows = await this.prisma.userGraph.findMany({
      where: { userId, deletedAt: null },
      include: { graphBlob: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: options.limit + 1,
      ...(options.cursor
        ? {
            cursor: { id: options.cursor },
            skip: 1,
          }
        : {}),
    });

    const hasMore = rows.length > options.limit;
    const items = hasMore ? rows.slice(0, options.limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return { items, nextCursor };
  }

  findUserGraphById(id: string): Promise<UserGraphWithBlob | null> {
    return this.prisma.userGraph.findFirst({
      where: { id, deletedAt: null },
      include: { graphBlob: true },
    });
  }

  async softDeleteUserGraph(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.userGraph.updateMany({
      where: { id, userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return res.count === 1;
  }
}
