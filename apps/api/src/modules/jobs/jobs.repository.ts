import {
  Prisma,
  type CacheScope,
  type ComputationJob,
  type GraphBlob,
  type PrismaClient,
  type UserGraph,
} from '@prisma/client';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';

export type ComputationJobWithRelations = ComputationJob & {
  userGraph: Pick<UserGraph, 'id' | 'title'> | null;
  graphBlob: GraphBlob;
};

export type SubmitJobAtomicResult =
  | { kind: 'IDEMPOTENT_REPLAY'; statusCode: number; responseBody: unknown }
  | { kind: 'CACHE_HIT'; job: ComputationJobWithRelations }
  | { kind: 'ENQUEUED'; job: ComputationJobWithRelations };

export class JobsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findUserGraphForJob(graphId: string) {
    return this.prisma.userGraph.findFirst({
      where: { id: graphId, deletedAt: null },
      include: { graphBlob: true },
    });
  }

  findValidCacheByKey(cacheKey: string) {
    const now = new Date();
    return this.prisma.computationCache.findFirst({
      where: {
        cacheKey,
        outputStorageKey: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  }

  async submitJobAtomic(params: {
    userId: string;
    userGraphId: string;
    graphBlobId: string;
    labelMapStorageKey: string | null;
    requestedAlgorithmId: string;
    resolvedAlgorithmId: string;
    normalizedParams: Record<string, unknown>;
    cacheScope: CacheScope;
    cacheKey: string;
    paramsHash: string;
    algoVersion: number;
    maxConcurrentJobs: number;
    defaultArtifactTtlDays: number;
    derivedHit?: {
      summaryJson: Record<string, unknown>;
      previewSubgraphJson: Record<string, unknown> | null;
      outputStorageKey: string;
    };
    idempotency?: {
      operation: string;
      key: string;
      requestHash: string;
      ttlHours?: number;
    };
    verifyArtifactExists: (storageKey: string) => Promise<boolean>;
    verifyGraphInputExists: () => Promise<boolean>;
    isQueueFull: () => boolean | Promise<boolean>;
    maxQueueDepth: number;
    serializeJobDto: (job: ComputationJobWithRelations) => unknown;
  }): Promise<SubmitJobAtomicResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.userId}))`;

      const now = new Date();

      if (params.idempotency) {
        const existingIdem = await tx.idempotencyRecord.findUnique({
          where: {
            userId_operation_key: {
              userId: params.userId,
              operation: params.idempotency.operation,
              key: params.idempotency.key,
            },
          },
        });

        if (existingIdem) {
          if (existingIdem.expiresAt > now) {
            if (existingIdem.requestHash !== params.idempotency.requestHash) {
              throw new AppError(
                409,
                ERROR_CODES.CONFLICT,
                'Idempotency-Key đã được dùng cho một yêu cầu khác'
              );
            }
            return {
              kind: 'IDEMPOTENT_REPLAY',
              statusCode: existingIdem.responseStatus,
              responseBody: existingIdem.responseBody,
            };
          }
          await tx.idempotencyRecord.delete({ where: { id: existingIdem.id } });
        }
      }

      const cached = await tx.computationCache.findUnique({
        where: { cacheKey: params.cacheKey },
      });

      const isCacheValid =
        cached !== null &&
        cached.outputStorageKey !== null &&
        (!cached.expiresAt || cached.expiresAt > now) &&
        (await params.verifyArtifactExists(cached.outputStorageKey));

      if (isCacheValid && cached && cached.outputStorageKey) {
        await tx.computationCache.update({
          where: { id: cached.id },
          data: { lastAccessedAt: now },
        });

        const fallbackExpiresAt = new Date(
          now.getTime() + params.defaultArtifactTtlDays * 24 * 60 * 60 * 1000
        );

        const job = await tx.computationJob.create({
          data: {
            userId: params.userId,
            userGraphId: params.userGraphId,
            graphBlobId: params.graphBlobId,
            cacheId: cached.id,
            cacheScope: params.cacheScope,
            labelMapStorageKey: params.labelMapStorageKey,
            outputStorageKey: cached.outputStorageKey,
            artifactExpiresAt: cached.expiresAt ?? fallbackExpiresAt,
            requestedAlgorithmId: params.requestedAlgorithmId,
            resolvedAlgorithmId: params.resolvedAlgorithmId,
            params: params.normalizedParams as Prisma.InputJsonValue,
            status: 'COMPLETED',
            cacheHit: true,
            summaryJson: cached.summaryJson as Prisma.InputJsonValue,
            ...(cached.previewSubgraphJson
              ? { previewSubgraphJson: cached.previewSubgraphJson as Prisma.InputJsonValue }
              : {}),
            startedAt: now,
            completedAt: now,
          },
          include: {
            userGraph: { select: { id: true, title: true } },
            graphBlob: true,
          },
        });

        if (params.idempotency) {
          const ttlHours = params.idempotency.ttlHours ?? 24;
          await tx.idempotencyRecord.create({
            data: {
              userId: params.userId,
              operation: params.idempotency.operation,
              key: params.idempotency.key,
              requestHash: params.idempotency.requestHash,
              responseStatus: 200,
              responseBody: { job: params.serializeJobDto(job) } as Prisma.InputJsonValue,
              resourceId: job.id,
              expiresAt: new Date(now.getTime() + ttlHours * 60 * 60 * 1000),
            },
          });
        }

        return { kind: 'CACHE_HIT', job };
      }

      if (!isCacheValid && params.derivedHit) {
        const fallbackExpiresAt = new Date(
          now.getTime() + params.defaultArtifactTtlDays * 24 * 60 * 60 * 1000
        );
        const previewVal = params.derivedHit.previewSubgraphJson
          ? (params.derivedHit.previewSubgraphJson as Prisma.InputJsonValue)
          : undefined;

        const cache = await tx.computationCache.upsert({
          where: { cacheKey: params.cacheKey },
          create: {
            cacheKey: params.cacheKey,
            scope: params.cacheScope,
            ownerUserId: params.cacheScope === 'PRIVATE' ? params.userId : null,
            graphBlobId: params.graphBlobId,
            algorithmId: params.resolvedAlgorithmId,
            paramsHash: params.paramsHash,
            algoVersion: params.algoVersion,
            summaryJson: params.derivedHit.summaryJson as Prisma.InputJsonValue,
            ...(previewVal ? { previewSubgraphJson: previewVal } : {}),
            outputStorageKey: params.derivedHit.outputStorageKey,
            computeTimeMs: 0,
            lastAccessedAt: now,
            expiresAt: fallbackExpiresAt,
          },
          update: {
            scope: params.cacheScope,
            ownerUserId: params.cacheScope === 'PRIVATE' ? params.userId : null,
            graphBlobId: params.graphBlobId,
            algorithmId: params.resolvedAlgorithmId,
            paramsHash: params.paramsHash,
            algoVersion: params.algoVersion,
            summaryJson: params.derivedHit.summaryJson as Prisma.InputJsonValue,
            previewSubgraphJson: previewVal ?? Prisma.DbNull,
            outputStorageKey: params.derivedHit.outputStorageKey,
            computeTimeMs: 0,
            lastAccessedAt: now,
            expiresAt: fallbackExpiresAt,
          },
        });

        const job = await tx.computationJob.create({
          data: {
            userId: params.userId,
            userGraphId: params.userGraphId,
            graphBlobId: params.graphBlobId,
            cacheId: cache.id,
            cacheScope: params.cacheScope,
            labelMapStorageKey: params.labelMapStorageKey,
            outputStorageKey: cache.outputStorageKey,
            artifactExpiresAt: cache.expiresAt ?? fallbackExpiresAt,
            requestedAlgorithmId: params.requestedAlgorithmId,
            resolvedAlgorithmId: params.resolvedAlgorithmId,
            params: params.normalizedParams as Prisma.InputJsonValue,
            status: 'COMPLETED',
            cacheHit: true,
            summaryJson: cache.summaryJson as Prisma.InputJsonValue,
            ...(cache.previewSubgraphJson
              ? { previewSubgraphJson: cache.previewSubgraphJson as Prisma.InputJsonValue }
              : {}),
            startedAt: now,
            completedAt: now,
          },
          include: {
            userGraph: { select: { id: true, title: true } },
            graphBlob: true,
          },
        });

        if (params.idempotency) {
          const ttlHours = params.idempotency.ttlHours ?? 24;
          await tx.idempotencyRecord.create({
            data: {
              userId: params.userId,
              operation: params.idempotency.operation,
              key: params.idempotency.key,
              requestHash: params.idempotency.requestHash,
              responseStatus: 200,
              responseBody: { job: params.serializeJobDto(job) } as Prisma.InputJsonValue,
              resourceId: job.id,
              expiresAt: new Date(now.getTime() + ttlHours * 60 * 60 * 1000),
            },
          });
        }

        return { kind: 'CACHE_HIT', job };
      }

      if (!(await params.verifyGraphInputExists())) {
        throw new AppError(
          404, ERROR_CODES.NOT_FOUND, 'Tệp đồ thị không còn khả dụng. Nạp và lưu lại dữ liệu gốc để khôi phục.'
        );
      }

      // Reserve capacity in PostgreSQL, including jobs not yet published to Redis.
      // All submitters use the same lock; the per-user lock alone cannot do this.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(48291, 1)`;
      const pendingCount = await tx.computationJob.count({ where: { status: 'PENDING' } });
      if (pendingCount >= params.maxQueueDepth || await params.isQueueFull()) {
        throw new AppError(
          503,
          ERROR_CODES.QUEUE_FULL,
          'Hàng đợi xử lý hiện đang đầy, vui lòng thử lại sau'
        );
      }

      const quota = await tx.userQuota.findUnique({
        where: { userId: params.userId },
      });
      const effectiveMaxConcurrentJobs = quota?.maxConcurrentJobs ?? params.maxConcurrentJobs;

      const activeCount = await tx.computationJob.count({
        where: {
          userId: params.userId,
          status: { in: ['PENDING', 'RUNNING'] },
        },
      });

      if (activeCount >= effectiveMaxConcurrentJobs) {
        throw new AppError(
          429,
          ERROR_CODES.QUOTA_EXCEEDED,
          `Bạn đã đạt giới hạn ${effectiveMaxConcurrentJobs} tác vụ đang xử lý đồng thời`
        );
      }

      const job = await tx.computationJob.create({
        data: {
          userId: params.userId,
          userGraphId: params.userGraphId,
          graphBlobId: params.graphBlobId,
          cacheScope: params.cacheScope,
          labelMapStorageKey: params.labelMapStorageKey,
          requestedAlgorithmId: params.requestedAlgorithmId,
          resolvedAlgorithmId: params.resolvedAlgorithmId,
          params: params.normalizedParams as Prisma.InputJsonValue,
          status: 'PENDING',
          cacheHit: false,
        },
        include: {
          userGraph: { select: { id: true, title: true } },
          graphBlob: true,
        },
      });

      if (params.idempotency) {
        const ttlHours = params.idempotency.ttlHours ?? 24;
        await tx.idempotencyRecord.create({
          data: {
            userId: params.userId,
            operation: params.idempotency.operation,
            key: params.idempotency.key,
            requestHash: params.idempotency.requestHash,
            responseStatus: 202,
            responseBody: { job: params.serializeJobDto(job) } as Prisma.InputJsonValue,
            resourceId: job.id,
            expiresAt: new Date(now.getTime() + ttlHours * 60 * 60 * 1000),
          },
        });
      }

      return { kind: 'ENQUEUED', job };
    });
  }

  async listJobs(
    userId: string,
    options: { cursor?: string; limit: number; graphId?: string }
  ): Promise<{ items: ComputationJobWithRelations[]; nextCursor: string | null }> {
    const rows = await this.prisma.computationJob.findMany({
      where: {
        userId,
        ...(options.graphId ? { userGraphId: options.graphId } : {}),
      },
      include: {
        userGraph: { select: { id: true, title: true } },
        graphBlob: true,
      },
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

  findJobById(jobId: string): Promise<ComputationJobWithRelations | null> {
    return this.prisma.computationJob.findUnique({
      where: { id: jobId },
      include: {
        userGraph: { select: { id: true, title: true } },
        graphBlob: true,
      },
    });
  }
}
