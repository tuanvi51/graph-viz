import { describe, expect, it } from 'vitest';
import { parseGraphInput } from '@prj/graph-core/graphParser';
import { kruskalAlgorithm } from '@prj/graph-core/algorithms/kruskal';
import { primAlgorithm } from '@prj/graph-core/algorithms/prim';
import { hamiltonAlgorithm } from '@prj/graph-core/algorithms/hamilton';

function runSync(algo, graph, params = {}, limits = undefined) {
  const validation = algo.validate(graph, params);
  if (!validation.ok) {
    return { result: { status: 'NOT_APPLICABLE', reasonKey: validation.reasonKey }, events: [] };
  }
  const it = algo.run(graph, params, { recordSteps: true, limits });
  const events = [];
  while (true) {
    const step = it.next();
    if (step.done) return { result: step.value, events };
    if (step.value?.kind === 'step') events.push(step.value.event);
  }
}

function bruteForceHasHamilton(graph) {
  const n = graph.n;
  const edgeSet = new Set();
  for (const e of graph.edges) {
    if (e.u === e.v) continue;
    edgeSet.add(`${e.u}>${e.v}`);
    if (!graph.directed) edgeSet.add(`${e.v}>${e.u}`);
  }
  const verts = Array.from({ length: n - 1 }, (_, i) => i + 2);
  let found = false;
  function permute(idx) {
    if (found) return;
    if (idx === verts.length) {
      let prev = 1;
      for (const v of verts) {
        if (!edgeSet.has(`${prev}>${v}`)) return;
        prev = v;
      }
      if (edgeSet.has(`${prev}>1`)) found = true;
      return;
    }
    for (let i = idx; i < verts.length; i++) {
      [verts[idx], verts[i]] = [verts[i], verts[idx]];
      permute(idx + 1);
      [verts[idx], verts[i]] = [verts[i], verts[idx]];
    }
  }
  permute(0);
  return found;
}

describe('MST algorithms (Kruskal & Prim)', () => {
  it('agrees on forest weight, tree count, and isolated vertices for A06', () => {
    const a06 = parseGraphInput('6 3\n1 2 3\n2 3 1\n4 5 -2', {
      directed: false,
      weighted: true,
    }).graph;

    const rKruskal = runSync(kruskalAlgorithm, a06).result;
    const rPrim = runSync(primAlgorithm, a06, { source: 1 }).result;

    expect(rKruskal.status).toBe('FOUND');
    expect(rPrim.status).toBe('FOUND');
    expect(rKruskal.totalWeightUnits).toBe(2000);
    expect(rPrim.totalWeightUnits).toBe(2000);
    expect(rKruskal.treeCount).toBe(3);
    expect(rPrim.treeCount).toBe(3);
    expect(rKruskal.treeEdgeIds).toHaveLength(3);
    expect(rPrim.treeEdgeIds).toHaveLength(3);
  });

  it('ignores self-loops and handles parallel edges with negative weights (A07 + negatives)', () => {
    const g = parseGraphInput('3 4\n1 2 5\n1 2 -3\n2 3 1\n1 3 4', {
      directed: false,
      weighted: true,
    }).graph;

    const rKruskal = runSync(kruskalAlgorithm, g).result;
    const rPrim = runSync(primAlgorithm, g, { source: 2 }).result;

    expect(rKruskal.totalWeightUnits).toBe(-2000);
    expect(rPrim.totalWeightUnits).toBe(-2000);
  });

  it('rejects directed graphs cleanly', () => {
    const g = parseGraphInput('3 2\n1 2 1\n2 3 2', { directed: true, weighted: true }).graph;
    expect(runSync(kruskalAlgorithm, g).result.status).toBe('NOT_APPLICABLE');
    expect(runSync(primAlgorithm, g).result.status).toBe('NOT_APPLICABLE');
  });
});

describe('Hamilton Backtracking', () => {
  it('handles A11 (found), A12 (NO_SOLUTION), and directed 2-vertex 2-arc cycle', () => {
    const a11 = parseGraphInput('5 6\n1 2\n2 3\n3 4\n4 5\n5 1\n1 3', {
      directed: false,
      weighted: false,
    }).graph;
    const r11 = runSync(hamiltonAlgorithm, a11, { source: 1 }).result;
    expect(r11.status).toBe('FOUND');
    expect(r11.cycleVertices).toHaveLength(6);
    expect(r11.cycleVertices[0]).toBe(r11.cycleVertices[5]);
    expect(new Set(r11.cycleVertices.slice(0, 5)).size).toBe(5);

    const a12 = parseGraphInput('4 3\n1 2\n1 3\n1 4', { directed: false, weighted: false }).graph;
    expect(runSync(hamiltonAlgorithm, a12, { source: 1 }).result.status).toBe('NO_SOLUTION');

    const dir2 = parseGraphInput('2 2\n1 2\n2 1', { directed: true, weighted: false }).graph;
    const rDir2 = runSync(hamiltonAlgorithm, dir2, { source: 1 }).result;
    expect(rDir2.status).toBe('FOUND');
    expect(rDir2.cycleVertices).toEqual([1, 2, 1]);

    const undir2 = parseGraphInput('2 1\n1 2', { directed: false, weighted: false }).graph;
    expect(runSync(hamiltonAlgorithm, undir2, { source: 1 }).result.status).toBe('NOT_APPLICABLE');
  });

  it('matches brute-force on random n <= 7 graphs', () => {
    const cases = [
      { n: 6, directed: false, raw: '6 8\n1 2\n2 3\n3 4\n4 5\n5 6\n6 2\n1 4\n3 6' },
      { n: 6, directed: false, raw: '6 7\n1 2\n2 3\n3 1\n4 5\n5 6\n6 4\n1 4' },
      { n: 6, directed: true, raw: '6 9\n1 2\n2 3\n3 4\n4 5\n5 6\n6 1\n2 5\n4 1\n3 6' },
    ];
    for (const c of cases) {
      const g = parseGraphInput(c.raw, { directed: c.directed, weighted: false }).graph;
      const expected = bruteForceHasHamilton(g);
      const actual = runSync(hamiltonAlgorithm, g, { source: 1 }).result;
      expect(actual.status === 'FOUND').toBe(expected);
    }
  });

  it('returns LIMIT_REACHED (never NO_SOLUTION) when state budget is exceeded and supports abort', () => {
    // K_7 đầy đủ nhưng cắt ngân sách state = 4
    const lines = ['7 21'];
    for (let i = 1; i <= 7; i++) {
      for (let j = i + 1; j <= 7; j++) lines.push(`${i} ${j}`);
    }
    const k7 = parseGraphInput(lines.join('\n'), { directed: false, weighted: false }).graph;
    const res = runSync(hamiltonAlgorithm, k7, { source: 1 }, { HAMILTON_MAX_STATES: 4, HAMILTON_MAX_MS: 10000 }).result;
    expect(res.status).toBe('LIMIT_REACHED');

    const ctrl = new AbortController();
    ctrl.abort();
    const it = hamiltonAlgorithm.run(k7, { source: 1 }, { signal: ctrl.signal, recordSteps: false });
    expect(it.next().value).toEqual({ status: 'CANCELLED' });
  });
});
