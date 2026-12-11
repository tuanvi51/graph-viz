import { spawn, type ChildProcess } from 'node:child_process';
import { unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/core/config/env.js';
import { createLogger } from '../src/core/http/logger.js';
import { BullMqJobQueue } from '../src/modules/jobs/queue/BullMqJobQueue.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

// Use a dedicated, initially empty Redis instance. Never clear a shared queue.
describe.skipIf(!process.env.TEST_REDIS_URL)('Standalone worker persistence failures (real Redis)', () => {
  let ctx: TestContext;
  let app: ReturnType<typeof createApp>;
  let queue: BullMqJobQueue;
  let inspector: Queue;
  let worker: ChildProcess;
  let workerLog = '';

  async function until<T>(read: () => Promise<T>, predicate: (value: T) => boolean) {
    const deadline = Date.now() + 6000;
    let latest: T;
    do {
      if (worker?.exitCode !== null && worker?.exitCode !== undefined) throw new Error(`Worker exited: ${workerLog}`);
      latest = await read();
      if (predicate(latest)) return latest;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    throw new Error(`Timed out: ${JSON.stringify(latest!)}`);
  }

  beforeAll(async () => {
    const redisUrl = process.env.TEST_REDIS_URL!;
    const redis = new Redis(redisUrl, { maxRetriesPerRequest: 0 });
    try {
      if (await redis.dbsize()) throw new Error('TEST_REDIS_URL must point to an empty disposable Redis database');
    } finally {
      await redis.quit();
    }
    ctx = createTestContext();
    await ctx.resetDb();
    const rawEnv = {
      ...process.env, DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: 'test', LOG_LEVEL: 'silent',
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters', RATE_LIMIT_ENABLED: 'false',
      QUEUE_DRIVER: 'bullmq', REDIS_URL: redisUrl, WORKER_CONCURRENCY: '1',
      STORAGE_DRIVER: 'local', STORAGE_DIR: ctx.storageDir,
    };
    const env = loadEnv(rawEnv);
    const logger = createLogger('silent');
    queue = new BullMqJobQueue({ prisma: ctx.prisma, logger, redisUrl, maxWorkers: 1, maxQueueDepth: 10 });
    inspector = new Queue('graph-jobs', { connection: { url: redisUrl, maxRetriesPerRequest: null } });
    app = createApp({ env, prisma: ctx.prisma, storage: ctx.storage, logger, queue });
    const workerFile = path.resolve(process.cwd(), '../worker/src/worker.ts');
    worker = spawn(process.execPath, ['--import', 'tsx', workerFile], {
      cwd: path.dirname(workerFile), env: rawEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    worker.stdout?.on('data', chunk => { workerLog = (workerLog + chunk).slice(-4096); });
    worker.stderr?.on('data', chunk => { workerLog = (workerLog + chunk).slice(-4096); });
    await until(() => inspector.getWorkers(), workers => workers.length > 0);
  });

  afterAll(async () => {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      const exited = new Promise(resolve => worker.once('exit', resolve));
      worker.kill('SIGTERM');
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
      if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL');
    }
    await queue?.shutdown();
    await inspector?.close();
    await ctx?.cleanup();
  });

  it('marks failed output as FAILED, keeps the process alive, and executes the next job', async () => {
    const registration = await request(app).post('/api/v1/auth/register').send({
      email: 'worker-storage@example.com', password: 'password123', name: 'Worker storage',
    });
    expect(registration.status).toBe(201);
    const auth = `Bearer ${registration.body.data.accessToken}`;
    const saved = await request(app).post('/api/v1/graphs').set('Authorization', auth).send({
      title: 'Worker fixture', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false,
    });
    expect(saved.status).toBe(201);
    const payload = { graphId: saved.body.data.graph.id, algorithmId: 'bfs', params: { source: 1, target: 3 } };
    const outputDirectory = path.join(ctx.storageDir, 'jobs');
    await writeFile(outputDirectory, 'Disposable fixture blocking the output directory');
    const failed = await request(app).post('/api/v1/jobs').set('Authorization', auth).send(payload);
    expect(failed.status).toBe(202);
    const failedJob = await until(
      () => ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: failed.body.data.job.id } }),
      job => job.status !== 'PENDING' && job.status !== 'RUNNING'
    );
    expect(failedJob.status).toBe('FAILED');
    expect(failedJob.errorCode).toBe('PERSISTENCE_ERROR');
    expect(worker.exitCode).toBeNull();
    await until(() => inspector.getJobCounts('active'), counts => counts.active === 0);

    await unlink(outputDirectory);
    const next = await request(app).post('/api/v1/jobs').set('Authorization', auth).send(payload);
    expect(next.status).toBe(202);
    const complete = await until(
      () => ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: next.body.data.job.id } }),
      job => job.status !== 'PENDING' && job.status !== 'RUNNING'
    );
    expect(complete.status).toBe('COMPLETED');
    expect(worker.exitCode).toBeNull();
    const download = await request(app).get(`/api/v1/jobs/${complete.id}/download?format=csv`).set('Authorization', auth);
    expect(download.status).toBe(200);
    expect(download.text).toContain('edge,"1","2",1');
  });
});
