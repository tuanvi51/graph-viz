import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../../src/app.js';
import { loadEnv } from '../../src/core/config/env.js';
import { createPrismaClient } from '../../src/core/db/prisma.js';
import { createLogger } from '../../src/core/http/logger.js';
import { InProcessWorkerQueue } from '../../src/modules/jobs/queue/InProcessWorkerQueue.js';
import { LocalDiskStorage } from '../../src/core/storage/LocalDiskStorage.js';

export interface TestContext {
  app: Express;
  prisma: PrismaClient;
  storageDir: string;
  storage: LocalDiskStorage;
  queue: InProcessWorkerQueue;
  cleanup: () => Promise<void>;
  resetDb: () => Promise<void>;
}

export function createTestContext(options?: {
  rateLimitEnabled?: boolean;
  maxWorkers?: number;
  maxQueueDepth?: number;
  maxConcurrentJobsPerUser?: number;
  timeoutOverridesMs?: Record<string, number>;
  limitsOverride?: Record<string, number>;
  algoVersions?: Record<string, number>;
  maxUploadBytes?: number;
  defaultMaxStorageBytes?: bigint;
}): TestContext {
  const storageDir = mkdtempSync(path.join(os.tmpdir(), 'prj1-api-test-'));
  const databaseUrl =
    process.env.TEST_DATABASE_URL ||
    'postgresql://postgres@localhost:5432/prj1_test?schema=public';

  process.env.DATABASE_URL = databaseUrl;

  const env = loadEnv({
    NODE_ENV: 'test',
    PORT: '4001',
    CORS_ORIGIN: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
    TRUST_PROXY: 'false',
    DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: '7',
    COOKIE_SECURE: 'false',
    STORAGE_DIR: storageDir,
    RATE_LIMIT_ENABLED: String(options?.rateLimitEnabled ?? false),
    WORKER_CONCURRENCY: String(options?.maxWorkers ?? 2),
    MAX_QUEUE_DEPTH: String(options?.maxQueueDepth ?? 50),
    MAX_CONCURRENT_JOBS_PER_USER: String(options?.maxConcurrentJobsPerUser ?? 2),
  });

  const logger = createLogger('silent');
  const prisma = createPrismaClient({ logQueries: false });
  const storage = new LocalDiskStorage(storageDir);
  const queue = new InProcessWorkerQueue({
    prisma,
    storage,
    logger,
    maxWorkers: env.WORKER_CONCURRENCY,
    maxQueueDepth: env.MAX_QUEUE_DEPTH,
    workerHeapMb: env.WORKER_MAX_HEAP_MB,
    artifactTtlDays: env.ARTIFACT_TTL_DAYS,
    timeoutOverridesMs: options?.timeoutOverridesMs,
    limitsOverride: options?.limitsOverride,
    algoVersions: options?.algoVersions,
  });
  const app = createApp({
    env,
    prisma,
    storage,
    logger,
    queue,
    algoVersions: options?.algoVersions,
    maxUploadBytes: options?.maxUploadBytes,
    defaultMaxStorageBytes: options?.defaultMaxStorageBytes,
  });

  return {
    app,
    prisma,
    storageDir,
    storage,
    queue,
    async resetDb() {
      await prisma.$executeRawUnsafe(
        'TRUNCATE TABLE "user_quotas", "idempotency_records", "computation_jobs", "computation_caches", "refresh_tokens", "user_graphs", "graph_blobs", "users" RESTART IDENTITY CASCADE;'
      );
    },
    async cleanup() {
      await queue.shutdown(2000);
      await prisma.$disconnect();
      rmSync(storageDir, { recursive: true, force: true });
    },
  };
}
