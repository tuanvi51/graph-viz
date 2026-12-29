import { Readable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateSampleGraph, SERVER_LIMITS } from '@prj/graph-core';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/core/config/env.js';
import { createLogger } from '../src/core/http/logger.js';
import { S3StorageProvider, type S3ClientLike } from '../src/core/storage/S3StorageProvider.js';
import { InProcessWorkerQueue } from '../src/modules/jobs/queue/InProcessWorkerQueue.js';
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
      'dn,HCM,900',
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
    expect(detail.body.data.graph.displayLabels).toEqual({ 1: 'dn', 2: 'hcm', 3: 'hn' });

    // Check /auth/me includes quota stats
    const meRes = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.quota.usedStorageBytes).toBeGreaterThan(0);

    const jobRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId: graph.id, algorithmId: 'dijkstra', params: { source: 'hN', target: 'HcM' } });
    expect(jobRes.status).toBe(202);
    const jobId = jobRes.body.data.job.id as string;

    const done = await waitForTerminal(ctx.app, token, jobId);
    expect(done.status).toBe('COMPLETED');

    // The job keeps the normalized labels in its own snapshot.
    const delRes = await request(ctx.app)
      .delete(`/api/v1/graphs/${graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);

    const dlJson = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=json`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlJson.status).toBe(200);
    expect(JSON.parse(dlJson.text).result.pathVerticesLabeled).toEqual(['hn', 'dn', 'hcm']);

    const dlTxt = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=txt`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlTxt.status).toBe(200);
    expect(dlTxt.text).toContain('PATH: hn -> dn -> hcm');

    const dlCsv = await request(ctx.app)
      .get(`/api/v1/jobs/${jobId}/download?format=csv`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlCsv.status).toBe(200);
    expect(dlCsv.text).toContain('edge,"hn","dn",750');
  });

  it('accepts multipart files through the exact byte limit and rejects the next byte', async () => {
    const token = await register('upload-limit@example.com', 'Upload Limit');
    const maxBytes = SERVER_LIMITS.MAX_UPLOAD_BYTES;
    const payload = Buffer.alloc(maxBytes + 1, ' ');
    payload.write('{"edges":[[1,2]]}');

    for (const size of [maxBytes - 1, maxBytes, maxBytes + 1]) {
      const res = await request(ctx.app)
        .post('/api/v1/graphs/upload')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', payload.subarray(0, size), 'byte-limit.json');
      if (size <= maxBytes) {
        expect(res.status, `${size} bytes`).toBe(201);
        expect(res.body.data.graph).toMatchObject({ vertexCount: 2, edgeCount: 1 });
      } else {
        expect(res.status, `${size} bytes`).toBe(413);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    }
    expect(await ctx.prisma.userGraph.count()).toBe(2);
  });

  it('uses saved negative, decimal and long vertex labels in jobs and pair queries', async () => {
    const token = await register('vertex-labels@example.com', 'Vertex Labels');
    const auth = `Bearer ${token}`;
    const labels = ['-7', '1.5', 'A'.repeat(129)];
    const normalizedLabels = ['-7', '1.5', 'a'.repeat(129)];
    const saved = await request(ctx.app).post('/api/v1/graphs').set('Authorization', auth).send({
      title: 'Vertex labels',
      rawInput: JSON.stringify({ edges: [[labels[0], labels[1]], [labels[1], labels[2]]] }),
      directed: true,
      weighted: false,
    });
    expect(saved.status).toBe(201);
    const graphId = saved.body.data.graph.id;
    expect(saved.body.data.graph.firstVertexLabel).toBe(labels[0]);

    const bfs = await request(ctx.app).post('/api/v1/jobs').set('Authorization', auth).send({
      graphId, algorithmId: 'bfs', params: { source: labels[0], target: labels[2] },
    });
    expect(bfs.status).toBe(202);
    const bfsJob = await waitForTerminal(ctx.app, token, bfs.body.data.job.id);
    expect(bfsJob.status).toBe('COMPLETED');
    expect(bfsJob.summaryJson).toMatchObject({
      hops: 2, summaryParams: { source: '-7', target: normalizedLabels[2], path: normalizedLabels.join(' → ') },
    });

    const floyd = await request(ctx.app).post('/api/v1/jobs').set('Authorization', auth).send({
      graphId, algorithmId: 'floyd_warshall',
    });
    expect(floyd.status).toBe(202);
    const floydJob = await waitForTerminal(ctx.app, token, floyd.body.data.job.id);
    expect(floydJob.status).toBe('COMPLETED');
    const pair = await request(ctx.app).get(`/api/v1/jobs/${floydJob.id}/pair`)
      .query({ u: labels[1], v: labels[2] }).set('Authorization', auth);
    expect(pair.status).toBe(200);
    expect(pair.body.data.pair).toMatchObject({ costLabel: '1', pathVerticesLabeled: normalizedLabels.slice(1) });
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
  it('reclaims quota and removes unreferenced blobs across 6 upload+delete cycles within 150B budget', async () => {
    const smallCtx = createTestContext({ defaultMaxStorageBytes: 150n });
    await smallCtx.resetDb();
    try {
      const token = await registerOnApp(smallCtx.app, 'reclaim@example.com', 'Reclaim User');
      for (let i = 1; i <= 6; i++) {
        const txt = `4 4\n1 2 ${i}00\n2 3 ${i}01\n3 4 ${i}02\n4 1 ${i}03\n`;
        const upRes = await request(smallCtx.app)
          .post('/api/v1/graphs/upload')
          .set('Authorization', `Bearer ${token}`)
          .field('title', `Cycle ${i}`)
          .field('directed', 'true')
          .field('weighted', 'true')
          .attach('file', Buffer.from(txt, 'utf8'), `cycle-${i}.txt`);

        expect(upRes.status).toBe(201);

        const delRes = await request(smallCtx.app)
          .delete(`/api/v1/graphs/${upRes.body.data.graph.id}`)
          .set('Authorization', `Bearer ${token}`);
        expect(delRes.status).toBe(200);
      }

      expect(await smallCtx.prisma.graphBlob.count()).toBe(0);
      const files = await smallCtx.storage.listFiles();
      const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
      expect(files).toHaveLength(0);
      expect(totalBytes).toBeLessThanOrEqual(150);
    } finally {
      await smallCtx.cleanup();
    }
  });

  it('discriminates S3 404 vs 403/ECONNREFUSED in exists() and returns clean 500 JSON on download failure', async () => {
    const store = new Map<string, Buffer>();
    let failHeadError: Error | null = null;

    const mockS3: S3ClientLike = {
      async send(cmd: unknown) {
        const name = (cmd as { constructor: { name: string } }).constructor.name;
        const input = (cmd as { input: Record<string, unknown> }).input;
        const key = String(input.Key ?? '');
        if (name === 'PutObjectCommand') {
          store.set(key, input.Body as Buffer);
          return {};
        }
        if (name === 'GetObjectCommand') {
          const buf = store.get(key);
          if (!buf) {
            throw Object.assign(new Error('NoSuchKey'), {
              name: 'NoSuchKey',
              $metadata: { httpStatusCode: 404 },
            });
          }
          return {
            Body: Object.assign(Readable.from([buf]), {
              transformToString: async () => buf.toString('utf8'),
            }),
          };
        }
        if (name === 'HeadObjectCommand') {
          if (failHeadError) throw failHeadError;
          if (!store.has(key)) {
            throw Object.assign(new Error('NotFound'), {
              name: 'NotFound',
              $metadata: { httpStatusCode: 404 },
            });
          }
          return {};
        }
        if (name === 'DeleteObjectCommand') {
          store.delete(key);
          return {};
        }
        return {};
      },
    };

    const s3Storage = new S3StorageProvider({
      bucket: 'test-bucket',
      client: mockS3,
    });

    // 1) Unit checks on exists(): 404/NoSuchKey -> false, 403/ECONNREFUSED -> reject
    expect(await s3Storage.exists('missing/file.json')).toBe(false);

    failHeadError = Object.assign(new Error('Access Denied'), {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    });
    await expect(s3Storage.exists('any/file.json')).rejects.toThrow('Access Denied');

    failHeadError = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9000'), {
      code: 'ECONNREFUSED',
    });
    await expect(s3Storage.exists('any/file.json')).rejects.toThrow('ECONNREFUSED');
    failHeadError = null;

    // 2) End-to-end download probe with Express app backed by S3StorageProvider
    const logger = createLogger('silent');
    const env = loadEnv({
      NODE_ENV: 'test',
      PORT: '4002',
      CORS_ORIGIN: 'http://localhost:5173',
      LOG_LEVEL: 'silent',
      TRUST_PROXY: 'false',
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters',
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL_DAYS: '7',
      COOKIE_SECURE: 'false',
      STORAGE_DIR: ctx.storageDir,
      RATE_LIMIT_ENABLED: 'false',
    });
    const s3Queue = new InProcessWorkerQueue({
      prisma: ctx.prisma,
      storage: s3Storage,
      logger,
      maxWorkers: 2,
      maxQueueDepth: 50,
      workerHeapMb: env.WORKER_MAX_HEAP_MB,
      artifactTtlDays: env.ARTIFACT_TTL_DAYS,
    });
    const s3App = createApp({
      env,
      prisma: ctx.prisma,
      storage: s3Storage,
      logger,
      queue: s3Queue,
    });

    try {
      const token = await registerOnApp(s3App, 's3dl@example.com', 'S3 Download');
      const up = await request(s3App)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'S3 Graph', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false });
      expect(up.status).toBe(201);

      const jobRes = await request(s3App)
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${token}`)
        .send({ graphId: up.body.data.graph.id, algorithmId: 'bfs', params: { source: 1, target: 3 } });
      expect(jobRes.status).toBe(202);
      const done = await waitForTerminal(s3App, token, jobRes.body.data.job.id);
      expect(done.status).toBe('COMPLETED');

      failHeadError = Object.assign(new Error('Access Denied'), {
        name: 'AccessDenied',
        $metadata: { httpStatusCode: 403 },
      });
      const dl403 = await request(s3App)
        .get(`/api/v1/jobs/${done.id}/download?format=json`)
        .set('Authorization', `Bearer ${token}`);
      expect(dl403.status).toBe(500);
      expect(dl403.body.success).toBe(false);
      expect(dl403.body.error.code).toBe('INTERNAL_ERROR');

      failHeadError = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9000'), {
        code: 'ECONNREFUSED',
      });
      const dlConnRefused = await request(s3App)
        .get(`/api/v1/jobs/${done.id}/download?format=txt`)
        .set('Authorization', `Bearer ${token}`);
      expect(dlConnRefused.status).toBe(500);
      expect(dlConnRefused.body.success).toBe(false);
      expect(dlConnRefused.body.error.code).toBe('INTERNAL_ERROR');
    } finally {
      await s3Queue.shutdown(2000);
    }
  });

  it('accepts string vertex labels and 0-indexed labels in POST /api/v1/jobs and GET /api/v1/jobs/:id/pair', async () => {
    const token = await register('labeledjob@example.com', 'Labeled Job');
    const saveRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Vietnam Cities',
        rawInput: 'HaNoi HaiPhong 100\nHaiPhong QuangNinh 50',
        directed: true,
        weighted: true,
      });
    expect(saveRes.status).toBe(201);
    const graphId = saveRes.body.data.graph.id as string;

    const dijkstraJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId,
        algorithmId: 'dijkstra',
        params: { source: 'HaNoi', target: 'QuangNinh' },
      });
    expect(dijkstraJob.status).toBe(202);
    const doneDijkstra = await waitForTerminal(ctx.app, token, dijkstraJob.body.data.job.id);
    expect(doneDijkstra.status).toBe('COMPLETED');
    expect(doneDijkstra.summaryJson.summaryParams.path).toBe('hanoi → haiphong → quangninh');

    const floydJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId,
        algorithmId: 'floyd_warshall',
        params: {},
      });
    expect(floydJob.status).toBe(202);
    const doneFloyd = await waitForTerminal(ctx.app, token, floydJob.body.data.job.id);
    expect(doneFloyd.status).toBe('COMPLETED');

    const pairRes = await request(ctx.app)
      .get(`/api/v1/jobs/${doneFloyd.id}/pair?u=HaNoi&v=QuangNinh`)
      .set('Authorization', `Bearer ${token}`);
    expect(pairRes.status).toBe(200);
    expect(pairRes.body.data.pair.ok).toBe(true);
    expect(pairRes.body.data.pair.costLabel).toBe('150');
    expect(pairRes.body.data.pair.pathVerticesLabeled).toEqual(['hanoi', 'haiphong', 'quangninh']);

    // Also test 0-indexed labels ('0' must resolve via labelMap before 1..n check)
    const zeroGraph = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Zero Indexed',
        rawInput: '0 1 10\n1 2 20',
        directed: true,
        weighted: true,
      });
    expect(zeroGraph.status).toBe(201);
    const zeroJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId: zeroGraph.body.data.graph.id,
        algorithmId: 'dijkstra',
        params: { source: '0', target: '2' },
      });
    expect(zeroJob.status).toBe(202);
    const doneZero = await waitForTerminal(ctx.app, token, zeroJob.body.data.job.id);
    expect(doneZero.status).toBe('COMPLETED');
    expect(doneZero.summaryJson.totalWeightLabel).toBe('30');
    expect(doneZero.summaryJson.summaryParams.path).toBe('0 → 1 → 2');
  });
});

async function registerOnApp(app: TestContext['app'], email: string, name: string) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: 'Password123!', name });
  return res.body.data.accessToken as string;
}
