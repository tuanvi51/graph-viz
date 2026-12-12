import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComparisonClient } from '../src/engine/comparisonClient.js';
import { parseGraphInput } from '@prj/graph-core/graphParser';
import { GraphSvgController } from '../src/visual/svgController.js';

afterEach(() => vi.unstubAllGlobals());

describe('algorithm comparison worker', () => {
  it('uses one immutable snapshot and rejects cancellation while ignoring late results', async () => {
    const workers = [];
    const client = new ComparisonClient(() => {
      const worker = { postMessage: vi.fn(), terminate: vi.fn() };
      workers.push(worker);
      return worker;
    });
    const input = { graph: { n: 3 }, params: { source: 1 }, algoA: 'bfs', algoB: 'dfs' };
    const first = client.run(input);
    const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const late = workers[0].onmessage;
    input.params.source = 2;
    expect(workers[0].postMessage.mock.calls[0][0].params.source).toBe(1);
    client.cancel();
    await cancelled;
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    const next = client.run(input);
    late({ data: { comparison: { stale: true } } });
    workers[1].onmessage({ data: { comparison: { fresh: true } } });
    expect(await next).toEqual({ fresh: true });
    expect(workers[1].terminate).toHaveBeenCalledOnce();
  });

  it('computes both algorithms and returns validation failures through the worker protocol', async () => {
    const postMessage = vi.fn();
    vi.stubGlobal('self', { postMessage });
    await import('../src/engine/comparison.worker.js');
    const { graph } = parseGraphInput('3 2\n1 2 2\n2 3 3', { directed: true, weighted: true });
    self.onmessage({ data: { graph, params: { source: 1, target: 3 }, algoA: 'dijkstra', algoB: 'bellman_ford' } });
    const { comparison } = postMessage.mock.calls[0][0];
    expect(comparison.resA.totalWeightLabel).toBe('5');
    expect(comparison.resB.totalWeightLabel).toBe('5');
    self.onmessage({ data: { graph, params: { source: 99 }, algoA: 'bfs', algoB: 'dfs' } });
    expect(postMessage.mock.calls[1][0].comparison.resA.status).toBe('NOT_APPLICABLE');
  });
});

it('renders original labels as SVG text and clears the mapping with the next graph', () => {
  const element = () => ({ setAttribute() {}, appendChild() {} });
  vi.stubGlobal('document', { createElementNS: element });
  const controller = Object.assign(Object.create(GraphSvgController.prototype), {
    edgesLayer: element(), labelsLayer: element(), nodesLayer: element(),
    nodeEls: new Map(), edgeEls: new Map(), _updateAllGeometry() {},
    graph: { n: 3, edges: [], displayLabels: { 1: '198', 2: '0', 3: '<city>' } },
  });
  controller._rebuildDom();
  expect([...controller.nodeEls.values()].map(node => node.label.textContent)).toEqual(['198', '0', '<city>']);
  controller.graph = { n: 3, edges: [] };
  controller._rebuildDom();
  expect([...controller.nodeEls.values()].map(node => node.label.textContent)).toEqual(['1', '2', '3']);
});
