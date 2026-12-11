import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

  it('supports cursor pagination and soft-delete without removing GraphBlob', async () => {
    const token = await registerUser('pager@example.com', 'Pager');

    const g1 = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'G1', rawInput: '2 1\n1 2', directed: false, weighted: false });
    const g2 = await request(ctx.app)
      .post('/api/v1/graphs')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'G2', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false });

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

    // Soft-delete G1
    const delRes = await request(ctx.app)
      .delete(`/api/v1/graphs/${g1.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);

    const afterDelGet = await request(ctx.app)
      .get(`/api/v1/graphs/${g1.body.data.graph.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(afterDelGet.status).toBe(404);

    // GraphBlob remains intact
    expect(await ctx.prisma.graphBlob.count()).toBe(2);
  });
});
