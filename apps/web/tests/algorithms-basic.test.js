import { describe, expect, it } from 'vitest';
import { parseGraphInput } from '@prj/graph-core/graphParser';
import { bfsAlgorithm } from '@prj/graph-core/algorithms/bfs';
import { dfsAlgorithm } from '@prj/graph-core/algorithms/dfs';

function runSync(algo, graph, params = {}) {
  const it = algo.run(graph, params, { recordSteps: true });
  const events = [];
  while (true) {
    const step = it.next();
    if (step.done) return { result: step.value, events };
    if (step.value?.kind === 'step') events.push(step.value.event);
  }
}

describe('BFS & DFS algorithms', () => {
  it('BFS finds shortest hop path on DAG (A05) and detects unreachable target (A16)', () => {
    const a05 = parseGraphInput('5 5\n1 2\n1 3\n2 4\n3 4\n4 5', {
      directed: true,
      weighted: false,
    }).graph;
    const res05 = runSync(bfsAlgorithm, a05, { source: 1, target: 5 }).result;
    expect(res05.status).toBe('FOUND');
    expect(res05.hops).toBe(3);
    expect(res05.pathEdgeIds).toHaveLength(3);

    const a16 = parseGraphInput('4 2\n1 2 3\n3 4 1', {
      directed: true,
      weighted: true,
    }).graph;
    const res16 = runSync(bfsAlgorithm, a16, { source: 1, target: 4 }).result;
    expect(res16.status).toBe('UNREACHABLE');
  });

  it('DFS confirms A05 DAG has no cycle, and handles self-loop (len 1) and parallel undirected edges (len 2)', () => {
    const a05 = parseGraphInput('5 5\n1 2\n1 3\n2 4\n3 4\n4 5', {
      directed: true,
      weighted: false,
    }).graph;
    const r05 = runSync(dfsAlgorithm, a05, { dfsMode: 'cycle' }).result;
    expect(r05.hasCycle).toBe(false);
    expect(r05.status).toBe('NO_SOLUTION');

    // Khuyên là chu trình độ dài 1
    const loopGraph = parseGraphInput('2 1\n1 1', { directed: false, weighted: false }).graph;
    const rLoop = runSync(dfsAlgorithm, loopGraph, { dfsMode: 'cycle' }).result;
    expect(rLoop.hasCycle).toBe(false);
    expect(rLoop.cycleEdgeIds || []).toHaveLength(0);

    // Hai cạnh song song vô hướng khác trọng số tạo chu trình độ dài 2
    const parallelGraph = parseGraphInput('2 2\n1 2 5\n1 2 8', {
      directed: false,
      weighted: true,
    }).graph;
    const rPar = runSync(dfsAlgorithm, parallelGraph, { dfsMode: 'cycle' }).result;
    expect(rPar.hasCycle).toBe(true);
    expect(rPar.cycleEdgeIds).toHaveLength(2);
    expect(new Set(rPar.cycleEdgeIds).size).toBe(2);
  });

  it('handles source === target with 0-hop empty path', () => {
    const g = parseGraphInput('3 2\n1 2\n2 3', { directed: false, weighted: false }).graph;
    expect(runSync(bfsAlgorithm, g, { source: 2, target: 2 }).result.hops).toBe(0);
    expect(runSync(dfsAlgorithm, g, { dfsMode: 'path', source: 2, target: 2 }).result.hops).toBe(0);
  });

  it('requires a destination only in DFS path mode', () => {
    const graph = parseGraphInput('3 2\n1 2\n2 3').graph;
    for (const target of [undefined, null, '', '  ']) {
      const params = { dfsMode: 'path', source: 1, target };
      expect(dfsAlgorithm.validate(graph, params)).toMatchObject({
        ok: false,
        reasonKey: 'err.dfs_target_required',
      });
      expect(runSync(dfsAlgorithm, graph, params).result.status).toBe('NOT_APPLICABLE');
    }
    expect(runSync(dfsAlgorithm, graph, { dfsMode: 'path', source: 1, target: 3 }).result.pathVertices)
      .toEqual([1, 2, 3]);
    expect(runSync(dfsAlgorithm, graph, { dfsMode: 'traversal', source: 1 }).result.order)
      .toEqual([1, 2, 3]);
  });
});
