import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from './helpers/testApp.js';

/**
 * Tạo đồ thị 18 đỉnh không có chu trình Hamilton nhưng thỏa bậc >= 2 ở mọi đỉnh
 * (hai khối K_9 nối nhau bởi đúng 1 cầu) -> backtracking vét rất nhiều nhánh.
 */
function buildSlowUnsolvableHamiltonGraph() {
  const edges: string[] = [];
  for (let i = 1; i <= 9; i++) {
    for (let j = i + 1; j <= 9; j++) {
      edges.push(`${i} ${j}`);
    }
  }
  for (let i = 10; i <= 18; i++) {
    for (let j = i + 1; j <= 18; j++) {
      edges.push(`${i} ${j}`);
    }
  }
  edges.push('9 10');
  return `18 ${edges.length}\n${edges.join('\n')}`;
}

async function waitForStatus(
  app: TestContext['app'],
  token: string,
  jobId: string,
  predicate: (status: string) => boolean,
  timeoutMs = 5000
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    const job = res.body.data.job;
    if (predicate(job.status)) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for status predicate on job ${jobId}`);
}

describe('Worker Resilience (Timeout, Cancel, Health Responsiveness, Startup Reconciler, Quota)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = createTestContext({
      maxWorkers: 1,
      maxConcurrentJobsPerUser: 2,
      timeoutOverridesMs: { hamilton: 250 },
      limitsOverride: {
        HAMILTON_MAX_MS: 30_000,
        HAMILTON_MAX_STATES: 50_000_000,
      },
    });
    await ctx.resetDb();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  async function setupUserAndGraphs(email: string) {
    const reg = await request(ctx.app).post('/api/v1/auth/register').send({
      email,
      password: 'password123',
      name: 'Resilience User',
    });
    const token = reg.body.data.accessToken as string;

    const slowRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Slow Hamilton',
        rawInput: buildSlowUnsolvableHamiltonGraph(),
        directed: false,
        weighted: false,
      });

    const fastRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Fast BFS',
        rawInput: '4 3\n1 2\n2 3\n3 4',
        directed: false,
        weighted: false,
      });

    return {
      token,
      slowGraphId: slowRes.body.data.graph.id as string,
      fastGraphId: fastRes.body.data.graph.id as string,
    };
  }

  it('retries a pending job after a temporary cache storage failure without a new submission', async () => {
    const waiting = await setupUserAndGraphs('waiting-cache@example.com');
    const producer = await setupUserAndGraphs('producing-cache@example.com');
    const submitBfs = ({ token, fastGraphId }: typeof waiting) => request(ctx.app)
      .post('/api/v1/jobs').set('Authorization', `Bearer ${token}`)
      .send({ graphId: fastGraphId, algorithmId: 'bfs', params: { source: 1 } });

    const enqueue = vi.spyOn(ctx.queue, 'enqueue').mockImplementationOnce(() => {});
    const pending = await submitBfs(waiting).expect(202);
    expect(enqueue).toHaveBeenCalledTimes(1);
    enqueue.mockRestore();
    const initial = await submitBfs(producer).expect(202);
    const completed = await waitForStatus(ctx.app, producer.token, initial.body.data.job.id,
      (status) => status === 'COMPLETED');
    expect(completed.cacheHit).toBe(false);

    const exists = vi.spyOn(ctx.storage, 'exists').mockRejectedValueOnce(new Error('Storage temporarily unavailable'));
    try {
      const jobId = pending.body.data.job.id;
      ctx.queue.enqueue(jobId);
      await vi.waitFor(() => expect(exists).toHaveBeenCalledTimes(1));
      expect((await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('PENDING');
      const reused = await waitForStatus(ctx.app, waiting.token, jobId, (status) => status === 'COMPLETED');
      expect(reused.cacheHit).toBe(true);
    } finally {
      exists.mockRestore();
    }
  });

  it('releases a claimed job when remote input loading fails before worker startup', async () => {
    const { token, fastGraphId } = await setupUserAndGraphs('read-failure@example.com');
    Object.defineProperty(ctx.storage, 'resolveLocalPath', { value: undefined, configurable: true });
    const read = vi.spyOn(ctx.storage, 'getText').mockRejectedValueOnce(new Error('storage offline'));
    try {
      const submitted = await request(ctx.app).post('/api/v1/jobs').set('Authorization', `Bearer ${token}`)
        .send({ graphId: fastGraphId, algorithmId: 'bfs', params: { source: 1 } });
      const failed = await waitForStatus(ctx.app, token, submitted.body.data.job.id, status => status === 'FAILED');
      expect(failed.errorCode).toBe('WORKER_START_FAILED');
      expect(ctx.queue.getStats().activeWorkers).toBe(0);
    } finally {
      Reflect.deleteProperty(ctx.storage, 'resolveLocalPath');
      read.mockRestore();
    }
  });

  it('keeps /health responsive during heavy worker execution, enforces TIMEOUT, and frees worker slot', async () => {
    const { token, slowGraphId, fastGraphId } = await setupUserAndGraphs('timeout@example.com');

    const slowJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: slowGraphId, algorithmId: 'hamilton', params: { source: 1 } });
    expect(slowJob.status).toBe(202);

    // Health check remains fast while heavy job runs in worker_threads
    const healthStart = Date.now();
    const healthRes = await request(ctx.app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(Date.now() - healthStart).toBeLessThan(1000);

    const timedOut = await waitForStatus(
      ctx.app,
      token,
      slowJob.body.data.job.id,
      (s) => s === 'TIMEOUT'
    );
    expect(timedOut.status).toBe('TIMEOUT');
    expect(timedOut.errorCode).toBe('JOB_TIMEOUT');

    // Subsequent job executes cleanly using freed worker slot
    const fastJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: fastGraphId, algorithmId: 'bfs', params: { source: 1, target: 4 } });
    expect(fastJob.status).toBe(202);
    const doneFast = await waitForStatus(
      ctx.app,
      token,
      fastJob.body.data.job.id,
      (s) => s === 'COMPLETED'
    );
    expect(doneFast.summaryJson.hops).toBe(3);
  });

  it('cancels a RUNNING job immediately and rejects cancelling completed/cancelled jobs with 409', async () => {
    const cancelCtx = createTestContext({
      maxWorkers: 1,
      timeoutOverridesMs: { hamilton: 10_000 },
      limitsOverride: {
        HAMILTON_MAX_MS: 30_000,
        HAMILTON_MAX_STATES: 50_000_000,
      },
    });
    await cancelCtx.resetDb();

    try {
      const reg = await request(cancelCtx.app).post('/api/v1/auth/register').send({
        email: 'cancel@example.com',
        password: 'password123',
        name: 'Cancel User',
      });
      const token = reg.body.data.accessToken as string;
      const g = await request(cancelCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Slow Cancel',
          rawInput: buildSlowUnsolvableHamiltonGraph(),
          directed: false,
          weighted: false,
        });

      const created = await request(cancelCtx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .send({ graphId: g.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 } });
      const jobId = created.body.data.job.id as string;

      await waitForStatus(cancelCtx.app, token, jobId, (s) => s === 'RUNNING');

      const cancelRes = await request(cancelCtx.app)
        .post(`/api/v1/jobs/${jobId}/cancel`)
        .set('Authorization', `Bearer ${token}`);
      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.data.job.status).toBe('CANCELLED');

      const secondCancel = await request(cancelCtx.app)
        .post(`/api/v1/jobs/${jobId}/cancel`)
        .set('Authorization', `Bearer ${token}`);
      expect(secondCancel.status).toBe(409);
      expect(secondCancel.body.error.code).toBe('JOB_NOT_CANCELLABLE');
    } finally {
      await cancelCtx.cleanup();
    }
  });

  it('reconciles stale RUNNING jobs and re-enqueues orphaned PENDING jobs on startup', async () => {
    const { token, fastGraphId } = await setupUserAndGraphs('reconcile@example.com');
    const userGraph = await ctx.prisma.userGraph.findUniqueOrThrow({
      where: { id: fastGraphId },
    });

    const staleRunning = await ctx.prisma.computationJob.create({
      data: {
        userId: userGraph.userId,
        userGraphId: userGraph.id,
        graphBlobId: userGraph.graphBlobId,
        requestedAlgorithmId: 'bfs',
        resolvedAlgorithmId: 'bfs',
        params: { source: 1 },
        status: 'RUNNING',
        startedAt: new Date(),
      },
    });

    const orphanedPending = await ctx.prisma.computationJob.create({
      data: {
        userId: userGraph.userId,
        userGraphId: userGraph.id,
        graphBlobId: userGraph.graphBlobId,
        requestedAlgorithmId: 'bfs',
        resolvedAlgorithmId: 'bfs',
        params: { source: 1, target: 4 },
        status: 'PENDING',
      },
    });

    await ctx.queue.reconcileOnStartup();

    const updatedStale = await ctx.prisma.computationJob.findUniqueOrThrow({
      where: { id: staleRunning.id },
    });
    expect(updatedStale.status).toBe('FAILED');
    expect(updatedStale.errorCode).toBe('SERVER_RESTARTED');

    const completedOrphan = await waitForStatus(
      ctx.app,
      token,
      orphanedPending.id,
      (s) => s === 'COMPLETED'
    );
    expect(completedOrphan.summaryJson.hops).toBe(3);
  });

  it('enforces maxConcurrentJobs atomically under concurrent requests', async () => {
    const quotaCtx = createTestContext({
      maxWorkers: 1,
      maxConcurrentJobsPerUser: 2,
      timeoutOverridesMs: { hamilton: 5000 },
      limitsOverride: {
        HAMILTON_MAX_MS: 30_000,
        HAMILTON_MAX_STATES: 50_000_000,
      },
    });
    await quotaCtx.resetDb();

    try {
      const reg = await request(quotaCtx.app).post('/api/v1/auth/register').send({
        email: 'quota@example.com',
        password: 'password123',
        name: 'Quota User',
      });
      const token = reg.body.data.accessToken as string;
      const g = await request(quotaCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Slow Quota',
          rawInput: buildSlowUnsolvableHamiltonGraph(),
          directed: false,
          weighted: false,
        });
      const graphId = g.body.data.graph.id;

      const responses = await Promise.all([
        request(quotaCtx.app)
          .post('/api/v1/jobs')
          .set('Authorization', `Bearer ${token}`)
          .send({ graphId, algorithmId: 'hamilton', params: { source: 1 } }),
        request(quotaCtx.app)
          .post('/api/v1/jobs')
          .set('Authorization', `Bearer ${token}`)
          .send({ graphId, algorithmId: 'hamilton', params: { source: 1 } }),
        request(quotaCtx.app)
          .post('/api/v1/jobs')
          .set('Authorization', `Bearer ${token}`)
          .send({ graphId, algorithmId: 'hamilton', params: { source: 1 } }),
      ]);

      const accepted = responses.filter((r) => r.status === 202);
      const rejected = responses.filter((r) => r.status === 429);
      expect(accepted).toHaveLength(2);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].body.error.code).toBe('QUOTA_EXCEEDED');
    } finally {
      await quotaCtx.cleanup();
    }
  });

  it('coalesces concurrent identical jobs across 2 users and lets user B complete when user A cancels', async () => {
    const coalCtx = createTestContext({
      maxWorkers: 1,
      timeoutOverridesMs: { hamilton: 10_000 },
      limitsOverride: {
        HAMILTON_MAX_MS: 30_000,
        HAMILTON_MAX_STATES: 50_000_000,
      },
    });
    await coalCtx.resetDb();

    try {
      // Đồ thị 16 đỉnh (hai K_8 nối bởi 1 cầu): đủ lâu (~150-250ms) để hai request chắc chắn coalescing song song
      const edges: string[] = [];
      for (let i = 1; i <= 8; i++) {
        for (let j = i + 1; j <= 8; j++) edges.push(`${i} ${j}`);
      }
      for (let i = 9; i <= 16; i++) {
        for (let j = i + 1; j <= 16; j++) edges.push(`${i} ${j}`);
      }
      edges.push('8 9');
      const raw16 = `16 ${edges.length}\n${edges.join('\n')}`;

      const regA = await request(coalCtx.app).post('/api/v1/auth/register').send({
        email: 'coala@example.com',
        password: 'password123',
        name: 'Coal A',
      });
      const regB = await request(coalCtx.app).post('/api/v1/auth/register').send({
        email: 'coalb@example.com',
        password: 'password123',
        name: 'Coal B',
      });
      const tokenA = regA.body.data.accessToken as string;
      const tokenB = regB.body.data.accessToken as string;

      const gA = await request(coalCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Coal A', rawInput: raw16, directed: false, weighted: false });
      const gB = await request(coalCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ title: 'Coal B', rawInput: raw16, directed: false, weighted: false });

      const writing = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const putText = coalCtx.storage.putText.bind(coalCtx.storage);
      vi.spyOn(coalCtx.storage, 'putText').mockImplementation(async (key, content) => {
        writing.resolve();
        await release.promise;
        return putText(key, content);
      });
      const [resA, resB] = await Promise.all([
        request(coalCtx.app)
          .post('/api/v1/jobs')
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ graphId: gA.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 } }),
        request(coalCtx.app)
          .post('/api/v1/jobs')
          .set('Authorization', `Bearer ${tokenB}`)
          .send({ graphId: gB.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 } }),
      ]);

      expect(resA.status).toBe(202);
      expect(resB.status).toBe(202);
      const jobIdA = resA.body.data.job.id as string;
      const jobIdB = resB.body.data.job.id as string;

      const statuses: string[] = [];
      const off = coalCtx.queue.subscribeJobEvents(jobIdA, ev => statuses.push(ev.status));
      await writing.promise;
      const cancelA = await request(coalCtx.app)
        .post(`/api/v1/jobs/${jobIdA}/cancel`)
        .set('Authorization', `Bearer ${tokenA}`);
      release.resolve();
      expect(cancelA.status).toBe(200);

      // User B MUST always reach COMPLETED!
      const finalB = await waitForStatus(
        coalCtx.app,
        tokenB,
        jobIdB,
        (s) => s === 'COMPLETED'
      );
      expect(finalB.status).toBe('COMPLETED');
      off();
      expect(statuses.at(-1)).toBe('CANCELLED');
      expect(['NO_SOLUTION', 'LIMIT_REACHED']).toContain(finalB.summaryJson.status);
    } finally {
      await coalCtx.cleanup();
    }
  });

  it('re-queues a coalesced waiter if the leader settles while its PENDING->RUNNING claim is in flight', async () => {
    const raceCtx = createTestContext({
      maxWorkers: 1,
      timeoutOverridesMs: { hamilton: 10_000 },
      limitsOverride: {
        HAMILTON_MAX_MS: 30_000,
        HAMILTON_MAX_STATES: 50_000_000,
      },
    });
    await raceCtx.resetDb();

    try {
      const edges: string[] = [];
      for (let i = 1; i <= 8; i++) {
        for (let j = i + 1; j <= 8; j++) edges.push(`${i} ${j}`);
      }
      for (let i = 9; i <= 16; i++) {
        for (let j = i + 1; j <= 16; j++) edges.push(`${i} ${j}`);
      }
      edges.push('8 9');
      const raw16 = `16 ${edges.length}\n${edges.join('\n')}`;

      const regA = await request(raceCtx.app).post('/api/v1/auth/register').send({
        email: 'race-a@example.com',
        password: 'password123',
        name: 'Race A',
      });
      const regB = await request(raceCtx.app).post('/api/v1/auth/register').send({
        email: 'race-b@example.com',
        password: 'password123',
        name: 'Race B',
      });
      const tokenA = regA.body.data.accessToken as string;
      const tokenB = regB.body.data.accessToken as string;

      const gA = await request(raceCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Race A', rawInput: raw16, directed: false, weighted: false });
      const gB = await request(raceCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ title: 'Race B', rawInput: raw16, directed: false, weighted: false });

      const firstCompleted = Promise.withResolvers<void>();
      let firstJobId: string | null = null;
      let delayedSecondClaim = false;
      const writeResultSpy = vi.spyOn(raceCtx.storage, 'putText');
      const origUpdateMany = raceCtx.prisma.computationJob.updateMany.bind(raceCtx.prisma.computationJob);
      const updateSpy = vi
        .spyOn(raceCtx.prisma.computationJob, 'updateMany')
        .mockImplementation(async (args: Parameters<typeof origUpdateMany>[0]) => {
          const where = args?.where as { id?: unknown; status?: unknown } | undefined;
          const data = args?.data as { status?: unknown } | undefined;
          if (typeof where?.id === 'string' && where.status === 'PENDING' && data?.status === 'RUNNING') {
            if (firstJobId === null) {
              firstJobId = where.id;
              const off = raceCtx.queue.subscribeJobEvents(firstJobId, (ev) => {
                if (ev.status === 'COMPLETED') {
                  off();
                  setTimeout(() => firstCompleted.resolve(), 25);
                }
              });
            } else if (!delayedSecondClaim) {
              delayedSecondClaim = true;
              await firstCompleted.promise;
            }
          }
          return origUpdateMany(args);
        });

      try {
        const [resA, resB] = await Promise.all([
          request(raceCtx.app)
            .post('/api/v1/jobs')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ graphId: gA.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 } }),
          request(raceCtx.app)
            .post('/api/v1/jobs')
            .set('Authorization', `Bearer ${tokenB}`)
            .send({ graphId: gB.body.data.graph.id, algorithmId: 'hamilton', params: { source: 1 } }),
        ]);

        expect(resA.status).toBe(202);
        expect(resB.status).toBe(202);

        const jobIdA = resA.body.data.job.id as string;
        const jobIdB = resB.body.data.job.id as string;
        const waiterToken = firstJobId === jobIdA ? tokenB : tokenA;
        const waiterJobId = firstJobId === jobIdA ? jobIdB : jobIdA;

        await firstCompleted.promise;
        expect(delayedSecondClaim).toBe(true);

        const finalWaiter = await waitForStatus(
          raceCtx.app,
          waiterToken,
          waiterJobId,
          (s) => s === 'COMPLETED',
          3000
        );
        expect(finalWaiter.status).toBe('COMPLETED');
        expect(finalWaiter.cacheHit).toBe(true);
        const jobs = await raceCtx.prisma.computationJob.findMany({
          where: { id: { in: [jobIdA, jobIdB] } },
        });
        expect(jobs[0].outputStorageKey).toBeTruthy();
        expect(jobs[0].outputStorageKey).toBe(jobs[1].outputStorageKey);
        expect(writeResultSpy.mock.calls.filter(([key]) => key.startsWith('jobs/'))).toHaveLength(1);
      } finally {
        updateSpy.mockRestore();
        writeResultSpy.mockRestore();
      }
    } finally {
      await raceCtx.cleanup();
    }
  });
});
