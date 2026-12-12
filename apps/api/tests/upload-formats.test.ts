import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateSampleGraph } from '@prj/graph-core';
import { runArtifactExpiryGc, runOrphanFileGc } from '../src/modules/cleanup/gcTasks.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

async function waitForTerminal(
  app: TestContext['app'],
  token: string,
  jobId: string,
  timeoutMs = 8000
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

describe('V2: Streaming Upload, Hygiene, Formats, Label Snapshots, CSR Preview, GC & /docs', () => {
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

  async function register(email: string, name: string) {
    const res = await request(ctx.app).post('/api/v1/auth/register').send({
      email,
      password: 'password123',
      name,
    });
    return res.body.data.accessToken as string;
  }

  it('uploads CSV with string labels, runs job, preserves labels in JSON/TXT/CSV export even after deleting UserGraph', async () => {
    const token = await register('csvuser@example.com', 'CSV User');
    const csvContent = [
      'from,to,weight',
      'HN,DN,750',
      'DN,HCM,900',
      'HN,HCM,1800',
    ].join('\n');

    const uploadRes = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Vietnam Routes')
      .field('directed', 'true')
      .field('weighted', 'true')
      .attach('file', Buffer.from(csvContent, 'utf8'), 'routes.csv');

    expect(uploadRes.status).toBe(201);
    const graph = uploadRes.body.data.graph;
    expect(graph.inputFormat).toBe('CSV');
    expect(graph.vertexCount).toBe(3);
    const detail = await request(ctx.app).get(`/api/v1/graphs/${graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.body.data.graph.displayLabels).toEqual({ 1: 'DN', 2: 'HCM', 3: 'HN' });

    // Check /auth/me includes quota stats
    const meRes = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.quota.usedStorageBytes).toBeGreaterThan(0);

    // Remember sorted labels: 1=DN, 2=HCM, 3=HN -> HN(3) -> HCM(2)
    const jobRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: graph.id, algorithmId: 'dijkstra', params: { source: 3, target: 2 } });
    expect(jobRes.status).toBe(202);
    const jobId = jobRes.body.data.job.id as string;

    const done = await waitForTerminal(ctx.app, token, jobId);
    expect(done.status).toBe('COMPLETED');

    // Delete UserGraph -> Job must STILL restore original labels from its snapshot!
    const delRes = await request(ctx.app)
      .delete(`/api/v1/graphs/${graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);

    const dlJson = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=json`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlJson.status).toBe(200);
    expect(JSON.parse(dlJson.text).result.pathVerticesLabeled).toEqual(['HN', 'DN', 'HCM']);

    const dlTxt = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=txt`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlTxt.status).toBe(200);
    expect(dlTxt.text).toContain('PATH: HN -> DN -> HCM');

    const dlCsv = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=csv`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlCsv.status).toBe(200);
    expect(dlCsv.text).toContain('edge,"HN","DN",750');
  });

  it('rejects oversized lines, huge ArrayBuffer headers before allocation, and storage quota overflow', async () => {
    const token = await register('hygiene@example.com', 'Hygiene');

    // 1) Long single line > 4096 chars
    const longLine = '1 '.repeat(2500);
    const longRes = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('directed', 'false')
      .field('weighted', 'false')
      .attach('file', Buffer.from(`3 1\n${longLine}`, 'utf8'), 'long.txt');
    expect(longRes.status).toBe(400);
    expect(longRes.body.error.code).toBe('GRAPH_PARSE_ERROR');

    // 2) Huge header n, m exceeding ArrayBuffer budget
    const oomHeaderRes = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('directed', 'false')
      .field('weighted', 'false')
      .attach('file', Buffer.from('50000000 50000000\n1 2', 'utf8'), 'huge-header.txt');
    expect(oomHeaderRes.status).toBe(400);
    expect(oomHeaderRes.body.error.code).toBe('GRAPH_PARSE_ERROR');

    // 3) Storage quota check with small limit
    const smallCtx = createTestContext({ defaultMaxStorageBytes: 50n });
    await smallCtx.resetDb();
    try {
      const reg = await request(smallCtx.app).post('/api/v1/auth/register').send({
        email: 'smallq@example.com',
        password: 'password123',
        name: 'Small Quota',
      });
      const smallToken = reg.body.data.accessToken as string;
      const bigText = generateSampleGraph({ type: 'tree', n: 30, weighted: true }).rawInput;
      const qRes = await request(smallCtx.app)
        .post('/api/v1/graphs/upload')
        .set('Authorization', `Bearer ${smallToken}`)
        .field('weighted', 'true')
        .attach('file', Buffer.from(bigText, 'utf8'), 'overquota.txt');
      expect(qRes.status).toBe(429);
      expect(qRes.body.error.code).toBe('QUOTA_EXCEEDED');
    } finally {
      await smallCtx.cleanup();
    }
  });

  it('preserves preview labels through history, a shared cache hit, and idempotent replay', async () => {
    const token = await register('label-history@example.com', 'Label History');
    const auth = `Bearer ${token}`;
    const city = (i: number) => `city${String(i).padStart(3, '0')}`;
    const csv = ['from,to', ...Array.from({ length: 200 }, (_, i) => `${city(i + 1)},${city(i + 2)}`)].join('\n');
    const up = await request(ctx.app).post('/api/v1/graphs/upload').set('Authorization', auth)
      .field('directed', 'true').field('weighted', 'false').attach('file', Buffer.from(csv), 'cities.csv');
    const payload = { graphId: up.body.data.graph.id, algorithmId: 'bfs', params: { source: 198, target: 201 } };
    const submit = () => request(ctx.app).post('/api/v1/jobs').set('Authorization', auth);
    const queued = await submit().send(payload);
    const done = await waitForTerminal(ctx.app, token, queued.body.data.job.id);
    const expected = { 1: city(198), 2: city(199), 3: city(200), 4: city(201) };
    expect(done.previewSubgraph.displayLabels).toEqual(expected);
    const history = await request(ctx.app).get('/api/v1/jobs').set('Authorization', auth);
    expect(history.body.data.jobs[0].previewSubgraph.displayLabels).toEqual(expected);
    const cached = await submit().set('Idempotency-Key', 'city-preview').send(payload);
    const replay = await submit().set('Idempotency-Key', 'city-preview').send(payload);
    expect(cached.status).toBe(200);
    expect(cached.body.data.job.previewSubgraph.displayLabels).toEqual(expected);
    expect(replay.body.data).toEqual(cached.body.data);
  });

  it('computes >2000 vertex graph via compact CSR and attaches <=200 vertex previewSubgraph', async () => {
    const token = await register('csr@example.com', 'CSR User');
    const largeTree = generateSampleGraph({
      type: 'tree',
      n: 2100,
      directed: false,
      weighted: true,
      seed: 9,
    });

    const up = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Large Tree 2100')
      .field('directed', 'false')
      .field('weighted', 'true')
      .attach('file', Buffer.from(largeTree.rawInput, 'utf8'), 'tree2100.txt');
    expect(up.status).toBe(201);

    const jobRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId: up.body.data.graph.id,
        algorithmId: 'dijkstra',
        params: { source: 1, target: 2100 },
      });
    expect(jobRes.status).toBe(202);

    const done = await waitForTerminal(ctx.app, token, jobRes.body.data.job.id);
    expect(done.status).toBe('COMPLETED');
    expect(done.previewSubgraph).toBeTruthy();
    expect(done.previewSubgraph.n).toBeLessThanOrEqual(200);
    expect(done.previewSubgraph.n).toBeGreaterThanOrEqual(2);
  });

  it('exposes /docs OpenAPI spec and runs Artifact Expiry GC & Orphan GC safely', async () => {
    const specRes = await request(ctx.app).get('/docs/openapi.json');
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe('3.0.3');
    const paths = specRes.body.paths;
    expect(paths['/jobs'].post.requestBody.content['application/json'].schema.properties.graphId.format).toBe('uuid');
    expect(paths['/jobs'].post.responses['202'].content['application/json'].schema.properties.data.properties.job.properties.status.enum).toContain('PENDING');
    expect(paths['/jobs/{id}/pair'].get.parameters.map((p: { name: string }) => p.name)).toEqual(['id', 'u', 'v']);

    const token = await register('gc@example.com', 'GC User');
    const up = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'GC Graph', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false });

    const jobRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: up.body.data.graph.id, algorithmId: 'bfs', params: { source: 1, target: 3 } });
    const jobId = jobRes.body.data.job.id as string;
    await waitForTerminal(ctx.app, token, jobId);

    // Expire artifact and run ArtifactExpiryGc
    await ctx.prisma.computationJob.update({
      where: { id: jobId },
      data: { artifactExpiresAt: new Date(Date.now() - 1000) },
    });
    await ctx.prisma.computationCache.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const expiryStats = await runArtifactExpiryGc(ctx.prisma, ctx.storage);
    expect(expiryStats.expiredJobs).toBe(1);
    expect(expiryStats.deletedFiles).toBe(1);

    // Orphan file GC removes unreferenced files while keeping active GraphBlob intact
    const activeBlob = await ctx.prisma.graphBlob.findFirstOrThrow();
    await ctx.storage.putText('orphan/stale.txt', 'garbage');
    const orphanStats = await runOrphanFileGc(ctx.prisma, ctx.storage, -1000);
    expect(orphanStats.deleted).toBeGreaterThanOrEqual(1);
    expect(await ctx.storage.exists('orphan/stale.txt')).toBe(false);
    expect(await ctx.storage.exists(activeBlob.storageKey)).toBe(true);
  });

  it('enforces MAX_OUTPUT_BYTES in compute worker when output payload exceeds budget', async () => {
    const tightCtx = createTestContext({
      limitsOverride: { MAX_OUTPUT_BYTES: 120 },
    });
    try {
      await tightCtx.resetDb();
      const token = await registerOnApp(tightCtx.app, 'outlimit@example.com', 'Output Limit User');
      const up = await request(tightCtx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Small Graph',
          rawInput: '4 3\n1 2\n2 3\n3 4',
          directed: false,
          weighted: false,
        });
      expect(up.status).toBe(201);

      const jobRes = await request(tightCtx.app)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .send({ graphId: up.body.data.graph.id, algorithmId: 'bfs', params: { source: 1 } });
      expect(jobRes.status).toBe(202);

      const done = await waitForTerminal(tightCtx.app, token, jobRes.body.data.job.id);
      expect(done.status).toBe('FAILED');
      expect(done.errorCode).toBe('OUTPUT_TOO_LARGE');
    } finally {
      await tightCtx.cleanup();
    }
  });
});

async function registerOnApp(app: TestContext['app'], email: string, name: string) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: 'Password123!', name });
  return res.body.data.accessToken as string;
}
