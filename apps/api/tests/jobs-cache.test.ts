import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './helpers/testApp.js';

async function waitForCompleted(
  app: TestContext['app'],
  token: string,
  jobId: string,
  timeoutMs = 5000
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    const job = res.body.data.job;
    if (job.status !== 'PENDING' && job.status !== 'RUNNING') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('Mốc 1D: Canonical Cache, auto_sp Equivalence, Atomic Idempotency & Artifact Lifecycle', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = createTestContext();
    await ctx.resetDb();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  async function registerUser(email: string, name: string) {
    const res = await request(ctx.app).post('/api/v1/auth/register').send({
      email,
      password: 'password123',
      name,
    });
    return res.body.data.accessToken as string;
  }

  async function saveGraph(
    token: string,
    payload: { title: string; rawInput: string; directed: boolean; weighted: boolean }
  ) {
    const res = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    return res.body.data.graph;
  }

  it('hits shared cache across equivalent permuted inputs and auto_sp <-> dijkstra / bfs / bellman_ford', async () => {
    const tokenA = await registerUser('cachea@example.com', 'Cache A');
    const tokenB = await registerUser('cacheb@example.com', 'Cache B');

    // 1) Weighted non-negative undirected graph: User A runs dijkstra -> cache miss (202)
    const gA = await saveGraph(tokenA, {
      title: 'Weighted A',
      rawInput: '4 4\n1 2 2.5\n2 4 3\n1 3 4\n3 4 2',
      directed: false,
      weighted: true,
    });

    const job1Res = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        graphId: gA.id,
        algorithmId: 'dijkstra',
        params: { source: 1, target: 4 },
      });
    expect(job1Res.status).toBe(202);
    expect(job1Res.body.data.job.cacheHit).toBe(false);

    const completed1 = await waitForCompleted(ctx.app, tokenA, job1Res.body.data.job.id);
    expect(completed1.status).toBe('COMPLETED');
    expect(completed1.cacheId).toBeTruthy();

    // User B uploads equivalent graph (permuted, flipped edges, comments, decimals) and requests auto_sp -> cache hit (200)
    const gB = await saveGraph(tokenB, {
      title: 'Weighted B Permuted',
      rawInput: '# permuted\n4 4\n4 3 2.00\n3 1 4\n4 2 3.0\n2 1 2.500',
      directed: false,
      weighted: true,
    });

    const job2Res = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        graphId: gB.id,
        algorithmId: 'auto_sp',
        params: { source: 1, target: 4 },
      });
    expect(job2Res.status).toBe(200);
    expect(job2Res.body.data.job.status).toBe('COMPLETED');
    expect(job2Res.body.data.job.cacheHit).toBe(true);
    expect(job2Res.body.data.job.resolvedAlgorithmId).toBe('dijkstra');
    expect(job2Res.body.data.job.summaryJson.totalWeightUnits).toBe(5500);

    // 2) Unweighted graph: bfs then auto_sp -> cache hit
    const unwGraph = await saveGraph(tokenA, {
      title: 'Unweighted',
      rawInput: '4 4\n1 2\n2 4\n1 3\n3 4',
      directed: true,
      weighted: false,
    });
    const bfsRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: unwGraph.id, algorithmId: 'bfs', params: { source: 1, target: 4 } });
    expect(bfsRes.status).toBe(202);
    await waitForCompleted(ctx.app, tokenA, bfsRes.body.data.job.id);

    const autoUnwRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: unwGraph.id, algorithmId: 'auto_sp', params: { source: 1, target: 4 } });
    expect(autoUnwRes.status).toBe(200);
    expect(autoUnwRes.body.data.job.cacheHit).toBe(true);
    expect(autoUnwRes.body.data.job.resolvedAlgorithmId).toBe('bfs');

    // 3) Negative weighted graph: bellman_ford then auto_sp -> cache hit
    const negGraph = await saveGraph(tokenA, {
      title: 'Negative Edge',
      rawInput: '3 2\n1 2 4\n2 3 -2',
      directed: true,
      weighted: true,
    });
    const bfRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: negGraph.id, algorithmId: 'bellman_ford', params: { source: 1, target: 3 } });
    expect(bfRes.status).toBe(202);
    await waitForCompleted(ctx.app, tokenA, bfRes.body.data.job.id);

    const autoNegRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: negGraph.id, algorithmId: 'auto_sp', params: { source: 1, target: 3 } });
    expect(autoNegRes.status).toBe(200);
    expect(autoNegRes.body.data.job.cacheHit).toBe(true);
    expect(autoNegRes.body.data.job.resolvedAlgorithmId).toBe('bellman_ford');
  });

  it('isolates PRIVATE cache per user and invalidates cache when algoVersion increases', async () => {
    const tokenA = await registerUser('priva@example.com', 'Private A');
    const tokenB = await registerUser('privb@example.com', 'Private B');

    const gA = await saveGraph(tokenA, {
      title: 'Private Graph A',
      rawInput: '3 2\n1 2 5\n2 3 5',
      directed: true,
      weighted: true,
    });
    const gB = await saveGraph(tokenB, {
      title: 'Private Graph B',
      rawInput: '3 2\n1 2 5\n2 3 5',
      directed: true,
      weighted: true,
    });

    const jobA = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        graphId: gA.id,
        algorithmId: 'dijkstra',
        params: { source: 1, target: 3 },
        cacheScope: 'PRIVATE',
      });
    expect(jobA.status).toBe(202);
    await waitForCompleted(ctx.app, tokenA, jobA.body.data.job.id);

    // User B with PRIVATE scope must NOT hit User A's private cache
    const jobB = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        graphId: gB.id,
        algorithmId: 'dijkstra',
        params: { source: 1, target: 3 },
        cacheScope: 'PRIVATE',
      });
    expect(jobB.status).toBe(202);
    expect(jobB.body.data.job.cacheHit).toBe(false);
    await waitForCompleted(ctx.app, tokenB, jobB.body.data.job.id);

    // User A repeating PRIVATE request DOES hit own private cache
    const jobA2 = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        graphId: gA.id,
        algorithmId: 'dijkstra',
        params: { source: 1, target: 3 },
        cacheScope: 'PRIVATE',
      });
    expect(jobA2.status).toBe(200);
    expect(jobA2.body.data.job.cacheHit).toBe(true);

    // Bumping algoVersion in a new app instance forces recompute (cache miss)
    const oldCache = await ctx.prisma.computationCache.findUniqueOrThrow({
      where: { id: jobA2.body.data.job.cacheId },
    });
    const graphBlob = await ctx.prisma.graphBlob.findUniqueOrThrow({ where: { id: oldCache.graphBlobId } });
    const v2Ctx = createTestContext({ algoVersions: { dijkstra: oldCache.algoVersion + 1 } });
    try {
      for (const key of [graphBlob.storageKey, oldCache.outputStorageKey!]) {
        await v2Ctx.storage.putText(key, await ctx.storage.getText(key));
      }
      const jobV2 = await request(v2Ctx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          graphId: gA.id,
          algorithmId: 'dijkstra',
          params: { source: 1, target: 3 },
          cacheScope: 'PRIVATE',
        });
      expect(jobV2.status).toBe(202);
      expect(jobV2.body.data.job.cacheHit).toBe(false);
      expect((await waitForCompleted(v2Ctx.app, tokenA, jobV2.body.data.job.id)).status).toBe('COMPLETED');
    } finally {
      await v2Ctx.cleanup();
    }
  });

  it('enforces atomic Idempotency-Key across concurrent identical requests and rejects payload mismatch with 409', async () => {
    const token = await registerUser('idem@example.com', 'Idem User');
    const g = await saveGraph(token, {
      title: 'Idem Graph',
      rawInput: '4 3\n1 2 1\n2 3 2\n3 4 3',
      directed: true,
      weighted: true,
    });

    const idemKey = 'client-submit-key-001';
    const [r1, r2] = await Promise.all([
      request(ctx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', idemKey)
        .send({ graphId: g.id, algorithmId: 'dijkstra', params: { source: 1, target: 4 } }),
      request(ctx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', idemKey)
        .send({ graphId: g.id, algorithmId: 'dijkstra', params: { source: 1, target: 4 } }),
    ]);

    expect(r1.status).toBe(202);
    expect(r2.status).toBe(202);
    expect(r1.body.data.job.id).toBe(r2.body.data.job.id);
    expect(await ctx.prisma.computationJob.count({ where: { userId: (await ctx.prisma.user.findFirstOrThrow()).id } })).toBe(1);

    await waitForCompleted(ctx.app, token, r1.body.data.job.id);

    // Same key with different payload -> 409 CONFLICT
    const conflictRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idemKey)
      .send({ graphId: g.id, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('CONFLICT');
  });

  it('keeps old job history downloadable after cache deletion while reporting expired artifacts as unavailable', async () => {
    const token = await registerUser('lifecycle@example.com', 'Lifecycle User');
    const g = await saveGraph(token, {
      title: 'Lifecycle Graph',
      rawInput: '3 2\n1 2 10\n2 3 5',
      directed: true,
      weighted: true,
    });

    const jobRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: g.id, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    const jobId = jobRes.body.data.job.id as string;
    const completed = await waitForCompleted(ctx.app, token, jobId);
    expect(completed.cacheId).toBeTruthy();

    // 1) Delete cache row (artifact file on disk still exists)
    await ctx.prisma.computationCache.delete({ where: { id: completed.cacheId } });

    const historyAfterCacheDelete = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(historyAfterCacheDelete.status).toBe(200);
    expect(historyAfterCacheDelete.body.data.job.summaryJson).toBeTruthy();
    expect(historyAfterCacheDelete.body.data.job.artifactAvailable).toBe(true);

    const dlStillWorks = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlStillWorks.status).toBe(200);

    // New request now misses cache and recomputes
    const rerunAfterDelete = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: g.id, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    expect(rerunAfterDelete.status).toBe(202);
    expect(rerunAfterDelete.body.data.job.cacheHit).toBe(false);
    await waitForCompleted(ctx.app, token, rerunAfterDelete.body.data.job.id);

    // 2) Simulate artifact expiration + cleanup -> summaryJson preserved, artifactAvailable: false
    await ctx.prisma.computationJob.update({
      where: { id: jobId },
      data: { outputStorageKey: null, artifactExpiresAt: new Date(Date.now() - 1000) },
    });

    const historyAfterExpiry = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(historyAfterExpiry.status).toBe(200);
    expect(historyAfterExpiry.body.data.job.summaryJson).toBeTruthy();
    expect(historyAfterExpiry.body.data.job.artifactAvailable).toBe(false);

    const dlExpired = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlExpired.status).toBe(410);
    expect(dlExpired.body.error.code).toBe('ARTIFACT_EXPIRED');
  });
});
