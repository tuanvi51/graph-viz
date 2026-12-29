import { readdirSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import type { Request, Response } from 'express';
import { parseFlexibleGraphInput } from '@prj/graph-core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../src/core/errors/errorHandler.js';
import { createLogger } from '../src/core/http/logger.js';
import { runOrphanFileGc } from '../src/modules/cleanup/gcTasks.js';
import { GraphsRepository } from '../src/modules/graphs/graphs.repository.js';
import { GraphsService } from '../src/modules/graphs/graphs.service.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

describe('Health & Graphs API', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = createTestContext({ rateLimitEnabled: false });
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

  it('returns healthy status with database up', async () => {
    const res = await request(ctx.app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.database).toBe('up');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('validates graph input, deduplicates equivalent GraphBlobs across users, and isolates ownership', async () => {
    const tokenA = await registerUser('usera@example.com', 'User A');
    const tokenB = await registerUser('userb@example.com', 'User B');

    // Invalid graph returns 400 GRAPH_PARSE_ERROR with physical line
    const invalidRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Bad Graph',
        rawInput: '3 1\n1 5 2',
        directed: false,
        weighted: true,
      });
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.error.code).toBe('GRAPH_PARSE_ERROR');
    expect(invalidRes.body.error.details[0].line).toBe(2);

    // User A uploads graph
    const saveA = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'User A Graph',
        rawInput: '3 3\n1 2 2.5\n2 3 1\n1 3 4',
        directed: false,
        weighted: true,
      });
    expect(saveA.status).toBe(201);
    const graphA = saveA.body.data.graph;

    // User B uploads equivalent graph with flipped undirected edges, comments, and trailing decimals
    const saveB = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        title: 'User B Equivalent',
        rawInput: '# reordered\n3 3\n3 1 4.000\n3 2 1\n2 1 2.50',
        directed: false,
        weighted: true,
      });
    expect(saveB.status).toBe(201);
    const graphB = saveB.body.data.graph;

    expect(graphB.id).not.toBe(graphA.id);
    expect(graphB.graphBlobId).toBe(graphA.graphBlobId);
    expect(graphB.graphHash).toBe(graphA.graphHash);
    expect(await ctx.prisma.graphBlob.count()).toBe(1);

    // Ownership checks: B cannot read or delete A's graph (403)
    const forbiddenGet = await request(ctx.app)
      .get(`/api/v1/graphs/${graphA.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(forbiddenGet.status).toBe(403);

    const forbiddenDel = await request(ctx.app)
      .delete(`/api/v1/graphs/${graphA.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(forbiddenDel.status).toBe(403);

    // Missing UUID returns 404
    const missingGet = await request(ctx.app)
      .get('/api/v1/graphs/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(missingGet.status).toBe(404);

    // User A reads own graph content
    const detailA = await request(ctx.app)
      .get(`/api/v1/graphs/${graphA.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(detailA.status).toBe(200);
    expect(detailA.body.data.graph.rawInput).toContain('3 3');
  });

  it('supports cursor pagination and cleans up unreferenced GraphBlobs on soft-delete', async () => {
    const token = await registerUser('pager@example.com', 'Pager');
    const token2 = await registerUser('pager2@example.com', 'Pager 2');

    const g1 = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'G1', rawInput: '2 1\n1 2', directed: false, weighted: false });
    const g2 = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'G2', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false });
    const g2Shared = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token2}`)
      .send({ title: 'G2 Shared', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false });

    const page1 = await request(ctx.app)
      .get('/api/v1/graphs?limit=1')
      .set('Authorization', `Bearer ${token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.graphs).toHaveLength(1);
    expect(page1.body.data.graphs[0].id).toBe(g2.body.data.graph.id);
    expect(page1.body.meta.nextCursor).toBeTruthy();

    const page2 = await request(ctx.app)
      .get(`/api/v1/graphs?limit=1&cursor=${page1.body.meta.nextCursor}`)
      .set('Authorization', `Bearer ${token}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.graphs).toHaveLength(1);
    expect(page2.body.data.graphs[0].id).toBe(g1.body.data.graph.id);
    expect(page2.body.meta.nextCursor).toBeNull();

    // Soft-delete unreferenced G1 -> removes its GraphBlob
    const delRes = await request(ctx.app)
      .delete(`/api/v1/graphs/${g1.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);

    const afterDelGet = await request(ctx.app)
      .get(`/api/v1/graphs/${g1.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(afterDelGet.status).toBe(404);

    // G1's unreferenced GraphBlob is removed, G2's GraphBlob remains intact
    expect(await ctx.prisma.graphBlob.count()).toBe(1);

    // Soft-delete G2 for user 1 while user 2 still references the same GraphBlob -> keeps GraphBlob
    const delG2 = await request(ctx.app)
      .delete(`/api/v1/graphs/${g2.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delG2.status).toBe(200);
    expect(await ctx.prisma.graphBlob.count()).toBe(1);

    // Soft-delete G2 for user 2 -> now unreferenced GraphBlob is removed
    const delG2Shared = await request(ctx.app)
      .delete(`/api/v1/graphs/${g2Shared.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token2}`);
    expect(delG2Shared.status).toBe(200);
    expect(await ctx.prisma.graphBlob.count()).toBe(0);
  });

  it('returns 400 VALIDATION_ERROR when multipart upload is missing boundary', async () => {
    const token = await registerUser('noboundary@example.com', 'No Boundary');
    const res = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'multipart/form-data')
      .send('raw-body-without-boundary');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 413 VALIDATION_ERROR when JSON body exceeds 6 MiB', async () => {
    const token = await registerUser('bigjson@example.com', 'Big Json');
    const oversizedRaw = '1 '.repeat(3 * 1024 * 1024 + 1024);
    const res = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({
          title: 'Oversized JSON',
          rawInput: oversizedRaw,
          directed: false,
          weighted: false,
        })
      );

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('cleans up temp file when raw HTTP client aborts mid-multipart upload', async () => {
    const token = await registerUser('abort@example.com', 'Abort User');
    const listTempUploads = () =>
      readdirSync(os.tmpdir()).filter((f) => f.startsWith('prj1-upload-') && f.endsWith('.tmp'));

    const beforeTmp = new Set(listTempUploads());

    const server = ctx.app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      await new Promise<void>((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/v1/graphs/upload',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'multipart/form-data; boundary=----abortboundary',
          },
        });
        req.on('error', () => {});

        const partHeader =
          '------abortboundary\r\n' +
          'Content-Disposition: form-data; name="directed"\r\n\r\nfalse\r\n' +
          '------abortboundary\r\n' +
          'Content-Disposition: form-data; name="weighted"\r\n\r\nfalse\r\n' +
          '------abortboundary\r\n' +
          'Content-Disposition: form-data; name="file"; filename="abort.txt"\r\n' +
          'Content-Type: text/plain\r\n\r\n' +
          '3 2\n';

        req.write(partHeader + '1 2\n'.repeat(500));

        const deadline = Date.now() + 2000;
        const waitForTempFile = () => {
          const created = listTempUploads().filter((f) => !beforeTmp.has(f));
          if (created.length > 0 || Date.now() >= deadline) {
            if (created.length === 0) {
              req.destroy();
              reject(new Error('Expected temporary upload file to be created before abort'));
              return;
            }
            req.destroy();
            setTimeout(resolve, 150);
            return;
          }
          setTimeout(waitForTempFile, 15);
        };
        waitForTempFile();
      });

      const leaked = listTempUploads().filter((f) => !beforeTmp.has(f));
      expect(leaked).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('errorHandler handles errors without throwing ERR_HTTP_HEADERS_SENT when headersSent is true', () => {
    const logger = createLogger('silent');
    const errorHandler = createErrorHandler(logger, false);
    const status = vi.fn();
    const json = vi.fn();
    const end = vi.fn();
    const req = {
      requestId: 'req-headers-sent',
      originalUrl: '/api/v1/jobs/1/download',
      method: 'GET',
    } as unknown as Request;
    const res = {
      headersSent: true,
      destroyed: false,
      status,
      json,
      end,
    } as unknown as Response;

    expect(() => errorHandler(new Error('stream aborted'), req, res, vi.fn())).not.toThrow();
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('handles concurrent delete and re-upload of identical graphHash without P2003 or missing blob file', async () => {
    const tokenA = await registerUser('racea@example.com', 'Race A');
    const tokenB = await registerUser('raceb@example.com', 'Race B');
    const payload = {
      title: 'Shared Race Graph',
      rawInput: '4 3\n1 2\n2 3\n3 4',
      directed: false,
      weighted: false,
    };

    // 1) Deterministic vanished-existingBlob race between findBlobByHash and transaction
    const seedRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(payload);
    expect(seedRes.status).toBe(201);
    const seedGraphId = seedRes.body.data.graph.id as string;

    const userB = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'raceb@example.com' } });
    const repo = new GraphsRepository(ctx.prisma);
    const service = new GraphsService(repo, ctx.storage);
    const origFindBlob = repo.findBlobByHash.bind(repo);
    vi.spyOn(repo, 'findBlobByHash').mockImplementationOnce(async (hash) => {
      const staleBlob = await origFindBlob(hash);
      // Simulate concurrent deleteGraph purging the blob & deleting its file before the upload tx runs
      await service.deleteGraph(seedRes.body.data.graph.userId ?? (await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'racea@example.com' } })).id, seedGraphId);
      return staleBlob;
    });

    const recovered = await service.saveGraph(userB.id, payload);
    const recoveredBlob = await ctx.prisma.graphBlob.findUniqueOrThrow({
      where: { id: recovered.graphBlobId },
    });
    expect(await ctx.storage.exists(recoveredBlob.storageKey)).toBe(true);
    expect(await ctx.storage.getText(recoveredBlob.storageKey)).toContain('4 3');

    // Clean up recovered graph for concurrent HTTP loop
    await service.deleteGraph(userB.id, recovered.id);

    // 2) Concurrent HTTP upload + deleteGraph across multiple iterations
    for (let i = 0; i < 8; i++) {
      const iterPayload = {
        title: `Concurrent ${i}`,
        rawInput: `3 2\n1 2 ${i + 1}\n2 3 ${i + 2}`,
        directed: true,
        weighted: true,
      };
      const upA = await request(ctx.app)
        .post('/api/v1/graphs')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(iterPayload);
      expect(upA.status).toBe(201);

      const [delA, upB] = await Promise.all([
        request(ctx.app)
          .delete(`/api/v1/graphs/${upA.body.data.graph.id}`)
          .set('Authorization', `Bearer ${tokenA}`),
        request(ctx.app)
          .post('/api/v1/graphs')
          .set('Authorization', `Bearer ${tokenB}`)
          .send(iterPayload),
      ]);

      expect(delA.status).toBe(200);
      expect(upB.status).toBe(201);

      const blobB = await ctx.prisma.graphBlob.findUniqueOrThrow({
        where: { id: upB.body.data.graph.graphBlobId },
      });
      expect(await ctx.storage.exists(blobB.storageKey)).toBe(true);

      const detailB = await request(ctx.app)
        .get(`/api/v1/graphs/${upB.body.data.graph.id}`)
        .set('Authorization', `Bearer ${tokenB}`);
      expect(detailB.status).toBe(200);
      expect(detailB.body.data.graph.rawInput).toContain('3 2');
    }
  });

  it('keeps a saved graph visible when its input is missing and repairs it on equivalent re-upload', async () => {
    const ownerToken = await registerUser('missing-owner@example.com', 'Owner');
    const uploaderToken = await registerUser('missing-uploader@example.com', 'Uploader');
    const original = await request(ctx.app).post('/api/v1/graphs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'Original', rawInput: 'A B\nB C' });
    expect(original.status).toBe(201);
    const graph = original.body.data.graph;
    const url = `/api/v1/graphs/${graph.id}`;
    const blob = await ctx.prisma.graphBlob.findUniqueOrThrow({ where: { id: graph.graphBlobId } });
    await ctx.storage.delete(blob.storageKey);

    const list = await request(ctx.app).get('/api/v1/graphs').set('Authorization', `Bearer ${ownerToken}`);
    expect(list.body.data.graphs).toMatchObject([{ id: graph.id, inputAvailable: false }]);
    expect((await request(ctx.app).get(url).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(404);
    expect((await request(ctx.app).get(url).set('Authorization', `Bearer ${uploaderToken}`)).status).toBe(403);
    const rejected = await request(ctx.app).post('/api/v1/jobs')
      .set('Authorization', `Bearer ${ownerToken}`).send({ graphId: graph.id, algorithmId: 'bfs' });
    expect(rejected.status).toBe(404);
    expect(await ctx.prisma.computationJob.count()).toBe(0);

    const repair = await request(ctx.app).post('/api/v1/graphs')
      .set('Authorization', `Bearer ${uploaderToken}`)
      .send({ title: 'Equivalent', rawInput: '3 2\n1 2\n2 3' });
    expect(repair.status).toBe(201);
    expect(repair.body.data.graph).toMatchObject({ graphBlobId: blob.id, inputAvailable: true });
    const restored = await request(ctx.app).get(url).set('Authorization', `Bearer ${ownerToken}`);
    expect(restored.body.data.graph).toMatchObject({
      id: graph.id, title: 'Original', inputAvailable: true, displayLabels: { 1: 'a', 2: 'b', 3: 'c' },
    });
    expect((await request(ctx.app).get(url).set('Authorization', `Bearer ${uploaderToken}`)).status).toBe(403);
  });

  it.each(['+3', '03'])('preserves edges when a saved label %s resembles a header', async (label) => {
    const token = await registerUser('signed-label@example.com', 'Signed Label');
    const saved = await request(ctx.app).post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Header-like labels',
        rawInput: JSON.stringify({ edges: [[label, '1'], ['1', '2']] }),
        directed: true,
        weighted: false,
      });
    expect(saved.status).toBe(201);
    const detail = await request(ctx.app).get(`/api/v1/graphs/${saved.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.status).toBe(200);
    const { rawInput, directed, weighted, graphHash } = detail.body.data.graph;
    const reopened = parseFlexibleGraphInput(rawInput, { directed, weighted });
    expect(reopened.graphHash).toBe(graphHash);
    expect(reopened.labelMap).toContain(label);
  });

  it('keeps committed labels when deleting a redundant upload fails', async () => {
    await registerUser('cleanup-labels@example.com', 'Cleanup Labels');
    const owner = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'cleanup-labels@example.com' } });
    const repo = new GraphsRepository(ctx.prisma);
    const service = new GraphsService(repo, ctx.storage);
    const input = { title: 'Labeled graph', rawInput: 'A B', directed: true, weighted: false };
    const original = await service.saveGraph(owner.id, input);
    // Simulate another upload committing the same canonical blob after the first lookup.
    vi.spyOn(repo, 'findBlobByHash').mockResolvedValueOnce(null);
    const deleteFile = vi.spyOn(ctx.storage, 'delete').mockRejectedValueOnce(new Error('Storage temporarily unavailable'));
    try {
      const saved = await service.saveGraph(owner.id, input);
      expect(saved.graphBlobId).toBe(original.graphBlobId);
      expect(deleteFile).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^blobs\//));
      const reopened = await service.getGraphById(owner.id, saved.id);
      expect(reopened.displayLabels).toEqual({ 1: 'a', 2: 'b' });
    } finally {
      deleteFile.mockRestore();
    }
  });

  it.each(['label map', 'blob'])('completes deletion when %s cleanup fails and leaves the orphan for GC', async (file) => {
    const token = await registerUser('orphan-delete@example.com', 'Orphan Delete');
    const auth = `Bearer ${token}`;
    const saved = await request(ctx.app).post('/api/v1/graphs').set('Authorization', auth).send({
      title: 'Labeled graph', rawInput: 'A B', directed: true, weighted: false,
    });
    expect(saved.status).toBe(201);
    const graphId = saved.body.data.graph.id;
    const record = await ctx.prisma.userGraph.findUniqueOrThrow({ where: { id: graphId }, include: { graphBlob: true } });
    expect(record.labelMapStorageKey).toBeTruthy();
    const labelKey = record.labelMapStorageKey!;
    const blobKey = record.graphBlob.storageKey;
    const failedKey = file === 'label map' ? labelKey : blobKey;
    const otherKey = file === 'label map' ? blobKey : labelKey;
    const deleteFile = ctx.storage.delete.bind(ctx.storage);
    const storageDelete = vi.spyOn(ctx.storage, 'delete').mockImplementation(async (key) => {
      if (key === failedKey) throw new Error('Storage temporarily unavailable');
      await deleteFile(key);
    });
    try {
      const deleted = await request(ctx.app).delete(`/api/v1/graphs/${graphId}`).set('Authorization', auth);
      expect(deleted.status).toBe(200);
      expect(deleted.body.data.deleted).toBe(true);
      expect(storageDelete).toHaveBeenCalledWith(failedKey);
      expect(storageDelete).toHaveBeenCalledWith(otherKey);
      const missing = await request(ctx.app).get(`/api/v1/graphs/${graphId}`).set('Authorization', auth);
      expect(missing.status).toBe(404);
      expect(await ctx.prisma.graphBlob.count({ where: { id: record.graphBlobId } })).toBe(0);
      expect(await ctx.storage.exists(otherKey)).toBe(false);
      expect(await ctx.storage.exists(failedKey)).toBe(true);
    } finally {
      storageDelete.mockRestore();
    }
    await runOrphanFileGc(ctx.prisma, ctx.storage, -1000);
    expect(await ctx.storage.exists(failedKey)).toBe(false);
  });

  it('saves freeform string-labeled and CSV/JSON graphs via POST /api/v1/graphs and returns displayLabels', async () => {
    const token = await registerUser('flexsave@example.com', 'Flex Save');
    const saveRes = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Tuyến miền Bắc',
        rawInput: 'HaNoi HaiPhong 100\nHaiPhong QuangNinh 50',
        directed: true,
        weighted: true,
      });

    expect(saveRes.status).toBe(201);
    const saved = saveRes.body.data.graph;
    expect(saved.vertexCount).toBe(3);
    expect(saved.edgeCount).toBe(2);

    const detailRes = await request(ctx.app)
      .get(`/api/v1/graphs/${saved.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.graph.firstVertexLabel).toBe('haiphong');
    expect(detailRes.body.data.graph.rawInput).toBe('haiphong quangninh 50\nhanoi haiphong 100');
    expect(detailRes.body.data.graph.displayLabels).toEqual({
      1: 'haiphong',
      2: 'hanoi',
      3: 'quangninh',
    });

    const listRes = await request(ctx.app)
      .get('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.graphs[0].firstVertexLabel).toBeUndefined();

    // JSON with isolated vertex preserves all vertices when reopened
    const isolatedSave = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Đồ thị có đỉnh cô lập',
        rawInput: JSON.stringify({ nodes: ['A', 'B', 'CoLap'], edges: [['A', 'B', 5]] }),
        directed: false,
        weighted: true,
      });
    expect(isolatedSave.status).toBe(201);
    const isoDetail = await request(ctx.app)
      .get(`/api/v1/graphs/${isolatedSave.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(isoDetail.status).toBe(200);
    expect(isoDetail.body.data.graph.rawInput).toContain('colap');
  });

  it('resolves string/0-indexed/large-numeric vertex labels in Jobs & Floyd pair queries and rejects all invalid/inapplicable job exceptions', async () => {
    const token = await registerUser('joblabels@example.com', 'Job Labels');

    // 1. String & large numeric code labels (e.g. student/station codes > 100_000)
    const upRes = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Tuyến trạm mã số & chữ')
      .field('directed', 'true')
      .field('weighted', 'true')
      .attach(
        'file',
        Buffer.from('HaNoi 20215001 120\n20215001 QuangNinh 60\n0 HaNoi 15', 'utf8'),
        'stations.txt'
      );
    expect(upRes.status).toBe(201);
    const graphId = upRes.body.data.graph.id as string;

    // Valid Dijkstra job with string + large-numeric label
    const dijkstraJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        graphId,
        algorithmId: 'dijkstra',
        params: { source: '0', target: '20215001' },
      });
    expect([200, 202]).toContain(dijkstraJob.status);

    // Wait for completion & verify summaryParams has original labels
    let jobDetail = dijkstraJob.body.data.job;
    for (let i = 0; i < 60 && (jobDetail.status === 'PENDING' || jobDetail.status === 'RUNNING'); i++) {
      await new Promise((r) => setTimeout(r, 30));
      const poll = await request(ctx.app)
        .get(`/api/v1/jobs/${jobDetail.id}`)
        .set('Authorization', `Bearer ${token}`);
      jobDetail = poll.body.data.job;
    }
    expect(jobDetail.status).toBe('COMPLETED');
    expect(jobDetail.summaryJson.totalWeightLabel).toBe('135');
    expect(jobDetail.summaryJson.summaryParams.source).toBe('0');
    expect(jobDetail.summaryJson.summaryParams.target).toBe('20215001');

    // Floyd-Warshall + string/large-numeric pair query + invalid pair query exception
    const floydJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'floyd_warshall', params: {} });
    expect([200, 202]).toContain(floydJob.status);
    let fwDone = floydJob.body.data.job;
    for (let i = 0; i < 60 && (fwDone.status === 'PENDING' || fwDone.status === 'RUNNING'); i++) {
      await new Promise((r) => setTimeout(r, 30));
      const poll = await request(ctx.app)
        .get(`/api/v1/jobs/${fwDone.id}`)
        .set('Authorization', `Bearer ${token}`);
      fwDone = poll.body.data.job;
    }
    expect(fwDone.status).toBe('COMPLETED');

    const pairOk = await request(ctx.app)
      .get(`/api/v1/jobs/${fwDone.id}/pair?u=HaNoi&v=QuangNinh`)
      .set('Authorization', `Bearer ${token}`);
    expect(pairOk.status).toBe(200);
    expect(pairOk.body.data.pair.costLabel).toBe('180');
    expect(pairOk.body.data.pair.pathVerticesLabeled).toEqual(['hanoi', '20215001', 'quangninh']);

    const pairLargeCode = await request(ctx.app)
      .get(`/api/v1/jobs/${fwDone.id}/pair?u=20215001&v=QuangNinh`)
      .set('Authorization', `Bearer ${token}`);
    expect(pairLargeCode.status).toBe(200);
    expect(pairLargeCode.body.data.pair.costLabel).toBe('60');

    const pairBad = await request(ctx.app)
      .get(`/api/v1/jobs/${fwDone.id}/pair?u=HaNoi&v=KhongTonTai`)
      .set('Authorization', `Bearer ${token}`);
    expect(pairBad.status).toBe(400);
    expect(pairBad.body.error.code).toBe('VALIDATION_ERROR');

    // Exception cases: unknown vertex, negative vertex, decimal vertex, Kruskal on directed graph, negative self-loop upload
    const unknownVertexJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'bfs', params: { source: 'ThanhPhoAo' } });
    expect(unknownVertexJob.status).toBe(400);
    expect(unknownVertexJob.body.error.code).toBe('VALIDATION_ERROR');

    const negativeVertexJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'bfs', params: { source: '-5' } });
    expect(negativeVertexJob.status).toBe(400);

    const decimalVertexJob = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'bfs', params: { source: '1.5' } });
    expect(decimalVertexJob.status).toBe(400);

    const kruskalOnDirected = await request(ctx.app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ graphId, algorithmId: 'kruskal', params: {} });
    expect(kruskalOnDirected.status).toBe(400);
    expect(kruskalOnDirected.body.error.code).toBe('ALGORITHM_NOT_APPLICABLE');

    const badSelfLoopUpload = await request(ctx.app)
      .post('/api/v1/graphs/upload')
      .set('Authorization', `Bearer ${token}`)
      .field('directed', 'true')
      .field('weighted', 'true')
      .attach('file', Buffer.from('A A -5\nA B 2', 'utf8'), 'bad.txt');
    expect(badSelfLoopUpload.status).toBe(400);
    expect(badSelfLoopUpload.body.error.code).toBe('GRAPH_PARSE_ERROR');
  });
});
