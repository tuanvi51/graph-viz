import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadEnv } from './core/config/env.js';
import { createPrismaClient } from './core/db/prisma.js';
import { createLogger } from './core/http/logger.js';
import { drainServer } from './core/http/drainServer.js';
import { BullMqJobQueue } from './modules/jobs/queue/BullMqJobQueue.js';
import { InProcessWorkerQueue } from './modules/jobs/queue/InProcessWorkerQueue.js';
import { LocalDiskStorage } from './core/storage/LocalDiskStorage.js';
import { S3StorageProvider } from './core/storage/S3StorageProvider.js';
import { runArtifactExpiryGc, runOrphanFileGc } from './modules/cleanup/gcTasks.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient({
  logQueries: env.NODE_ENV === 'development',
  logger,
});

const storage =
  env.STORAGE_DRIVER === 's3'
    ? new S3StorageProvider({
        bucket: env.S3_BUCKET || 'prj1-artifacts',
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        keyPrefix: env.S3_KEY_PREFIX,
      })
    : new LocalDiskStorage(env.STORAGE_DIR);

const queue =
  env.QUEUE_DRIVER === 'bullmq'
    ? new BullMqJobQueue({
        prisma,
        logger,
        redisUrl: env.REDIS_URL,
        maxWorkers: env.WORKER_CONCURRENCY,
        maxQueueDepth: env.MAX_QUEUE_DEPTH,
      })
    : new InProcessWorkerQueue({
        prisma,
        storage,
        logger,
        maxWorkers: env.WORKER_CONCURRENCY,
        maxQueueDepth: env.MAX_QUEUE_DEPTH,
        workerHeapMb: env.WORKER_MAX_HEAP_MB,
        artifactTtlDays: env.ARTIFACT_TTL_DAYS,
      });

await queue.reconcileOnStartup();

const app = createApp({ env, prisma, storage, logger, queue });

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, queue: env.QUEUE_DRIVER, storage: env.STORAGE_DRIVER },
    'API server started'
  );
});

let gcRunning = false;
async function runGc(): Promise<void> {
  if (gcRunning) return;
  gcRunning = true;
  try {
    try {
      await runArtifactExpiryGc(prisma, storage, logger);
    } catch (err) {
      logger.error({ err }, 'Artifact expiry GC failed');
    }
    try {
      await runOrphanFileGc(prisma, storage, 24 * 60 * 60 * 1000, logger);
    } catch (err) {
      logger.error({ err }, 'Orphan file GC failed');
    }
  } finally {
    gcRunning = false;
  }
}

const gcInterval = setInterval(() => {
  void runGc();
}, 6 * 60 * 60 * 1000);
gcInterval.unref();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down API server');
  clearInterval(gcInterval);

  await drainServer(server, queue, 5000);
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
