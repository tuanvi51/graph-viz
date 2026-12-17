import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resolveStorageDir } from '../src/core/config/env.js';
import { S3StorageProvider, type S3ClientLike } from '../src/core/storage/S3StorageProvider.js';
import { BullMqJobQueue } from '../src/modules/jobs/queue/BullMqJobQueue.js';
import { createLogger } from '../src/core/http/logger.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

const execFileAsync = promisify(execFile);

async function waitForTerminal(
  app: TestContext['app'],
  token: string,
  jobId: string,
  timeoutMs = 6000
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

describe('V3: Single-Source Cache, All-Pairs Cache, S3/BullMQ Adapters & Starter Base Export', () => {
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

  it('reuses full Single-Source Cache (target=null) for any target while refusing early-exit runs', async () => {
    const token = await register('sscache@example.com', 'SS Cache');
    const up = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'SS Graph',
        rawInput: '5 6\n1 2 2\n1 3 5\n2 3 1\n2 4 4\n3 4 1\n4 5 2',
        directed: true,
        weighted: true,
      });
    const graphId = up.body.data.graph.id;

    // 1) Early-exit run (1 -> 3) MUST NOT satisfy (1 -> 5)
    const earlyRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    expect(earlyRes.status).toBe(202);
    await waitForTerminal(ctx.app, token, earlyRes.body.data.job.id);

    const missRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1, target: 5 } });
    expect(missRes.status).toBe(202);
    expect(missRes.body.data.job.cacheHit).toBe(false);
    await waitForTerminal(ctx.app, token, missRes.body.data.job.id);

    // 2) Full-source run from source 2 (target omitted) -> cache miss
    const fullRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 2 } });
    expect(fullRes.status).toBe(202);
    const fullDone = await waitForTerminal(ctx.app, token, fullRes.body.data.job.id);
    expect(fullDone.status).toBe('COMPLETED');

    // 3) Querying 2 -> 5 or 2 -> 4 now hits Single-Source Cache immediately (200 OK)
    const derivedRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 2, target: 5 } });
    expect(derivedRes.status).toBe(200);
    expect(derivedRes.body.data.job.cacheHit).toBe(true);
    expect(derivedRes.body.data.job.summaryJson.totalWeightUnits).toBe(4000);

    const dl = await request(ctx.app)
      .get(`/api/v1/jobs/${derivedRes.body.data.job.id}/download?format=json`)
      .set('Authorization', `Bearer ${token}`);
    expect(dl.status).toBe(200);
    expect(JSON.parse(dl.text).result.pathVertices).toEqual([2, 3, 4, 5]);
  });

  it('answers /pair queries and weighted shortest-path requests from Floyd-Warshall All-Pairs Cache', async () => {
    const token = await register('fwcache@example.com', 'FW Cache');
    const csv = ['from,to,weight', 'A,B,3', 'B,C,4', 'A,C,10'].join('\n');
    const up = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('directed', 'true')
      .field('weighted', 'true')
      .attach('file', Buffer.from(csv, 'utf8'), 'abc.csv');
    const graphId = up.body.data.graph.id;

    const fwRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'floyd_warshall', params: {} });
    expect(fwRes.status).toBe(202);
    const fwDone = await waitForTerminal(ctx.app, token, fwRes.body.data.job.id);
    expect(fwDone.status).toBe('COMPLETED');

    // Query pair A(1) -> C(3) directly via /pair endpoint
    const pairRes = await request(ctx.app)
      .get(`/api/v1/jobs/${fwDone.id}/pair?u=1&v=3`)
      .set('Authorization', `Bearer ${token}`);
    expect(pairRes.status).toBe(200);
    expect(pairRes.body.data.pair).toMatchObject({
      ok: true,
      uLabel: 'A',
      vLabel: 'C',
      pathVerticesLabeled: ['A', 'B', 'C'],
      costLabel: '7',
    });

    // Submitting dijkstra (1 -> 3) hits All-Pairs Cache immediately (200 OK)
    const dijHit = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1, target: 3 } });
    expect(dijHit.status).toBe(200);
    expect(dijHit.body.data.job.cacheHit).toBe(true);
    expect(dijHit.body.data.job.summaryJson.totalWeightLabel).toBe('7');
    expect(dijHit.body.data.job.summaryJson.totalWeightUnits).toBe(7000);
  });

  it('preserves Dijkstra tie-breaking when a Floyd result exists', async () => {
    const token = await register('tie-path@example.com', 'Tie fixture');
    const auth = `Bearer ${token}`;
    const saved = await request(ctx.app).post('/api/v1/graphs').set('Authorization', auth)
      .send({ title: 'Equal costs', directed: true, weighted: true, rawInput: '5 5\n1 2 2\n2 3 0\n3 4 1\n1 5 1\n5 4 2' });
    const graphId = saved.body.data.graph.id;
    const submit = (algorithmId: string, params: object) => request(ctx.app).post('/api/v1/jobs')
      .set('Authorization', auth).send({ graphId, algorithmId, params });
    const floyd = await submit('floyd_warshall', {});
    expect((await waitForTerminal(ctx.app, token, floyd.body.data.job.id)).status).toBe('COMPLETED');
    const dijkstra = await submit('dijkstra', { source: 1, target: 4 });
    expect(dijkstra.status).toBe(202);
    const job = await waitForTerminal(ctx.app, token, dijkstra.body.data.job.id);
    const artifact = await request(ctx.app).get(`/api/v1/jobs/${job.id}/download?format=json`).set('Authorization', auth);
    expect(JSON.parse(artifact.text).result.pathVertices).toEqual([1, 5, 4]);
    expect(job.summaryJson.totalWeightUnits).toBe(3000);
  });

  it('skips Floyd->Bellman derivation on negative-cycle graphs so Bellman-Ford preserves cycle witness metadata', async () => {
    const token = await register('neg-fw-bf@example.com', 'Neg FW BF');
    const auth = `Bearer ${token}`;
    const saved = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', auth)
      .send({
        title: 'Directed Neg Cycle',
        directed: true,
        weighted: true,
        rawInput: '3 3\n1 2 1\n2 3 -3\n3 2 1',
      });
    expect(saved.status).toBe(201);
    const graphId = saved.body.data.graph.id as string;

    const fwRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', auth)
      .send({ graphId, algorithmId: 'floyd_warshall', params: {} });
    expect(fwRes.status).toBe(202);
    const fwDone = await waitForTerminal(ctx.app, token, fwRes.body.data.job.id);
    expect(fwDone.status).toBe('COMPLETED');
    expect(fwDone.summaryJson.hasNegativeCycle).toBe(true);

    const bfRes = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', auth)
      .send({ graphId, algorithmId: 'bellman_ford', params: { source: 1, target: 3 } });
    const bfDone =
      bfRes.status === 200
        ? bfRes.body.data.job
        : await waitForTerminal(ctx.app, token, bfRes.body.data.job.id);
    expect(bfDone.status).toBe('COMPLETED');
    expect(bfDone.summaryJson.hasNegativeCycle).toBe(true);

    const dl = await request(ctx.app)
      .get(`/api/v1/jobs/${bfDone.id}/download?format=json`)
      .set('Authorization', auth);
    expect(dl.status).toBe(200);
    const parsed = JSON.parse(dl.text) as { result: Record<string, unknown> };
    expect(parsed.result.cycleVertices).toEqual([2, 3, 2]);
    expect(parsed.result.affectedVertices).toEqual([2, 3]);
  });

  it('validates S3StorageProvider and BullMqJobQueue adapters cleanly with injected mocks', async () => {
    // 1) S3StorageProvider
    const store = new Map<string, Buffer>();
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
            const err = new Error('NoSuchKey');
            err.name = 'NoSuchKey';
            throw err;
          }
          return { Body: { transformToString: async () => buf.toString('utf8') } };
        }
        if (name === 'HeadObjectCommand') {
          if (!store.has(key)) throw new Error('NotFound');
          return {};
        }
        if (name === 'DeleteObjectCommand') {
          store.delete(key);
          return {};
        }
        if (name === 'ListObjectsV2Command') {
          const prefix = String(input.Prefix ?? '');
          return {
            Contents: Array.from(store.entries())
              .filter(([k]) => k.startsWith(prefix))
              .map(([k, buf]) => ({ Key: k, LastModified: new Date(), Size: buf.byteLength })),
          };
        }
        return {};
      },
    };

    const s3Storage = new S3StorageProvider({
      bucket: 'test-bucket',
      keyPrefix: 'env-test',
      client: mockS3,
    });
    await s3Storage.putText('jobs/j1.json', '{"ok":true}');
    expect(await s3Storage.exists('jobs/j1.json')).toBe(true);
    expect(await s3Storage.getText('jobs/j1.json')).toBe('{"ok":true}');
    const listed = await s3Storage.listFiles('jobs');
    expect(listed).toHaveLength(1);
    expect(listed[0].storageKey).toBe('jobs/j1.json');
    await s3Storage.delete('jobs/j1.json');
    expect(await s3Storage.exists('jobs/j1.json')).toBe(false);

    // 2) BullMqJobQueue
    const added: string[] = [];
    const removed: string[] = [];
    const published: Array<{ ch: string; msg: string }> = [];
    const queue = new BullMqJobQueue({
      prisma: ctx.prisma,
      logger: createLogger('silent'),
      redisUrl: 'redis://localhost:6379',
      maxWorkers: 2,
      maxQueueDepth: 50,
      queueClient: {
        async add(_name, data) {
          added.push(data.jobId);
          return {};
        },
        async getJob(id) {
          return {
            async remove() {
              removed.push(id);
            },
          };
        },
        async getJobCounts() {
          return { waiting: 1, active: 0, delayed: 0 };
        },
        async close() {},
      },
      eventsClient: {
        on() {},
        async close() {},
      },
      pubClient: {
        async publish(ch, msg) {
          published.push({ ch, msg });
          return 1;
        },
        async quit() {},
      },
    });

    const user = await ctx.prisma.user.create({
      data: { email: 'bull@example.com', passwordHash: 'x', name: 'Bull' },
    });
    const blob = await ctx.prisma.graphBlob.create({
      data: {
        graphHash: 'h1',
        directed: false,
        weighted: false,
        vertexCount: 2,
        edgeCount: 1,
        sizeBytes: 10n,
        storageKey: 'blobs/h1.txt',
      },
    });
    const pendingJob = await ctx.prisma.computationJob.create({
      data: {
        userId: user.id,
        graphBlobId: blob.id,
        requestedAlgorithmId: 'bfs',
        resolvedAlgorithmId: 'bfs',
        params: {},
        status: 'PENDING',
      },
    });
    const runningJob = await ctx.prisma.computationJob.create({
      data: {
        userId: user.id,
        graphBlobId: blob.id,
        requestedAlgorithmId: 'bfs',
        resolvedAlgorithmId: 'bfs',
        params: {},
        status: 'RUNNING',
      },
    });

    await queue.reconcileOnStartup();
    await new Promise((r) => setTimeout(r, 30));
    expect(added).toContain(pendingJob.id);

    expect(await queue.cancel(pendingJob.id)).toBe('CANCELLED');
    expect(removed).toContain(pendingJob.id);

    expect(await queue.cancel(runningJob.id)).toBe('CANCELLED');
    expect(published).toContainEqual({ ch: 'prj1:job:cancel', msg: runningJob.id });

    // Live refresh on isQueueFull prevents stale QUEUE_FULL after drain
    let mockWaiting = 50;
    const drainQueue = new BullMqJobQueue({
      prisma: ctx.prisma,
      logger: createLogger('silent'),
      redisUrl: 'redis://localhost:6379',
      maxWorkers: 2,
      maxQueueDepth: 2,
      queueClient: {
        async add() { return {}; },
        async getJob() { return null; },
        async getJobCounts() { return { waiting: mockWaiting, active: 0, delayed: 0 }; },
        async close() {},
      },
      eventsClient: { on() {}, async close() {} },
      pubClient: { async publish() { return 1; }, async quit() {} },
    });
    expect(await drainQueue.isQueueFull()).toBe(true);
    mockWaiting = 0;
    expect(await drainQueue.isQueueFull()).toBe(false);
    await drainQueue.shutdown();

    await queue.shutdown();
  });

  it('regenerates expired exact cache from valid full-source cache with downloadable artifact', async () => {
    const token = await register('regen-cache@example.com', 'Regen User');
    const up = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Regen Graph',
        directed: false,
        weighted: true,
        rawInput: '4 4\n1 2 2\n2 4 3\n1 3 10\n3 4 1',
      });
    const graphId = up.body.data.graph.id as string;

    // 1) Seed exact pair cache and expire it
    const jPair = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1, target: 4 } });
    await waitForTerminal(ctx.app, token, jPair.body.data.job.id);

    await ctx.prisma.computationCache.updateMany({
      data: { expiresAt: new Date(Date.now() - 10_000), outputStorageKey: null },
    });

    // 2) Seed valid full-source cache (target = null)
    const jFull = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1 } });
    const fullDone = await waitForTerminal(ctx.app, token, jFull.body.data.job.id);
    expect(fullDone.status).toBe('COMPLETED');

    // 3) Re-request exact pair -> regenerates expired cache row cleanly with artifactAvailable: true
    const regen = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'dijkstra', params: { source: 1, target: 4 } });
    expect(regen.status).toBe(200);
    expect(regen.body.data.job.cacheHit).toBe(true);
    expect(regen.body.data.job.artifactAvailable).toBe(true);

    const dl = await request(ctx.app)
      .get(`/api/v1/jobs/${regen.body.data.job.id}/download?format=json`)
      .set('Authorization', `Bearer ${token}`);
    expect(dl.status).toBe(200);
  });

  it('exports a clean Starter Base and refuses to overwrite non-empty target directories', async () => {
    const tmpOut = mkdtempSync(path.join(os.tmpdir(), 'prj1-starter-export-'));
    try {
      const scriptPath = path.resolve(process.cwd(), '../../scripts/export-starter-base.mjs');
      await execFileAsync(process.execPath, [scriptPath, tmpOut]);

      expect(existsSync(path.join(tmpOut, 'package.json'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'apps/api/package.json'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'apps/api/src/app.ts'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'apps/api/src/server.ts'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'apps/api/src/core/auth/auth.service.ts'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'packages/shared/src/auth.ts'))).toBe(true);
      expect(existsSync(path.join(tmpOut, 'apps/api/src/modules/graphs'))).toBe(false);
      expect(existsSync(path.join(tmpOut, 'apps/api/src/modules/jobs'))).toBe(false);
      expect(existsSync(path.join(tmpOut, 'packages/graph-core'))).toBe(false);

      const authRepoExport = readFileSync(
        path.join(tmpOut, 'apps/api/src/core/auth/auth.repository.ts'),
        'utf8'
      );
      expect(authRepoExport).not.toContain('computationJob');
      expect(authRepoExport).not.toContain('userGraph');
      expect(authRepoExport).not.toContain('graphBlob');

      const appExport = readFileSync(path.join(tmpOut, 'apps/api/src/app.ts'), 'utf8');
      expect(appExport).toContain('@starter/shared');
      expect(appExport).not.toContain('@prj/graph-core');

      const exportedSchema = readFileSync(
        path.join(tmpOut, 'apps/api/prisma/schema.prisma'),
        'utf8'
      );
      expect(exportedSchema).toContain('model User');
      expect(exportedSchema).toContain('model RefreshToken');
      expect(exportedSchema).not.toContain('GraphBlob');
      expect(exportedSchema).not.toContain('ComputationJob');

      // Refuses non-empty target directory and preserves existing data
      const sentinel = path.join(tmpOut, 'keep-me.txt');
      writeFileSync(sentinel, 'do-not-delete', 'utf8');
      await expect(execFileAsync(process.execPath, [scriptPath, tmpOut])).rejects.toThrow();
      expect(readFileSync(sentinel, 'utf8')).toBe('do-not-delete');

      // Storage path consistency check
      expect(resolveStorageDir('./storage')).toBe(resolveStorageDir('./apps/api/storage'));
    } finally {
      rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
