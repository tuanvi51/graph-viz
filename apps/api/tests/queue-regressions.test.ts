import { EventEmitter } from 'node:events';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { JobsRepository } from '../src/modules/jobs/jobs.repository.js';
import { drainServer } from '../src/core/http/drainServer.js';
import { loadEnv } from '../src/core/config/env.js';
import { createLogger } from '../src/core/http/logger.js';
import { BullMqJobQueue } from '../src/modules/jobs/queue/BullMqJobQueue.js';
import type { JobProgressEvent } from '../src/core/queue/JobQueue.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

describe('BullMQ admission and persisted terminal events', () => {
  let ctx: TestContext;
  let app: ReturnType<typeof createApp>;
  let queue: BullMqJobQueue;
  const events = new EventEmitter();
  const published: string[] = [];
  let failNextPublication = false;

  beforeAll(() => {
    ctx = createTestContext();
    queue = new BullMqJobQueue({
      prisma: ctx.prisma, logger: createLogger('silent'), redisUrl: 'redis://unused',
      maxWorkers: 1, maxQueueDepth: 1,
      queueClient: {
        async add(_name, data) {
          if (failNextPublication) {
            failNextPublication = false;
            throw new Error('Redis unavailable');
          }
          published.push(data.jobId);
        },
        async getJob() { return null; },
        // Simulate the publication gap: Redis has not observed the DB reservation.
        async getJobCounts() { return { waiting: 0, active: 0, delayed: 0 }; },
        async close() {},
      },
      eventsClient: { on: (name, fn) => { events.on(name, fn); }, async close() {} },
      pubClient: { async publish() { return 1; }, async quit() {} },
    });
    const env = loadEnv({
      DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters', RATE_LIMIT_ENABLED: 'false',
    });
    app = createApp({ env, prisma: ctx.prisma, storage: ctx.storage, logger: createLogger('silent'), queue });
  });
  beforeEach(async () => { await ctx.resetDb(); published.length = 0; });
  afterAll(async () => { await queue.shutdown(); await ctx.cleanup(); });

  async function fixture(index: number) {
    const registration = await request(app).post('/api/v1/auth/register').send({
      email: `queue-${index}@example.com`, password: 'password123', name: 'Queue fixture',
    });
    expect(registration.status).toBe(201);
    const auth = `Bearer ${registration.body.data.accessToken}`;
    const saved = await request(app).post('/api/v1/graphs').set('Authorization', auth).send({
      title: 'Fixture', rawInput: '3 2\n1 2\n2 3', directed: false, weighted: false,
    });
    expect(saved.status).toBe(201);
    const graph = await ctx.prisma.userGraph.findUniqueOrThrow({ where: { id: saved.body.data.graph.id } });
    return { auth, graph };
  }

  it('reserves one global pending slot across users before Redis publication and preserves idempotency', async () => {
    const users = await Promise.all([1, 2, 3].map(fixture));
    const submit = (user: typeof users[number]) => request(app).post('/api/v1/jobs')
      .set('Authorization', user.auth).set('Idempotency-Key', 'admission-regression')
      .send({ graphId: user.graph.id, algorithmId: 'bfs', params: { source: 1 } });
    const responses = await Promise.all(users.map(submit));
    expect(responses.map(r => r.status).sort()).toEqual([202, 503, 503]);
    expect(responses.find(r => r.status === 503)?.headers['retry-after']).toBe('1');
    expect(await ctx.prisma.computationJob.count({ where: { status: 'PENDING' } })).toBe(1);
    expect(published).toHaveLength(1);
    const accepted = responses.findIndex(r => r.status === 202);
    const replay = await submit(users[accepted]);
    expect(replay.status).toBe(202);
    expect(replay.body.data.job.id).toBe(responses[accepted].body.data.job.id);
    expect(published).toHaveLength(1);
  });

  it('retries a failed publication while the API stays online', async () => {
    const { auth, graph } = await fixture(1);
    failNextPublication = true;
    const accepted = await request(app).post('/api/v1/jobs').set('Authorization', auth)
      .send({ graphId: graph.id, algorithmId: 'bfs', params: { source: 1 } });
    expect(accepted.status).toBe(202);
    expect(published).toEqual([]);
    await vi.waitFor(() => expect(published).toEqual([accepted.body.data.job.id]), { timeout: 3500 });
  });

  it('delivers a terminal SSE event emitted during the initial database read', async () => {
    const { auth, graph } = await fixture(1);
    const submitted = await request(app).post('/api/v1/jobs').set('Authorization', auth)
      .send({ graphId: graph.id, algorithmId: 'bfs', params: { source: 1 } });
    const id = submitted.body.data.job.id;
    const find = JobsRepository.prototype.findJobById;
    const spy = vi.spyOn(JobsRepository.prototype, 'findJobById').mockImplementationOnce(async function (jobId) {
      const snapshot = await find.call(this, jobId);
      await queue.cancel(jobId);
      return snapshot;
    });
    try {
      const stream = await request(app).get(`/api/v1/jobs/${id}/events`).set('Authorization', auth).timeout(2000);
      expect(stream.text).toContain('"status":"CANCELLED"');
    } finally {
      spy.mockRestore();
    }
  });

  it('drains the queue while an HTTP event stream remains open', async () => {
    const { auth, graph } = await fixture(1);
    const submitted = await request(app).post('/api/v1/jobs').set('Authorization', auth)
      .send({ graphId: graph.id, algorithmId: 'bfs', params: { source: 1 } });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const address = server.address() as { port: number };
    const stream = await fetch(`http://127.0.0.1:${address.port}/api/v1/jobs/${submitted.body.data.job.id}/events`,
      { headers: { Authorization: auth } });
    try {
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
      const shutdown = vi.fn().mockResolvedValue(undefined);
      const draining = drainServer(server, { shutdown }, 50);
      expect(shutdown).toHaveBeenCalledWith(50);
      await draining;
      expect(server.listening).toBe(false);
    } finally {
      await stream.body?.cancel().catch(() => {});
      server.closeAllConnections();
      server.close();
    }
  });

  it.each(['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED'] as const)(
    'emits persisted %s for completed, failed and late progress queue events', async (status) => {
      const { graph } = await fixture(1);
      const errorCode = status === 'COMPLETED' ? null : `TEST_${status}`;
      const job = await ctx.prisma.computationJob.create({ data: {
        userId: graph.userId, userGraphId: graph.id, graphBlobId: graph.graphBlobId,
        requestedAlgorithmId: 'bfs', resolvedAlgorithmId: 'bfs', params: {},
        status, errorCode, errorMessage: errorCode,
      } });
      for (const event of ['completed', 'failed', 'progress']) {
        const received = new Promise<JobProgressEvent>(resolve => {
          const off = queue.subscribeJobEvents(job.id, value => { off(); resolve(value); });
        });
        events.emit(event, { jobId: job.id, failedReason: 'Late crash', data: { stage: 'COMPUTING' } });
        expect(await received).toMatchObject({ jobId: job.id, status, stage: status, errorCode });
        expect((await ctx.prisma.computationJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe(status);
      }
    }
  );

  it('registers error listeners on queue/events/pub/sub and cancels gracefully when pub.publish throws', async () => {
    const { graph } = await fixture(1);
    const runningJob = await ctx.prisma.computationJob.create({
      data: {
        userId: graph.userId,
        userGraphId: graph.id,
        graphBlobId: graph.graphBlobId,
        requestedAlgorithmId: 'bfs',
        resolvedAlgorithmId: 'bfs',
        params: {},
        status: 'RUNNING',
      },
    });

    const mockQueue = Object.assign(new EventEmitter(), {
      async add() {},
      async getJob() { return null; },
      async getJobCounts() { return { waiting: 0, active: 0, delayed: 0 }; },
      async close() {},
    });
    const mockEvents = Object.assign(new EventEmitter(), {
      async close() {},
    });
    const mockPub = Object.assign(new EventEmitter(), {
      publish: vi.fn().mockRejectedValue(new Error('Redis pub unavailable')),
      async quit() {},
    });
    const mockSub = Object.assign(new EventEmitter(), {
      subscribe: vi.fn().mockResolvedValue(1),
      async quit() {},
    });

    const hardenedQueue = new BullMqJobQueue({
      prisma: ctx.prisma,
      logger: createLogger('silent'),
      redisUrl: 'redis://unused',
      maxWorkers: 1,
      maxQueueDepth: 5,
      queueClient: mockQueue,
      eventsClient: mockEvents,
      pubClient: mockPub,
      subClient: mockSub,
    } as ConstructorParameters<typeof BullMqJobQueue>[0]);

    try {
      expect(mockQueue.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(mockEvents.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(mockPub.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(mockSub.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(mockSub.subscribe).toHaveBeenCalledWith('prj1:job:terminal');

      // Emitting error events should not throw uncaught exceptions
      mockQueue.emit('error', new Error('queue err'));
      mockEvents.emit('error', new Error('events err'));
      mockPub.emit('error', new Error('pub err'));
      mockSub.emit('error', new Error('sub err'));

      const cancelledEvent = new Promise<JobProgressEvent>((resolve) => {
        const off = hardenedQueue.subscribeJobEvents(runningJob.id, (ev) => {
          off();
          resolve(ev);
        });
      });

      const outcome = await hardenedQueue.cancel(runningJob.id);
      expect(outcome).toBe('CANCELLED');
      expect(mockPub.publish).toHaveBeenCalledWith('prj1:job:cancel', runningJob.id);
      expect(await cancelledEvent).toMatchObject({
        jobId: runningJob.id,
        status: 'CANCELLED',
        stage: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
      });
    } finally {
      await hardenedQueue.shutdown();
    }
  });
});
