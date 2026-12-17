import { spawn, type ChildProcess } from 'node:child_process';
import { unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { Queue, QueueEvents } from 'bullmq';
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
  let secondWorker: ChildProcess;
  let queueEvents: QueueEvents;
  const computing = new Set<string>();
  const workerApplication = `prj1_worker_test_${process.pid}`;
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
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('application_name', workerApplication);
    const rawEnv = {
      ...process.env, DATABASE_URL: workerUrl.href, NODE_ENV: 'test', LOG_LEVEL: 'silent',
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters', RATE_LIMIT_ENABLED: 'false',
      QUEUE_DRIVER: 'bullmq', REDIS_URL: redisUrl, WORKER_CONCURRENCY: '1',
      STORAGE_DRIVER: 'local', STORAGE_DIR: ctx.storageDir,
    };
    const env = loadEnv(rawEnv);
    const logger = createLogger('silent');
    queue = new BullMqJobQueue({ prisma: ctx.prisma, logger, redisUrl, maxWorkers: 1, maxQueueDepth: 10 });
    inspector = new Queue('graph-jobs', { connection: { url: redisUrl, maxRetriesPerRequest: null } });
    app = createApp({ env, prisma: ctx.prisma, storage: ctx.storage, logger, queue });
    const workerFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../worker/src/worker.ts');
    worker = spawn(process.execPath, ['--import', 'tsx', workerFile], {
      cwd: path.dirname(workerFile), env: rawEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    worker.stdout?.on('data', chunk => { workerLog = (workerLog + chunk).slice(-4096); });
    worker.stderr?.on('data', chunk => { workerLog = (workerLog + chunk).slice(-4096); });
    secondWorker = spawn(process.execPath, ['--import', 'tsx', workerFile], {
      cwd: path.dirname(workerFile), env: rawEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    secondWorker.stderr?.on('data', chunk => { workerLog = (workerLog + chunk).slice(-4096); });
    queueEvents = new QueueEvents('graph-jobs', { connection: { url: redisUrl, maxRetriesPerRequest: null } });
    queueEvents.on('progress', ({ jobId, data }) => { if (data.stage === 'COMPUTING') computing.add(jobId); });
    await queueEvents.waitUntilReady();
    await until(() => inspector.getWorkers(), workers => workers.length === 2);
  });

  afterAll(async () => {
    for (const child of [worker, secondWorker]) {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill('SIGTERM');
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
    }
    await queueEvents?.close();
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
    // A cache row alone is insufficient: deleted artifacts must be recomputed.
    await unlink(path.join(ctx.storageDir, complete.outputStorageKey!));
    const regenerated = await request(app).post('/api/v1/jobs').set('Authorization', auth).send(payload);
    expect(regenerated.status).toBe(202);
    const regeneratedJob = await until(
      () => ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: regenerated.body.data.job.id } }),
      job => !['PENDING', 'RUNNING'].includes(job.status)
    );
    expect(regeneratedJob.status).toBe('COMPLETED');
    expect(regeneratedJob.outputStorageKey).toBe(`jobs/${regeneratedJob.id}.json`);
  });

  async function pairedJobs(cacheScope: 'SHARED' | 'PRIVATE', suffix: string) {
    await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    await ctx.prisma.computationCache.updateMany({ data: { expiresAt: new Date(0) } });
    await inspector.pause();
    computing.clear();
    const edges: string[] = [];
    for (const offset of [0, 9]) {
      for (let u = 1; u <= 9; u++) for (let v = u + 1; v <= 9; v++) edges.push(`${u + offset} ${v + offset}`);
    }
    edges.push('9 10');
    const rawInput = `18 ${edges.length}\n${edges.join('\n')}`;
    const users = [];
    for (const user of ['a', 'b']) {
      const registered = await request(app).post('/api/v1/auth/register').send({
        email: `${suffix}-${user}@example.com`, password: 'password123', name: 'Coalescing fixture',
      });
      expect(registered.status).toBe(201);
      const auth = `Bearer ${registered.body.data.accessToken}`;
      const saved = await request(app).post('/api/v1/graphs').set('Authorization', auth).send({
        title: 'Same computation', rawInput, directed: false, weighted: false,
      });
      expect(saved.status).toBe(201);
      const submitted = await request(app).post('/api/v1/jobs').set('Authorization', auth).send({
        graphId: saved.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 }, cacheScope,
      });
      expect(submitted.status).toBe(202);
      users.push({ auth, id: submitted.body.data.job.id as string });
    }
    await inspector.resume();
    return users;
  }

  it('executes a shared key once across two processes and preserves the other waiter when the leader cancels', async () => {
    const users = await pairedJobs('SHARED', 'shared');
    const jobs = await until(
      () => ctx.prisma.computationJob.findMany({ where: { id: { in: users.map(user => user.id) } } }),
      rows => rows.some(row => row.status === 'RUNNING')
    );
    expect(jobs.filter(job => job.status === 'RUNNING')).toHaveLength(1);
    const leader = users.find(user => jobs.find(job => job.id === user.id)?.status === 'RUNNING')!;
    const waiter = users.find(user => user !== leader)!;
    const cancelled = await request(app).post(`/api/v1/jobs/${leader.id}/cancel`).set('Authorization', leader.auth);
    expect(cancelled.status).toBe(200);
    const complete = await until(
      () => ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: waiter.id } }),
      job => !['PENDING', 'RUNNING'].includes(job.status)
    );
    expect(complete.status).toBe('COMPLETED');
    expect(complete.outputStorageKey).toBe(`jobs/${leader.id}.json`);
    expect((await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: leader.id } })).status).toBe('CANCELLED');
    await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    expect([...computing]).toEqual([leader.id]);
  });

  it('keeps a single shared computation after a worker database connection is dropped', async () => {
    const users = await pairedJobs('SHARED', 'connection-loss');
    await until(async () => computing.size, size => size === 1);
    const disconnected = await ctx.prisma.$queryRaw<{ stopped: boolean }[]>`
      SELECT pg_terminate_backend(pid) AS stopped FROM pg_stat_activity
      WHERE datname = current_database() AND application_name = ${workerApplication}
        AND state IN ('idle', 'idle in transaction')`;
    expect(disconnected.some(row => row.stopped)).toBe(true);
    const rows = await until(
      () => ctx.prisma.computationJob.findMany({ where: { id: { in: users.map(user => user.id) } } }),
      rows => rows.every(row => row.status === 'COMPLETED')
    );
    await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    expect(computing.size).toBe(1);
    expect(new Set(rows.map(row => row.outputStorageKey)).size).toBe(1);
  });

  it('keeps PRIVATE executions isolated across users on two processes', async () => {
    const users = await pairedJobs('PRIVATE', 'private');
    const jobs = await until(
      () => ctx.prisma.computationJob.findMany({ where: { id: { in: users.map(user => user.id) } } }),
      rows => rows.every(row => row.status === 'COMPLETED')
    );
    expect(new Set(jobs.map(job => job.outputStorageKey)).size).toBe(2);
    expect(new Set(jobs.map(job => job.cacheId)).size).toBe(2);
    expect(computing.size).toBe(2);
  });

  it('stops the shared execution after every waiter cancels', async () => {
    const users = await pairedJobs('SHARED', 'cancel-all');
    const jobs = await until(
      () => ctx.prisma.computationJob.findMany({ where: { id: { in: users.map(user => user.id) } } }),
      rows => rows.some(row => row.status === 'RUNNING')
    );
    expect(jobs.filter(job => job.status === 'RUNNING')).toHaveLength(1);
    for (const user of users) {
      const cancelled = await request(app).post(`/api/v1/jobs/${user.id}/cancel`).set('Authorization', user.auth);
      expect(cancelled.status).toBe(200);
    }
    await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    const cancelled = await ctx.prisma.computationJob.findMany({ where: { id: { in: users.map(user => user.id) } } });
    expect(cancelled.map(job => job.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect(cancelled.every(job => job.outputStorageKey === null)).toBe(true);
  });

  it('backfills startedAt and delivers immediate SSE terminal event to coalesced waiter while slow jobs block the queue', async () => {
    await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    await ctx.prisma.computationCache.updateMany({ data: { expiresAt: new Date(0) } });

    const slowEdges: string[] = [];
    for (const offset of [0, 10]) {
      for (let u = 1; u <= 10; u++) for (let v = u + 1; v <= 10; v++) slowEdges.push(`${u + offset} ${v + offset}`);
    }
    slowEdges.push('10 11');
    const slowRaw = `20 ${slowEdges.length}\n${slowEdges.join('\n')}`;

    const createUserAndGraph = async (email: string, rawInput: string) => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        email, password: 'password123', name: email,
      });
      expect(reg.status).toBe(201);
      const auth = `Bearer ${reg.body.data.accessToken}`;
      const saved = await request(app).post('/api/v1/graphs').set('Authorization', auth).send({
        title: email, rawInput, directed: false, weighted: false,
      });
      expect(saved.status).toBe(201);
      return { auth, graphId: saved.body.data.graph.id as string };
    };

    const leaderUser = await createUserAndGraph('term-leader@example.com', '4 3\n1 2\n2 3\n3 4');
    const slowUser1 = await createUserAndGraph('term-slow1@example.com', slowRaw);
    const slowUser2 = await createUserAndGraph('term-slow2@example.com', slowRaw);
    const waiterUser = await createUserAndGraph('term-waiter@example.com', '4 3\n1 2\n2 3\n3 4');

    await inspector.pause();
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const address = server.address() as { port: number };
    let sseRes: Response | undefined;
    let slow1Id = '';
    let slow2Id = '';

    try {
      const submit = (user: { auth: string; graphId: string }, algorithmId: string, params: object, cacheScope: 'SHARED' | 'PRIVATE') =>
        request(app).post('/api/v1/jobs').set('Authorization', user.auth).send({
          graphId: user.graphId, algorithmId, params, cacheScope,
        });

      const leaderRes = await submit(leaderUser, 'bfs', { source: 1, target: 4 }, 'SHARED');
      const slow1Res = await submit(slowUser1, 'hamilton', { source: 1 }, 'PRIVATE');
      const slow2Res = await submit(slowUser2, 'hamilton', { source: 1 }, 'PRIVATE');
      const waiterRes = await submit(waiterUser, 'bfs', { source: 1, target: 4 }, 'SHARED');

      expect(leaderRes.status).toBe(202);
      expect(slow1Res.status).toBe(202);
      expect(slow2Res.status).toBe(202);
      expect(waiterRes.status).toBe(202);

      slow1Id = slow1Res.body.data.job.id as string;
      slow2Id = slow2Res.body.data.job.id as string;
      const waiterId = waiterRes.body.data.job.id as string;

      sseRes = await fetch(`http://127.0.0.1:${address.port}/api/v1/jobs/${waiterId}/events`, {
        headers: { Authorization: waiterUser.auth },
      });
      expect(sseRes.status).toBe(200);
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';

      // Read initial PENDING frame before resuming workers
      while (!sseBuffer.includes('"status":"PENDING"')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        sseBuffer += decoder.decode(chunk.value, { stream: true });
      }
      expect(sseBuffer).toContain('"status":"PENDING"');

      await inspector.resume();

      const terminalText = await Promise.race([
        (async () => {
          while (!sseBuffer.includes('"status":"COMPLETED"')) {
            const chunk = await reader.read();
            if (chunk.done) break;
            sseBuffer += decoder.decode(chunk.value, { stream: true });
          }
          return sseBuffer;
        })(),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error(`SSE terminal timeout. Buffer: ${sseBuffer}`)), 2500)
        ),
      ]);

      expect(terminalText).toContain('"status":"COMPLETED"');
      expect(await inspector.getJob(waiterId)).toBeTruthy();
      const waiterRow = await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: waiterId } });
      expect(waiterRow.status).toBe('COMPLETED');
      expect(waiterRow.startedAt).not.toBeNull();
    } finally {
      if (slow1Id) await request(app).post(`/api/v1/jobs/${slow1Id}/cancel`).set('Authorization', slowUser1.auth).catch(() => {});
      if (slow2Id) await request(app).post(`/api/v1/jobs/${slow2Id}/cancel`).set('Authorization', slowUser2.auth).catch(() => {});
      await sseRes?.body?.cancel().catch(() => {});
      server.closeAllConnections();
      server.close();
      await until(() => inspector.getJobCounts('active', 'waiting'), counts => counts.active === 0 && counts.waiting === 0);
    }
  });
});
