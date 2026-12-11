import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_REGISTRY,
  canonicalizeGraph,
  computeGraphHash,
  parseGraphInput,
} from '../src/index.js';

function runAlgoFast(algoId, rawText, { directed, weighted }, params = {}) {
  const parsed = parseGraphInput(rawText, { directed, weighted });
  if (!parsed.ok) {
    throw new Error(`Parse failed: ${parsed.error?.reason}`);
  }
  const canon = canonicalizeGraph(parsed.graph);
  const algo = ALGORITHM_REGISTRY[algoId];
  const validation = algo.validate(canon, params);
  if (!validation.ok) {
    return { status: 'NOT_APPLICABLE', reasonKey: validation.reasonKey };
  }
  const it = algo.run(canon, params, { recordSteps: false });
  while (true) {
    const step = it.next();
    if (step.done) return step.value;
  }
}

function assertNoDynamicEdgeIds(obj) {
  const json = JSON.stringify(obj);
  expect(json).not.toMatch(/"e_\d+"/);
}

describe('Deterministic execution across all 8 algorithms', () => {
  it('produces identical results for equal-weight MST tie-breaking (Kruskal & Prim) regardless of line order', () => {
    // Đồ thị vuông + đường chéo đều có trọng số = 1 (nhiều cây khung cùng trọng số)
    const rawA = [
      '4 5',
      '3 4 1',
      '2 4 1',
      '1 4 1',
      '2 3 1',
      '1 2 1',
    ].join('\n');

    const rawB = [
      '# reversed and flipped undirected edges',
      '4 5',
      '2 1 1.000',
      '3 2 1',
      '4 1 1',
      '4 2 1.0',
      '4 3 1',
    ].join('\n');

    expect(computeGraphHash(parseGraphInput(rawA, { directed: false, weighted: true }).graph)).toBe(
      computeGraphHash(parseGraphInput(rawB, { directed: false, weighted: true }).graph)
    );

    const kA = runAlgoFast('kruskal', rawA, { directed: false, weighted: true });
    const kB = runAlgoFast('kruskal', rawB, { directed: false, weighted: true });
    expect(kA).toEqual(kB);
    assertNoDynamicEdgeIds(kA);

    const pA = runAlgoFast('prim', rawA, { directed: false, weighted: true }, { source: 1 });
    const pB = runAlgoFast('prim', rawB, { directed: false, weighted: true }, { source: 1 });
    expect(pA).toEqual(pB);
    assertNoDynamicEdgeIds(pA);
  });

  it('produces identical results for BFS, DFS (cycle/path/traversal), Dijkstra, Bellman-Ford, Floyd-Warshall, and Hamilton', () => {
    // 1) Đồ thị vô hướng có nhiều đường đi bằng nhau & chu trình
    const unwA = ['5 7', '4 5', '3 5', '2 4', '1 3', '1 2', '2 3', '3 4'].join('\n');
    const unwB = ['5 7', '# comment', '4 3', '3 2', '2 1', '3 1', '4 2', '5 3', '5 4'].join('\n');

    for (const [algoId, params] of [
      ['bfs', { source: 1, target: 5 }],
      ['bfs', { source: 1 }],
      ['dfs', { dfsMode: 'cycle' }],
      ['dfs', { dfsMode: 'path', source: 1, target: 5 }],
      ['dfs', { dfsMode: 'traversal', source: 1 }],
      ['hamilton', { source: 1 }],
    ]) {
      const resA = runAlgoFast(algoId, unwA, { directed: false, weighted: false }, params);
      const resB = runAlgoFast(algoId, unwB, { directed: false, weighted: false }, params);
      expect(resA).toEqual(resB);
      assertNoDynamicEdgeIds(resA);
    }

    // 2) Đồ thị có hướng trọng số dương + cạnh song song
    const wPosA = [
      '4 6',
      '1 2 5',
      '1 2 2',
      '2 4 3',
      '1 3 2',
      '3 4 3',
      '2 3 1',
    ].join('\n');
    const wPosB = [
      '4 6',
      '2 3 1.0',
      '3 4 3',
      '1 3 2.000',
      '2 4 3',
      '1 2 2',
      '1 2 5',
    ].join('\n');

    for (const [algoId, params] of [
      ['dijkstra', { source: 1, target: 4 }],
      ['bellman_ford', { source: 1, target: 4 }],
      ['floyd_warshall', {}],
      ['hamilton', { source: 1 }],
    ]) {
      const resA = runAlgoFast(algoId, wPosA, { directed: true, weighted: true }, params);
      const resB = runAlgoFast(algoId, wPosB, { directed: true, weighted: true }, params);
      expect(resA).toEqual(resB);
      assertNoDynamicEdgeIds(resA);
    }

    // 3) Đồ thị có chu trình âm (chứng cứ negative cycle phải ổn định)
    const negA = ['4 5', '3 4 1', '3 2 1', '2 3 -2', '1 2 1', '1 4 5'].join('\n');
    const negB = ['4 5', '1 4 5', '1 2 1', '2 3 -2', '3 2 1', '3 4 1'].join('\n');

    const bfNegA = runAlgoFast('bellman_ford', negA, { directed: true, weighted: true }, { source: 1, target: 4 });
    const bfNegB = runAlgoFast('bellman_ford', negB, { directed: true, weighted: true }, { source: 1, target: 4 });
    expect(bfNegA).toEqual(bfNegB);
    assertNoDynamicEdgeIds(bfNegA);

    const fwNegA = runAlgoFast('floyd_warshall', negA, { directed: true, weighted: true });
    const fwNegB = runAlgoFast('floyd_warshall', negB, { directed: true, weighted: true });
    expect(fwNegA).toEqual(fwNegB);
    assertNoDynamicEdgeIds(fwNegA);
  });
});
