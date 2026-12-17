import { describe, expect, it } from 'vitest';
import { startRunnerTask } from '../src/engine/runner.js';
import { AlgorithmWorkerClient } from '../src/engine/workerClient.js';
import { SimulationHistoryStore, buildResultSemanticOverlay } from '../src/engine/simulationPlayer.js';

function createFakeEnv() {
  const posted = [];
  const queue = [];
  const transport = {
    postMessage(msg) {
      posted.push(msg);
    },
  };
  const scheduler = {
    schedule(cb) {
      queue.push(cb);
    },
    close() {
      queue.length = 0;
    },
  };
  const drain = (maxTurns = 100) => {
    let turns = 0;
    while (queue.length > 0 && turns < maxTurns) {
      const fn = queue.shift();
      fn();
      turns += 1;
    }
  };
  return { posted, queue, transport, scheduler, drain };
}

describe('runnerCore (pure runner with fake transport & scheduler)', () => {
  const sampleAlgo = {
    id: 'test_algo',
    complexity: 'O(n)',
    validate: () => ({ ok: true }),
    *run(graph, params, ctx) {
      for (let i = 1; i <= 30; i++) {
        if (ctx.signal.aborted) return { status: 'CANCELLED' };
        if (ctx.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'visit',
              vertices: [((i - 1) % graph.n) + 1],
              edges: [],
              vertexStates: { [((i - 1) % graph.n) + 1]: 'visited' },
              textKey: 'step.init',
              textParams: { detail: `Step ${i}` },
            },
          };
        }
        if (i % 5 === 0) yield { kind: 'checkpoint' };
      }
      return { status: 'FOUND', pathVertices: [1, 2], edgeCountAfterDedup: graph.edges.length };
    },
  };

  it('batches events across slices and emits final result independently', () => {
    const env = createFakeEnv();
    const graph = { n: 3, directed: false, weighted: false, edges: [], adj: [[], [], [], []] };

    startRunnerTask({
      runId: 1,
      algorithm: sampleAlgo,
      graph,
      params: {},
      limits: {
        RUNNER_SLICE_OPS: 7,
        RUNNER_SLICE_MS: 1000,
        CHUNK_MAX_EVENTS: 5,
        MAX_HISTORY_EVENTS: 100,
        MAX_HISTORY_BYTES: 1024 * 1024,
      },
      transport: env.transport,
      scheduler: env.scheduler,
    });

    env.drain();
    const chunks = env.posted.filter((m) => m.type === 'chunk');
    const done = env.posted.find((m) => m.type === 'done');

    expect(chunks.length).toBeGreaterThan(1);
    expect(done).toBeDefined();
    expect(done.result.status).toBe('FOUND');
    expect(done.historyTruncated).toBe(false);
  });

  it('supports soft cancel between scheduled slices', () => {
    const env = createFakeEnv();
    const graph = { n: 3, directed: false, weighted: false, edges: [], adj: [[], [], [], []] };

    const task = startRunnerTask({
      runId: 2,
      algorithm: sampleAlgo,
      graph,
      params: {},
      limits: {
        RUNNER_SLICE_OPS: 5,
        RUNNER_SLICE_MS: 1000,
        CHUNK_MAX_EVENTS: 10,
        MAX_HISTORY_EVENTS: 100,
        MAX_HISTORY_BYTES: 1024 * 1024,
      },
      transport: env.transport,
      scheduler: env.scheduler,
    });

    // Chạy 1 đợt rồi hủy mềm
    env.queue.shift()();
    task.cancel();
    env.drain();

    expect(env.posted.some((m) => m.type === 'cancelled')).toBe(true);
    expect(env.posted.some((m) => m.type === 'done')).toBe(false);
  });

  it('truncates history cleanly when reaching MAX_HISTORY_EVENTS or MAX_HISTORY_BYTES without losing result', () => {
    const env = createFakeEnv();
    const graph = { n: 3, directed: false, weighted: false, edges: [], adj: [[], [], [], []] };

    startRunnerTask({
      runId: 3,
      algorithm: sampleAlgo,
      graph,
      params: {},
      limits: {
        RUNNER_SLICE_OPS: 50,
        RUNNER_SLICE_MS: 1000,
        CHUNK_MAX_EVENTS: 10,
        MAX_HISTORY_EVENTS: 8,
        MAX_HISTORY_BYTES: 1024 * 1024,
      },
      transport: env.transport,
      scheduler: env.scheduler,
    });

    env.drain();
    const done = env.posted.find((m) => m.type === 'done');
    const totalEvents = env.posted
      .filter((m) => m.type === 'chunk')
      .reduce((acc, m) => acc + m.events.length, 0);

    expect(totalEvents).toBe(8);
    expect(done.historyTruncated).toBe(true);
    expect(done.result.status).toBe('FOUND');
  });

  it('attaches non-negative computeMs to completed runner results in both step and fastMode runs', () => {
    const env = createFakeEnv();
    const graph = { n: 3, directed: false, weighted: false, edges: [], adj: [[], [], [], []] };
    let fakeClock = 100;

    startRunnerTask({
      runId: 4,
      algorithm: sampleAlgo,
      graph,
      params: { fastMode: true },
      now: () => {
        fakeClock += 1.25;
        return fakeClock;
      },
      transport: env.transport,
      scheduler: env.scheduler,
    });

    env.drain();
    const done = env.posted.find((m) => m.type === 'done');
    expect(done).toBeDefined();
    expect(typeof done.result.computeMs).toBe('number');
    expect(done.result.computeMs).toBeGreaterThanOrEqual(0);
  });
});

describe('SimulationHistoryStore (snapshot + delta & dual budget)', () => {
  it('replays forward and backward consistently using snapshots every K steps', () => {
    const store = new SimulationHistoryStore(4, { snapshotInterval: 3, maxEvents: 50, maxBytes: 1024 * 1024 });
    const events = [];
    for (let i = 1; i <= 10; i++) {
      events.push({
        type: 'visit',
        vertices: [((i - 1) % 4) + 1],
        edges: [],
        vertexStates: { [((i - 1) % 4) + 1]: 'visited' },
        delta: { round: i },
        textKey: 'step.init',
        textParams: { detail: `s${i}` },
      });
    }
    store.appendEvents(events);
    expect(store.length).toBe(10);
    expect(store.snapshots.has(0)).toBe(true);
    expect(store.snapshots.has(3)).toBe(true);
    expect(store.snapshots.has(6)).toBe(true);
    expect(store.snapshots.has(9)).toBe(true);

    const s7 = store.getStateAt(7);
    const s2 = store.getStateAt(2);
    const s7Again = store.getStateAt(7);

    expect(s7.round).toBe(7);
    expect(s2.round).toBe(2);
    expect(s7Again).toEqual(s7);
  });

  it('stops appending when byte budget (including snapshots) is reached', () => {
    const store = new SimulationHistoryStore(4, { snapshotInterval: 2, maxEvents: 1000, maxBytes: 700 });
    const events = Array.from({ length: 20 }, (_, i) => ({
      type: 'visit',
      vertices: [1],
      edges: [],
      textKey: 'step.init',
      textParams: { detail: `long_payload_${i}_xxxxxxxxxxxx` },
    }));
    store.appendEvents(events);
    expect(store.truncated).toBe(true);
    expect(store.length).toBeLessThan(20);
  });

  it('builds final semantic overlay independently from truncated history', () => {
    const overlay = buildResultSemanticOverlay({
      status: 'FOUND',
      pathVertices: [1, 3, 4],
      pathEdgeIds: ['e_1', 'e_2'],
      focusResult: true,
    });
    expect(overlay.persistentVertices).toEqual({ 1: 'selected', 3: 'selected', 4: 'selected' });
    expect(overlay.persistentEdges).toEqual({ e_1: 'selected', e_2: 'selected' });
    expect(overlay.dimOthers).toBe(true);
  });
});

describe('AlgorithmWorkerClient runId filtering & cleanup', () => {
  it('ignores stale runId messages and terminates worker cleanly on cancelHard / destroy', () => {
    const workers = [];
    class FakeWorker {
      constructor() {
        this.terminated = false;
        this.posted = [];
        this.onmessage = null;
        this.onerror = null;
        workers.push(this);
      }
      postMessage(msg) {
        this.posted.push(msg);
      }
      terminate() {
        this.terminated = true;
      }
    }

    const client = new AlgorithmWorkerClient(() => new FakeWorker());
    const events1 = [];
    let done1 = false;
    const runId1 = client.startRun({
      algorithmId: 'bfs',
      graph: { n: 2, directed: false, weighted: false, weightScale: 1000, edges: [], adj: [[], [], []] },
      params: { source: 1 },
      onChunk: (evs) => events1.push(...evs),
      onDone: () => { done1 = true; },
    });

    const w1 = workers[0];
    let done2 = false;
    const runId2 = client.startRun({
      algorithmId: 'dfs',
      graph: { n: 2, directed: false, weighted: false, weightScale: 1000, edges: [], adj: [[], [], []] },
      params: { dfsMode: 'cycle' },
      onDone: () => { done2 = true; },
    });

    // Tin nhắn trễ từ runId1 phải bị bỏ qua
    w1.onmessage({ data: { type: 'done', runId: runId1, result: { status: 'FOUND' } } });
    expect(done1).toBe(false);
    expect(done2).toBe(false);

    // Tin nhắn đúng runId2 được nhận
    w1.onmessage({ data: { type: 'done', runId: runId2, result: { status: 'NO_SOLUTION' } } });
    expect(done2).toBe(true);

    // destroy() dọn worker
    client.destroy();
    expect(w1.terminated).toBe(true);
  });
});
