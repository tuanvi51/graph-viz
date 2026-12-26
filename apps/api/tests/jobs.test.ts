import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './helpers/testApp.js';

async function waitForJobTerminal(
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
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('Jobs API (Execution, History, Download & Expiry)', () => {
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

  async function registerAndSaveGraph(
    email: string,
    payload: { title: string; rawInput: string; directed: boolean; weighted: boolean }
  ) {
    const reg = await request(ctx.app).post('/api/v1/auth/register').send({
      email,
      password: 'password123',
      name: email.split('@')[0],
    });
    const token = reg.body.data.accessToken as string;
    const saved = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    return { token, graph: saved.body.data.graph };
  }

  it('rejects DFS path requests without a destination before creating a job', async () => {
    const { token, graph } = await registerAndSaveGraph('dfs-path@example.com', {
      title: 'DFS Path',
      rawInput: '3 2\n1 2\n2 3',
      directed: true,
      weighted: false,
    });
    const submit = (params: { dfsMode: string; source: number; target?: number | string | null }) =>
      request(ctx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .send({ graphId: graph.id, algorithmId: 'dfs', params });

    for (const target of [undefined, null, '']) {
      const rejected = await submit({ dfsMode: 'path', source: 1, target });
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toMatchObject({ code: 'ALGORITHM_NOT_APPLICABLE' });
    }
    expect(await ctx.prisma.computationJob.count()).toBe(0);

    for (const [params, summaryKey] of [
      [{ dfsMode: 'path', source: 1, target: 3 }, 'dfs.summary_path'],
      [{ dfsMode: 'traversal', source: 1 }, 'dfs.summary_traversal'],
    ] as const) {
      const accepted = await submit(params);
      expect(accepted.status).toBe(202);
      const completed = await waitForJobTerminal(ctx.app, token, accepted.body.data.job.id);
      expect(completed).toMatchObject({ status: 'COMPLETED', summaryJson: { summaryKey } });
    }
  });

  it('runs a job in worker_threads, resolves auto_sp, lists history, and downloads JSON without dynamic edgeIds', async () => {
    const { token, graph } = await registerAndSaveGraph('runner@example.com', {
      title: 'Negative Edge Shortest Path',
      rawInput: '4 4\n1 2 4\n1 3 5\n2 3 -2\n3 4 3',
      directed: true,
      weighted: true,
    });

    const createRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId: graph.id,
        algorithmId: 'auto_sp',
        params: { source: 1, target: 4 },
      });

    expect(createRes.status).toBe(202);
    const createdJob = createRes.body.data.job;
    expect(createdJob.status).toBe('PENDING');

    const completedJob = await waitForJobTerminal(ctx.app, token, createdJob.id);
    expect(completedJob.status).toBe('COMPLETED');
    expect(completedJob.resolvedAlgorithmId).toBe('bellman_ford');
    expect(completedJob.artifactAvailable).toBe(true);
    expect(completedJob.summaryJson).toMatchObject({
      status: 'FOUND',
      algorithmId: 'bellman_ford',
      totalWeightUnits: 5000,
      totalWeightLabel: '5',
    });

    // Download JSON artifact and verify stable edge keys
    const dlRes = await request(ctx.app)
      .get(`/api/v1/jobs/${createdJob.id}/download`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toContain('application/json');
    expect(dlRes.headers['content-disposition']).toContain('attachment;');
    const artifact = JSON.parse(dlRes.text);
    expect(artifact.result.pathVertices).toEqual([1, 2, 3, 4]);
    expect(artifact.result.pathEdgeIds).toEqual(['1>2:4000', '2>3:-2000', '3>4:3000']);
    expect(dlRes.text).not.toMatch(/"e_\d+"/);

    // List history with graphId filter
    const listRes = await request(ctx.app)
      .get(`/api/v1/jobs?graphId=${graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.jobs).toHaveLength(1);
    expect(listRes.body.data.jobs[0].id).toBe(createdJob.id);
  });

  it('enforces ownership, applicability errors, and artifact expiration handling', async () => {
    const { token: tokenA, graph: graphA } = await registerAndSaveGraph('ownera@example.com', {
      title: 'Directed Graph',
      rawInput: '3 3\n1 2 1\n2 3 -5\n1 3 2',
      directed: true,
      weighted: true,
    });
    const { token: tokenB } = await registerAndSaveGraph('ownerb@example.com', {
      title: 'Other Graph',
      rawInput: '2 1\n1 2',
      directed: false,
      weighted: false,
    });

    // Kruskal on directed graph -> immediate 400
    const badAlgo = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: graphA.id, algorithmId: 'kruskal', params: {} });
    expect(badAlgo.status).toBe(400);
    expect(badAlgo.body.error.code).toBe('ALGORITHM_NOT_APPLICABLE');

    // Dijkstra on negative edge -> worker fails cleanly with ALGORITHM_NOT_APPLICABLE
    const dijNeg = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: graphA.id, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    expect(dijNeg.status).toBe(202);
    const failedJob = await waitForJobTerminal(ctx.app, tokenA, dijNeg.body.data.job.id);
    expect(failedJob.status).toBe('FAILED');
    expect(failedJob.errorCode).toBe('ALGORITHM_NOT_APPLICABLE');

    // Valid BFS job
    const bfsRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ graphId: graphA.id, algorithmId: 'bfs', params: { source: 1, target: 3 } });
    const bfsJobId = bfsRes.body.data.job.id;
    const completedBfs = await waitForJobTerminal(ctx.app, tokenA, bfsJobId);
    expect(completedBfs.status).toBe('COMPLETED');

    // Ownership checks for user B -> 403
    expect(
      (await request(ctx.app).get(`/api/v1/jobs/${bfsJobId}`).set('Authorization', `Bearer ${tokenB}`)).status
    ).toBe(403);
    expect(
      (await request(ctx.app).post(`/api/v1/jobs/${bfsJobId}/cancel`).set('Authorization', `Bearer ${tokenB}`)).status
    ).toBe(403);
    expect(
      (await request(ctx.app).get(`/api/v1/jobs/${bfsJobId}/download`).set('Authorization', `Bearer ${tokenB}`)).status
    ).toBe(403);

    // Simulate expired artifact -> summaryJson remains, download returns 410 ARTIFACT_EXPIRED
    await ctx.prisma.computationJob.update({
      where: { id: bfsJobId },
      data: { artifactExpiresAt: new Date(Date.now() - 1000) },
    });

    const expiredMeta = await request(ctx.app)
      .get(`/api/v1/jobs/${bfsJobId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(expiredMeta.status).toBe(200);
    expect(expiredMeta.body.data.job.artifactAvailable).toBe(false);
    expect(expiredMeta.body.data.job.summaryJson).toBeTruthy();

    const expiredDl = await request(ctx.app)
      .get(`/api/v1/jobs/${bfsJobId}/download`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(expiredDl.status).toBe(410);
    expect(expiredDl.body.error.code).toBe('ARTIFACT_EXPIRED');
  });

  it('reports a missing unexpired artifact consistently and allows recalculation', async () => {
    const { token, graph } = await registerAndSaveGraph('missing-artifact@example.com', {
      title: 'Missing Artifact', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false,
    });
    const authorization = `Bearer ${token}`;
    const submit = () => request(ctx.app).post('/api/v1/jobs')
      .set('Authorization', authorization).send({ graphId: graph.id, algorithmId: 'floyd_warshall' });
    const first = await submit();
    expect(first.status).toBe(202);
    const id = first.body.data.job.id;
    expect((await waitForJobTerminal(ctx.app, token, id)).artifactAvailable).toBe(true);
    const row = await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id } });
    expect(row.artifactExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    await ctx.storage.delete(row.outputStorageKey!);

    const url = `/api/v1/jobs/${id}`;
    const detail = await request(ctx.app).get(url).set('Authorization', authorization);
    expect(detail.body.data.job).toMatchObject({
      status: 'COMPLETED', artifactAvailable: false, summaryJson: expect.any(Object),
    });
    const history = await request(ctx.app).get('/api/v1/jobs').set('Authorization', authorization);
    expect(history.body.data.jobs).toMatchObject([{ id, artifactAvailable: false }]);
    for (const path of ['/download', '/pair?u=1&v=3']) {
      const unavailable = await request(ctx.app).get(url + path).set('Authorization', authorization);
      expect(unavailable.status).toBe(410);
      expect(unavailable.body.error.code).toBe('ARTIFACT_EXPIRED');
    }

    const recalculated = await submit();
    expect(recalculated.status).toBe(202);
    expect((await waitForJobTerminal(ctx.app, token, recalculated.body.data.job.id)).artifactAvailable).toBe(true);
    const original = await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id } });
    expect(original.outputStorageKey).toBe(row.outputStorageKey);
  });
});
