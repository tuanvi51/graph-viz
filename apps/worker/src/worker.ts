import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker as ThreadWorker } from 'node:worker_threads';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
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
  getText(key: string): Promise<string>;
  putText(key: string, content: string): Promise<void>;
  resolveLocalPath?(key: string): string;
}

function createWorkerStorage(): WorkerStorage {
  if (process.env.STORAGE_DRIVER === 's3') {
    const bucket = process.env.S3_BUCKET || 'prj1-artifacts';
    const endpoint = process.env.S3_ENDPOINT;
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
      async getText(key: string) {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return (await res.Body?.transformToString('utf-8')) ?? '';
      },
      async putText(key: string, content: string) {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: Buffer.from(content, 'utf8'),
            ContentType: 'application/json; charset=utf-8',
          })
        );
      },
    };
  }

  const baseDir = resolveStorageDir(process.env.STORAGE_DIR || './storage');
  return {
    resolveLocalPath(key: string) {
      return path.resolve(baseDir, key);
    },
    async getText(key: string) {
      return readFile(path.resolve(baseDir, key), 'utf8');
    },
    async putText(key: string, content: string) {
      const target = path.resolve(baseDir, key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    },
  };
}

const storage = createWorkerStorage();
const activeThreads = new Map<string, { thread: ThreadWorker; cancelled: boolean }>();
const subRedis = new Redis(redisUrl);
await subRedis.subscribe('prj1:job:cancel');
subRedis.on('message', (_channel, jobId) => {
  const entry = activeThreads.get(jobId);
  if (entry) {
    entry.cancelled = true;
    logger.info({ jobId }, 'Terminating worker thread due to cancel signal');
    void entry.thread.terminate().catch((err) => {
      logger.warn({ err, jobId }, 'Could not terminate cancelled worker thread');
    });
  }
});

const bullWorker = new BullWorker<{ jobId: string }>(
  'graph-jobs',
  async (bullJob) => {
    const jobId = bullJob.data.jobId;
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
    const inputFilePath = storage.resolveLocalPath
      ? storage.resolveLocalPath(job.graphBlob.storageKey)
      : undefined;
    const inputText = inputFilePath ? undefined : await storage.getText(job.graphBlob.storageKey);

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
          inputText,
          directed: job.graphBlob.directed,
          weighted: job.graphBlob.weighted,
          requestedAlgorithmId: job.requestedAlgorithmId,
          params: (job.params as Record<string, unknown>) || {},
          maxVertices: algoPolicy?.maxVertices ?? 100_000,
          maxEdges: algoPolicy?.maxEdges ?? 500_000,
        },
        resourceLimits: { maxOldGenerationSizeMb: workerHeapMb },
      });

      const threadEntry = { thread: tw, cancelled: false };
      activeThreads.set(jobId, threadEntry);
      let settled = false;

      // EventEmitter does not forward rejected async listeners to the BullMQ
      // processor. Every terminal event must settle this processor's promise.
      const finish = (action: () => Promise<void>, errorCode = 'WORKER_CRASHED') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        activeThreads.delete(jobId);
        void Promise.resolve().then(action).then(resolve).catch(async (err: unknown) => {
          logger.error({ err, jobId }, 'Worker job failed');
          try {
            await prisma.computationJob.updateMany({
              where: { id: jobId, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                errorCode,
                errorMessage: err instanceof Error ? err.message : 'Không thể hoàn tất tác vụ',
                completedAt: new Date(),
              },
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
          await prisma.computationJob.updateMany({
            where: { id: jobId, status: 'RUNNING' },
            data: {
              status: 'TIMEOUT',
              errorCode: 'JOB_TIMEOUT',
              errorMessage: `Tác vụ vượt quá giới hạn thời gian (${timeoutMs} ms)`,
              completedAt: new Date(),
            },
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

            await prisma.$transaction(async (tx) => {
              const updated = await tx.computationJob.updateMany({
                where: { id: jobId, status: 'RUNNING' },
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
              if (updated.count !== 1) return;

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

              await tx.computationJob.update({
                where: { id: jobId },
                data: { cacheId: cache.id },
              });
            });
          } else {
            await prisma.computationJob.updateMany({
              where: { id: jobId, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                errorCode: msg.errorCode || 'WORKER_EXECUTION_ERROR',
                errorMessage: msg.errorMessage || 'Lỗi thực thi thuật toán',
                completedAt: new Date(),
              },
            });
          }
        }, 'PERSISTENCE_ERROR');
      });

      tw.on('error', (err) => {
        finish(async () => {
          if (!threadEntry.cancelled) {
            await prisma.computationJob.updateMany({
              where: { id: jobId, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                errorCode: 'WORKER_CRASHED',
                errorMessage: err.message,
                completedAt: new Date(),
              },
            });
          }
        });
      });

      tw.on('exit', (code) => {
        finish(async () => {
          if (!threadEntry.cancelled) {
            await prisma.computationJob.updateMany({
              where: { id: jobId, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                errorCode: 'WORKER_CRASHED',
                errorMessage: `Worker thread kết thúc khi chưa trả kết quả (exit code ${code})`,
                completedAt: new Date(),
              },
            });
          }
        });
      });
    });
  },
  {
    connection: { url: redisUrl, maxRetriesPerRequest: null },
    concurrency: workerConcurrency,
  }
);

bullWorker.on('failed', async (bullJob, err) => {
  const jobId = bullJob?.data?.jobId;
  if (!jobId) return;
  await prisma.computationJob
    .updateMany({
      where: { id: jobId, status: { in: ['PENDING', 'RUNNING'] } },
      data: {
        status: 'FAILED',
        errorCode: 'WORKER_CRASHED',
        errorMessage: err?.message || 'BullMQ job failed',
        completedAt: new Date(),
      },
    })
    .catch(() => {});
});

logger.info({ concurrency: workerConcurrency }, 'Standalone BullMQ compute worker started');

async function shutdown() {
  await bullWorker.close();
  await subRedis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
