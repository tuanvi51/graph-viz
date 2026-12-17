import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker as ThreadWorker } from 'node:worker_threads';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Worker as BullWorker } from 'bullmq';
import { Redis } from 'ioredis';
import dotenv from 'dotenv';
import { PrismaClient, type Prisma } from '@prisma/client';
import pino from 'pino';
import { ALGO_VERSIONS, SERVER_LIMITS, buildCacheKey } from '@prj/graph-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const prisma = new PrismaClient();
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const workerConcurrency = Number(process.env.WORKER_CONCURRENCY || 2);
const workerHeapMb = Number(process.env.WORKER_MAX_HEAP_MB || 256);
const artifactTtlDays = Number(process.env.ARTIFACT_TTL_DAYS || 30);
const srcWorkerUrl = new URL('../../api/src/workers/compute.worker.mjs', import.meta.url);
const distWorkerUrl = new URL('../../api/dist/workers/compute.worker.mjs', import.meta.url);
const computeWorkerUrl = existsSync(srcWorkerUrl) ? srcWorkerUrl : distWorkerUrl;

const apiRootDir = path.resolve(__dirname, '../../api');
const monorepoRootDir = path.resolve(apiRootDir, '../..');

function resolveStorageDir(rawDir: string): string {
  if (path.isAbsolute(rawDir)) return path.resolve(rawDir);
  const normalized = rawDir.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized === 'apps/api' || normalized.startsWith('apps/api/')) {
    return path.resolve(monorepoRootDir, normalized);
  }
  return path.resolve(apiRootDir, rawDir);
}

interface WorkerStorage {
  exists(key: string): Promise<boolean>;
  download?(key: string, destination: string): Promise<void>;
  putText(key: string, content: string): Promise<void>;
  resolveLocalPath?(key: string): string;
}

function createWorkerStorage(): WorkerStorage {
  if (process.env.STORAGE_DRIVER === 's3') {
    const bucket = process.env.S3_BUCKET || 'prj1-artifacts';
    const endpoint = process.env.S3_ENDPOINT;
    const rawPrefix = process.env.S3_KEY_PREFIX?.replace(/^\/+|\/+$/g, '');
    const keyPrefix = rawPrefix ? `${rawPrefix}/` : '';
    const fullKey = (storageKey: string) => {
      const clean = storageKey.replace(/^\/+/, '');
      if (!clean || clean.includes('..') || clean.includes('\0')) {
        throw new Error('Invalid storage key');
      }
      return `${keyPrefix}${clean}`;
    };
    const s3 = new S3Client({
      region: process.env.S3_REGION || 'auto',
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      ...(process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: process.env.S3_ACCESS_KEY_ID,
              secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });

    return {
      async exists(key: string) {
        try {
          await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: fullKey(key) }));
          return true;
        } catch (error) {
          if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
          throw error;
        }
      },
      async download(key: string, destination: string) {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: fullKey(key) }));
        if (!res.Body) throw new Error('Empty object response');
        await pipeline(res.Body as AsyncIterable<Uint8Array>, createWriteStream(destination, { flags: 'wx' }));
      },
      async putText(key: string, content: string) {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: fullKey(key),
            Body: Buffer.from(content, 'utf8'),
            ContentType: 'application/json; charset=utf-8',
          })
        );
      },
    };
  }

  const baseDir = resolveStorageDir(process.env.STORAGE_DIR || './storage');
  return {
    async exists(key: string) { return existsSync(path.resolve(baseDir, key)); },
    resolveLocalPath(key: string) {
      return path.resolve(baseDir, key);
    },
    async putText(key: string, content: string) {
      const target = path.resolve(baseDir, key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    },
  };
}

const storage = createWorkerStorage();
const activeThreads = new Map<string, { checkCancellation: () => Promise<void> }>();
const subRedis = new Redis(redisUrl);
const ownershipRedis = new Redis(redisUrl);
subRedis.on('error', (err) => {
  logger.error({ err }, 'Redis sub client error');
});
ownershipRedis.on('error', (err) => {
  logger.error({ err }, 'Redis ownership client error');
});
async function publishTerminalJobs(jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;
  try {
    await ownershipRedis.publish('prj1:job:terminal', JSON.stringify({ jobIds }));
  } catch (err) {
    logger.warn({ err, jobIds }, 'Failed to publish terminal job notification');
  }
}
await subRedis.subscribe('prj1:job:cancel');
subRedis.on('message', (_channel, jobId) => {
  // A cancelled job may be a waiter owned by another process. Each execution
  // checks its complete waiter set before deciding whether to stop.
  for (const entry of activeThreads.values()) {
    void entry.checkCancellation().catch((err) => logger.warn({ err, jobId }, 'Could not check cancellation'));
  }
});

const bullWorker = new BullWorker<{ jobId: string }>(
  'graph-jobs',
  async (bullJob, token) => {
    if (!token) throw new Error('Missing BullMQ processing token');
    const jobId = bullJob.data.jobId;
    const initial = await prisma.computationJob.findUnique({ where: { id: jobId }, include: { graphBlob: true } });
    if (!initial || !['PENDING', 'RUNNING'].includes(initial.status)) return;
    const { cacheKey } = buildCacheKey({
      scope: initial.cacheScope, ownerUserId: initial.userId,
      graphHash: initial.graphBlob.graphHash, requestedAlgorithmId: initial.resolvedAlgorithmId,
      graphMeta: initial.graphBlob, params: initial.params as Record<string, unknown>, algoVersions: ALGO_VERSIONS,
    });
    const waiters: Prisma.ComputationJobWhereInput = {
      graphBlobId: initial.graphBlobId, resolvedAlgorithmId: initial.resolvedAlgorithmId,
      cacheScope: initial.cacheScope,
      ...(initial.cacheScope === 'PRIVATE' ? { userId: initial.userId } : {}),
      params: { equals: initial.params as Prisma.InputJsonValue },
      status: { in: ['PENDING', 'RUNNING'] },
    };
    // Bind each computation to the renewable lock of its actual BullMQ processor.
    // A lost SQL connection cannot admit another processor. A stalled BullMQ
    // owner can be replaced once its own job token is no longer live.
    const ownerKey = `${bullJob.queueQualifiedName}:computation:${cacheKey}`;
    const jobLock = `${bullJob.queueQualifiedName}:${bullJob.id}:lock`;
    for (;;) {
      const acquired = await ownershipRedis.eval(`
        if redis.call('GET', KEYS[2]) ~= ARGV[1] then return -1 end
        local owner = redis.call('HMGET', KEYS[1], 'lock', 'token')
        if owner[1] and redis.call('GET', owner[1]) == owner[2] then return 0 end
        redis.call('HSET', KEYS[1], 'lock', KEYS[2], 'token', ARGV[1])
        return 1
      `, 2, ownerKey, jobLock, token);
      if (acquired === -1) throw new Error('BullMQ job lock expired');
      if (acquired === 1) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    let stagingDir: string | undefined;
    try {
      const current = await prisma.computationJob.findUnique({ where: { id: jobId }, select: { status: true } });
      if (current && ['PENDING', 'RUNNING'].includes(current.status)) await execute();
    } finally {
      if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(err => logger.warn({ err }, 'Could not clean staged input'));
      await ownershipRedis.eval(`
        if redis.call('HGET', KEYS[1], 'token') == ARGV[1] then
          return redis.call('DEL', KEYS[1])
        end
        return 0
      `, 1, ownerKey, token);
    }

    async function updateWaitersTerminal(
      data: Prisma.ComputationJobUncheckedUpdateManyInput,
      now = new Date()
    ): Promise<string[]> {
      const updated = await prisma.$transaction(async (tx) => {
        await tx.computationJob.updateMany({
          where: { ...waiters, startedAt: null },
          data: { startedAt: now },
        });
        return tx.computationJob.updateManyAndReturn({
          select: { id: true },
          where: waiters,
          data,
        });
      });
      const jobIds = updated.map((row) => row.id);
      await publishTerminalJobs(jobIds);
      return jobIds;
    }

    async function execute() {
      // Re-read after acquiring the mutex: another processor may have completed
      // this waiter, or a previous execution may have populated the cache.
      const cached = await prisma.computationCache.findUnique({ where: { cacheKey } });
      if (cached?.outputStorageKey && (!cached.expiresAt || cached.expiresAt > new Date()) && await storage.exists(cached.outputStorageKey)) {
        const now = new Date();
        await updateWaitersTerminal({
          status: 'COMPLETED', cacheId: cached.id, cacheHit: true,
          outputStorageKey: cached.outputStorageKey, artifactExpiresAt: cached.expiresAt,
          summaryJson: cached.summaryJson as Prisma.InputJsonValue,
          ...(cached.previewSubgraphJson ? { previewSubgraphJson: cached.previewSubgraphJson as Prisma.InputJsonValue } : {}),
          completedAt: now,
        }, now);
        return;
      }
      const claimed = await prisma.computationJob.updateMany({
        where: { id: jobId, status: { in: ['PENDING', 'RUNNING'] } },
        data: { status: 'RUNNING', startedAt: new Date() },
      });
      if (claimed.count !== 1) return;

      const job = await prisma.computationJob.findUnique({
        where: { id: jobId },
        include: { graphBlob: true },
      });
      if (!job || job.status !== 'RUNNING') return;

      const algoPolicy = SERVER_LIMITS.ALGORITHMS[job.resolvedAlgorithmId];
      const timeoutMs = algoPolicy?.timeoutMs ?? 30_000;
      let inputFilePath = storage.resolveLocalPath?.(job.graphBlob.storageKey);
      if (!inputFilePath) {
        if (!storage.download) throw new Error('Missing graph input provider');
        stagingDir = await mkdtemp(path.join(tmpdir(), 'graph-worker-'));
        inputFilePath = path.join(stagingDir, 'input.txt');
        await storage.download(job.graphBlob.storageKey, inputFilePath);
      }

      const freshAfterRead = await prisma.computationJob.findUnique({
        where: { id: jobId },
        select: { status: true },
      });
      if (!freshAfterRead || freshAfterRead.status !== 'RUNNING') return;

      await new Promise<void>((resolve, reject) => {
        const tw = new ThreadWorker(computeWorkerUrl, {
          workerData: {
            jobId: job.id,
            graphHash: job.graphBlob.graphHash,
            inputFilePath,
            directed: job.graphBlob.directed,
            weighted: job.graphBlob.weighted,
            requestedAlgorithmId: job.requestedAlgorithmId,
            params: (job.params as Record<string, unknown>) || {},
            maxVertices: algoPolicy?.maxVertices ?? 100_000,
            maxEdges: algoPolicy?.maxEdges ?? 500_000,
          },
          resourceLimits: { maxOldGenerationSizeMb: workerHeapMb },
        });

        const threadEntry = { cancelled: false };
        const checkCancellation = async () => {
          if (!settled && await prisma.computationJob.count({ where: waiters }) === 0) {
            threadEntry.cancelled = true;
            await tw.terminate();
          }
        };
        activeThreads.set(jobId, { checkCancellation });
        let settled = false;
        const cancellationTimer = setInterval(() => {
          void checkCancellation().catch(err => logger.warn({ err, jobId }, 'Could not check active waiters'));
        }, 250);

        // EventEmitter does not forward rejected async listeners to the BullMQ
        // processor. Every terminal event must settle this processor's promise.
        const finish = (action: () => Promise<void>, errorCode = 'WORKER_CRASHED') => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(cancellationTimer);
          activeThreads.delete(jobId);
          void Promise.resolve().then(action).then(resolve).catch(async (err: unknown) => {
            logger.error({ err, jobId }, 'Worker job failed');
            try {
              await updateWaitersTerminal({
                status: 'FAILED',
                errorCode,
                errorMessage: err instanceof Error ? err.message : 'Không thể hoàn tất tác vụ',
                completedAt: new Date(),
              });
            } catch (dbError) {
              logger.error({ err: dbError, jobId }, 'Could not persist failed job status');
            }
            reject(err);
          });
        };

        const timer = setTimeout(() => {
          finish(async () => {
            await tw.terminate();
            await updateWaitersTerminal({
              status: 'TIMEOUT',
              errorCode: 'JOB_TIMEOUT',
              errorMessage: `Tác vụ vượt quá giới hạn thời gian (${timeoutMs} ms)`,
              completedAt: new Date(),
            });
          });
        }, timeoutMs);

        tw.on('message', (msg: {
          type: 'stage' | 'done' | 'error';
          stage?: string;
          resolvedAlgorithmId?: string;
          summaryJson?: Record<string, unknown>;
          previewSubgraphJson?: Record<string, unknown> | null;
          outputJsonString?: string;
          errorCode?: string;
          errorMessage?: string;
        }) => {
          if (settled) return;
          if (msg.type === 'stage' && msg.stage) {
            void bullJob.updateProgress({ stage: msg.stage }).catch((err: unknown) => {
              finish(async () => {
                await tw.terminate();
                throw err;
              });
            });
            return;
          }

          finish(async () => {
            const resolvedAlgoId = msg.resolvedAlgorithmId;
            if (msg.type === 'done' && msg.outputJsonString && resolvedAlgoId) {
              const outputStorageKey = `jobs/${jobId}.json`;
              await storage.putText(outputStorageKey, msg.outputJsonString);
              const now = new Date();
              const artifactExpiresAt = new Date(now.getTime() + artifactTtlDays * 24 * 60 * 60 * 1000);
              const { cacheKey, paramsHash, algoVersion } = buildCacheKey({
                scope: job.cacheScope,
                ownerUserId: job.userId,
                graphHash: job.graphBlob.graphHash,
                requestedAlgorithmId: resolvedAlgoId,
                graphMeta: {
                  weighted: job.graphBlob.weighted,
                  hasNegativeEdge: job.graphBlob.hasNegativeEdge,
                },
                params: (job.params as Record<string, unknown>) || {},
                algoVersions: ALGO_VERSIONS,
              });
              const computeTimeMs =
                typeof msg.summaryJson?.computeTimeMs === 'number'
                  ? Math.max(0, Math.round(msg.summaryJson.computeTimeMs))
                  : 0;

              const previewVal = msg.previewSubgraphJson
                ? (msg.previewSubgraphJson as Prisma.InputJsonValue)
                : undefined;

              const persistResult = () => prisma.$transaction(async (tx) => {
                await tx.computationJob.updateMany({
                  where: { ...waiters, startedAt: null },
                  data: { startedAt: now },
                });
                const updated = await tx.computationJob.updateManyAndReturn({
                  select: { id: true },
                  where: waiters,
                  data: {
                    status: 'COMPLETED',
                    resolvedAlgorithmId: resolvedAlgoId,
                    summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
                    ...(previewVal ? { previewSubgraphJson: previewVal } : {}),
                    outputStorageKey,
                    artifactExpiresAt,
                    completedAt: now,
                  },
                });
                if (updated.length === 0) return [] as string[];

                const cache = await tx.computationCache.upsert({
                  where: { cacheKey },
                  create: {
                    cacheKey,
                    scope: job.cacheScope,
                    ownerUserId: job.cacheScope === 'PRIVATE' ? job.userId : null,
                    graphBlobId: job.graphBlobId,
                    algorithmId: resolvedAlgoId,
                    paramsHash,
                    algoVersion,
                    summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
                    ...(previewVal ? { previewSubgraphJson: previewVal } : {}),
                    outputStorageKey,
                    computeTimeMs,
                    lastAccessedAt: now,
                    expiresAt: artifactExpiresAt,
                  },
                  update: {
                    summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
                    ...(previewVal ? { previewSubgraphJson: previewVal } : {}),
                    outputStorageKey,
                    computeTimeMs,
                    lastAccessedAt: now,
                    expiresAt: artifactExpiresAt,
                  },
                });

                await tx.computationJob.updateMany({
                  where: { outputStorageKey, status: 'COMPLETED' },
                  data: { cacheId: cache.id },
                });
                return updated.map((row) => row.id);
              });
              let completedIds: string[] = [];
              try {
                completedIds = await persistResult();
              } catch (err) {
                // The pool can discover a dropped connection only on its next write.
                // The transaction only updates active waiters, so replay is safe
                // even when the first commit succeeded but its reply was lost.
                if ((err as { code?: string }).code !== 'P1017') throw err;
                completedIds = await persistResult();
                if (completedIds.length === 0) {
                  const committed = await prisma.computationJob.findMany({
                    where: { outputStorageKey, status: 'COMPLETED' },
                    select: { id: true },
                  });
                  completedIds = committed.map((row) => row.id);
                }
              }
              await publishTerminalJobs(completedIds);
            } else {
              await updateWaitersTerminal({
                status: 'FAILED',
                errorCode: msg.errorCode || 'WORKER_EXECUTION_ERROR',
                errorMessage: msg.errorMessage || 'Lỗi thực thi thuật toán',
                completedAt: new Date(),
              });
            }
          }, 'PERSISTENCE_ERROR');
        });

        tw.on('error', (err) => {
          finish(async () => {
            if (!threadEntry.cancelled) {
              await updateWaitersTerminal({
                status: 'FAILED',
                errorCode: 'WORKER_CRASHED',
                errorMessage: err.message,
                completedAt: new Date(),
              });
            }
          });
        });

        tw.on('exit', (code) => {
          finish(async () => {
            if (!threadEntry.cancelled) {
              await updateWaitersTerminal({
                status: 'FAILED',
                errorCode: 'WORKER_CRASHED',
                errorMessage: `Worker thread kết thúc khi chưa trả kết quả (exit code ${code})`,
                completedAt: new Date(),
              });
            }
          });
        });
      });
    }
  },
  {
    connection: { url: redisUrl, maxRetriesPerRequest: null },
    concurrency: workerConcurrency,
  }
);

bullWorker.on('error', (err) => {
  logger.error({ err }, 'BullMQ worker error');
});

bullWorker.on('failed', async (bullJob, err) => {
  const jobId = bullJob?.data?.jobId;
  if (!jobId) return;
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.computationJob.updateMany({
      where: { id: jobId, status: { in: ['PENDING', 'RUNNING'] }, startedAt: null },
      data: { startedAt: now },
    });
    return tx.computationJob.updateManyAndReturn({
      select: { id: true },
      where: { id: jobId, status: { in: ['PENDING', 'RUNNING'] } },
      data: {
        status: 'FAILED',
        errorCode: 'WORKER_CRASHED',
        errorMessage: err?.message || 'BullMQ job failed',
        completedAt: now,
      },
    });
  })
    .then((rows) => publishTerminalJobs(rows.map((r) => r.id)))
    .catch(() => {});
});

logger.info({ concurrency: workerConcurrency }, 'Standalone BullMQ compute worker started');

async function shutdown() {
  await bullWorker.close();
  await subRedis.quit();
  await ownershipRedis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
