import type { GraphBlob, GraphInputFormat, Prisma, PrismaClient, UserGraph } from '@prisma/client';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';

export type UserGraphWithBlob = UserGraph & { graphBlob: GraphBlob };

/**
 * Deletes a GraphBlob (and any soft-deleted UserGraph rows still pointing to it
 * due to ON DELETE RESTRICT) only when active UserGraph, ComputationJob, and
 * ComputationCache reference counts are all zero.
 */
export async function purgeUnreferencedGraphBlob(
  prisma: PrismaClient,
  graphBlobId: string,
  graphHash?: string
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const hashToLock =
      graphHash ??
      (
        await tx.graphBlob.findUnique({
          where: { id: graphBlobId },
          select: { graphHash: true },
        })
      )?.graphHash;
    if (!hashToLock) {
      return false;
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(2, hashtext(${hashToLock}))`;
    const [activeGraphRefs, jobRefs, cacheRefs] = await Promise.all([
      tx.userGraph.count({ where: { graphBlobId, deletedAt: null } }),
      tx.computationJob.count({ where: { graphBlobId } }),
      tx.computationCache.count({ where: { graphBlobId } }),
    ]);
    if (activeGraphRefs > 0 || jobRefs > 0 || cacheRefs > 0) {
      return false;
    }

    // Remove soft-deleted UserGraph rows so ON DELETE RESTRICT allows purging the unreferenced GraphBlob.
    await tx.userGraph.deleteMany({
      where: { graphBlobId, deletedAt: { not: null } },
    });
    const deleted = await tx.graphBlob.deleteMany({
      where: { id: graphBlobId },
    });
    return deleted.count > 0;
  });
}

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
    requireExistingBlob?: boolean;
    replacesStorageKey?: string;
  }): Promise<{ userGraph: UserGraphWithBlob; blobStorageKeyUsed: string } | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1, hashtext(${params.userGraph.userId}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(2, hashtext(${params.blob.graphHash}))`;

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

      let blob: GraphBlob;
      if (params.requireExistingBlob) {
        const existing = await tx.graphBlob.findUnique({
          where: { graphHash: params.blob.graphHash },
        });
        if (!existing) {
          return null;
        }
        blob = existing;
      } else {
        await tx.graphBlob.createMany({
          data: [params.blob],
          skipDuplicates: true,
        });

        blob = await tx.graphBlob.findUniqueOrThrow({
          where: { graphHash: params.blob.graphHash },
        });
        if (blob.storageKey === params.replacesStorageKey) {
          blob = await tx.graphBlob.update({
            where: { id: blob.id },
            data: { storageKey: params.blob.storageKey, sizeBytes: params.blob.sizeBytes },
          });
        }
      }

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

  async softDeleteUserGraph(
    id: string,
    userId: string
  ): Promise<{
    graphBlobId: string;
    graphHash: string;
    labelMapStorageKey: string | null;
    blobStorageKey: string;
  } | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.userGraph.findFirst({
        where: { id, userId, deletedAt: null },
        select: {
          id: true,
          graphBlobId: true,
          labelMapStorageKey: true,
          graphBlob: { select: { storageKey: true, graphHash: true } },
        },
      });
      if (!existing) return null;

      const res = await tx.userGraph.updateMany({
        where: { id, userId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (res.count !== 1) return null;

      return {
        graphBlobId: existing.graphBlobId,
        graphHash: existing.graphBlob.graphHash,
        labelMapStorageKey: existing.labelMapStorageKey,
        blobStorageKey: existing.graphBlob.storageKey,
      };
    });
  }

  async isLabelMapReferenced(labelMapStorageKey: string): Promise<boolean> {
    const [activeGraphRefs, jobRefs] = await Promise.all([
      this.prisma.userGraph.count({
        where: { labelMapStorageKey, deletedAt: null },
      }),
      this.prisma.computationJob.count({
        where: { labelMapStorageKey },
      }),
    ]);
    return activeGraphRefs > 0 || jobRefs > 0;
  }

  async deleteBlobIfUnreferenced(graphBlobId: string, graphHash?: string): Promise<boolean> {
    return purgeUnreferencedGraphBlob(this.prisma, graphBlobId, graphHash);
  }
}
