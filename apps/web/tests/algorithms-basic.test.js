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

  it('searches only reachable vertices from source in DFS cycle mode, or full graph when source is omitted', () => {
    const twoCycles = parseGraphInput('6 6\n1 2\n2 3\n3 1\n4 5\n5 6\n6 4', {
      directed: false,
      weighted: false,
    }).graph;

    const from1 = runSync(dfsAlgorithm, twoCycles, { dfsMode: 'cycle', source: 1 }).result;
    expect(from1.hasCycle).toBe(true);
    expect(from1.params).toEqual({ dfsMode: 'cycle', source: 1 });
    expect(from1.cycleVertices[0]).toBe(1);
    expect(from1.cycleVertices.every((v) => v >= 1 && v <= 3)).toBe(true);

    const from4 = runSync(dfsAlgorithm, twoCycles, { dfsMode: 'cycle', source: 4 }).result;
    expect(from4.hasCycle).toBe(true);
    expect(from4.params).toEqual({ dfsMode: 'cycle', source: 4 });
    expect(from4.cycleVertices[0]).toBe(4);
    expect(from4.cycleVertices.every((v) => v >= 4 && v <= 6)).toBe(true);

    // Directed DAG A05: starting from vertex 2 stops after 2->4->5 without jumping to 1 or 3
    const a05 = parseGraphInput('5 5\n1 2\n1 3\n2 4\n3 4\n4 5', {
      directed: true,
      weighted: false,
    }).graph;
    const from2Only = runSync(dfsAlgorithm, a05, { dfsMode: 'cycle', source: 2 }).result;
    expect(from2Only.hasCycle).toBe(false);
    expect(from2Only.visitedVertices).toEqual([2, 4, 5]);
    expect(from2Only.summaryParams).toEqual({ n: 5, source: 2, visitedCount: 3 });

    // Directed graph with cycle only in 1<->3 (unreachable from 2):
    // source=2 finds no cycle, empty source scans whole graph and finds 1->3->1
    const partialCycle = parseGraphInput('4 4\n1 2\n1 3\n3 1\n2 4', {
      directed: true,
      weighted: false,
    }).graph;
    const from2Partial = runSync(dfsAlgorithm, partialCycle, { dfsMode: 'cycle', source: 2 }).result;
    expect(from2Partial.hasCycle).toBe(false);
    expect(from2Partial.visitedVertices).toEqual([2, 4]);

    const fullGraphPartial = runSync(dfsAlgorithm, partialCycle, { dfsMode: 'cycle', source: '' }).result;
    expect(fullGraphPartial.hasCycle).toBe(true);
    expect(fullGraphPartial.params).toEqual({ dfsMode: 'cycle' });

    expect(dfsAlgorithm.validate(twoCycles, { dfsMode: 'cycle', source: 99 })).toMatchObject({
      ok: false,
      reasonKey: 'err.invalid_vertex',
    });
  });
});
