import { describe, expect, it } from 'vitest';
import { parseGraphInput } from '@prj/graph-core/graphParser';
import { bfsAlgorithm } from '@prj/graph-core/algorithms/bfs';
import { dijkstraAlgorithm } from '@prj/graph-core/algorithms/dijkstra';
import { bellmanFordAlgorithm } from '@prj/graph-core/algorithms/bellmanFord';
import { floydWarshallAlgorithm, reconstructFloydPath } from '@prj/graph-core/algorithms/floydWarshall';

function runSync(algo, graph, params = {}) {
  const validation = algo.validate(graph, params);
  if (!validation.ok) {
    return { result: { status: 'NOT_APPLICABLE', reasonKey: validation.reasonKey }, events: [] };
  }
  const it = algo.run(graph, params, { recordSteps: true });
  const events = [];
  while (true) {
    const step = it.next();
    if (step.done) return { result: step.value, events };
    if (step.value?.kind === 'step') events.push(step.value.event);
  }
}

describe('Shortest path algorithms (Dijkstra, Bellman-Ford, Floyd-Warshall, BFS)', () => {
  it('handles A01: negative edge without negative cycle; Dijkstra rejects, BF and Floyd agree', () => {
    const g = parseGraphInput('4 4\n1 2 4\n1 3 5\n2 3 -2\n3 4 3', {
      directed: true,
      weighted: true,
    }).graph;

    const rDij = runSync(dijkstraAlgorithm, g, { source: 1, target: 4 }).result;
    expect(rDij.status).toBe('NOT_APPLICABLE');

    const rBf = runSync(bellmanFordAlgorithm, g, { source: 1, target: 4 }).result;
    expect(rBf.status).toBe('FOUND');
    expect(rBf.totalWeightUnits).toBe(5000);
    expect(rBf.pathVertices).toEqual([1, 2, 3, 4]);

    const rFw = runSync(floydWarshallAlgorithm, g).result;
    expect(rFw.status).toBe('FOUND');
    const fwPath = reconstructFloydPath(rFw, 1, 4);
    expect(fwPath.ok).toBe(true);
    expect(fwPath.pathVertices).toEqual([1, 2, 3, 4]);
    expect(fwPath.costLabel).toBe('5');
  });

  it('handles A02, A03, A04 negative cycle reachability and destination impact accurately', () => {
    // A02: negative cycle affects target 4
    const a02 = parseGraphInput('4 4\n1 2 1\n2 3 -2\n3 2 1\n3 4 1', {
      directed: true,
      weighted: true,
    }).graph;
    expect(runSync(bellmanFordAlgorithm, a02, { source: 1, target: 4 }).result.status).toBe('NEGATIVE_CYCLE');
    const fw02 = runSync(floydWarshallAlgorithm, a02).result;
    expect(reconstructFloydPath(fw02, 1, 4).ok).toBe(false);
    expect(reconstructFloydPath(fw02, 1, 4).status).toBe('NEGATIVE_CYCLE');

    // A03: negative cycle reachable from 1, does NOT reach target 5
    const a03 = parseGraphInput('5 5\n1 2 1\n2 3 -2\n3 2 1\n1 4 2\n4 5 2', {
      directed: true,
      weighted: true,
    }).graph;
    const bf03 = runSync(bellmanFordAlgorithm, a03, { source: 1, target: 5 }).result;
    expect(bf03.status).toBe('FOUND');
    expect(bf03.totalWeightUnits).toBe(4000);
    const fw03 = runSync(floydWarshallAlgorithm, a03).result;
    expect(reconstructFloydPath(fw03, 1, 5)).toMatchObject({ ok: true, costLabel: '4' });

    // A04: negative cycle at 3-4 unreachable from 1
    const a04 = parseGraphInput('5 4\n1 2 2\n2 5 2\n3 4 -2\n4 3 1', {
      directed: true,
      weighted: true,
    }).graph;
    const bf04 = runSync(bellmanFordAlgorithm, a04, { source: 1, target: 5 }).result;
    expect(bf04.status).toBe('FOUND');
    expect(bf04.totalWeightUnits).toBe(4000);
    expect(bf04.hasNegativeCycle).toBe(false);
    const fw04 = runSync(floydWarshallAlgorithm, a04).result;
    expect(fw04.affectedVertices).toEqual([3, 4]);
    expect(reconstructFloydPath(fw04, 1, 5)).toMatchObject({ ok: true, costLabel: '4' });
  });

  it('handles A15 (undirected negative edge -> negative cycle) and A16 (unreachable)', () => {
    const a15 = parseGraphInput('3 2\n1 2 -1\n2 3 2', { directed: false, weighted: true }).graph;
    expect(runSync(bellmanFordAlgorithm, a15, { source: 1, target: 3 }).result.status).toBe('NEGATIVE_CYCLE');
    const fw15 = runSync(floydWarshallAlgorithm, a15).result;
    expect(reconstructFloydPath(fw15, 1, 3).status).toBe('NEGATIVE_CYCLE');

    const a16 = parseGraphInput('4 2\n1 2 3\n3 4 1', { directed: true, weighted: true }).graph;
    expect(runSync(bellmanFordAlgorithm, a16, { source: 1, target: 4 }).result.status).toBe('UNREACHABLE');
    expect(runSync(dijkstraAlgorithm, a16, { source: 1, target: 4 }).result.status).toBe('UNREACHABLE');
  });

  it('handles A18 fixed-point 0.1 + 0.2 - 0.3 == 0 vs -0.301 accurately', () => {
    const zeroCycle = parseGraphInput('3 3\n1 2 0.1\n2 3 0.2\n3 1 -0.3', {
      directed: true,
      weighted: true,
    }).graph;
    expect(runSync(bellmanFordAlgorithm, zeroCycle, { source: 1 }).result.status).toBe('FOUND');
    expect(runSync(floydWarshallAlgorithm, zeroCycle).result.status).toBe('FOUND');

    const negCycle = parseGraphInput('3 3\n1 2 0.1\n2 3 0.2\n3 1 -0.301', {
      directed: true,
      weighted: true,
    }).graph;
    expect(runSync(bellmanFordAlgorithm, negCycle, { source: 1 }).result.status).toBe('NEGATIVE_CYCLE');
    expect(runSync(floydWarshallAlgorithm, negCycle).result.status).toBe('NEGATIVE_CYCLE');
  });

  it('matches Dijkstra == Bellman-Ford == Floyd-Warshall == BFS(w=1) and F01 across all pairs', () => {
    // Đồ thị không trọng số: BFS == Dijkstra
    const unw = parseGraphInput('5 6\n1 2\n1 3\n2 4\n3 4\n4 5\n2 5', {
      directed: true,
      weighted: false,
    }).graph;
    const rBfs = runSync(bfsAlgorithm, unw, { source: 1, target: 5 }).result;
    const rDijUnw = runSync(dijkstraAlgorithm, unw, { source: 1, target: 5 }).result;
    expect(rDijUnw.totalWeightUnits).toBe(rBfs.hops * 1000);

    // Đồ thị có trọng số dương: Dijkstra == Bellman-Ford == Floyd-Warshall
    const pos = parseGraphInput('5 7\n1 2 2.5\n1 3 1.25\n3 2 1\n2 4 3\n3 4 5.5\n4 5 1\n2 5 7', {
      directed: true,
      weighted: true,
    }).graph;
    const fwPos = runSync(floydWarshallAlgorithm, pos).result;
    for (let s = 1; s <= pos.n; s++) {
      const dRes = runSync(dijkstraAlgorithm, pos, { source: s }).result;
      const bRes = runSync(bellmanFordAlgorithm, pos, { source: s }).result;
      for (let t = 1; t <= pos.n; t++) {
        expect(dRes.distUnits[t]).toBe(bRes.distUnits[t]);
        expect(fwPos.matrix.distUnits[s][t]).toBe(bRes.distUnits[t]);
      }
    }

    // F01: có cạnh âm không chu trình âm -> Floyd == Bellman-Ford cho mọi (s, t)
    const f01 = parseGraphInput('4 5\n1 2 3\n2 3 -2\n1 3 5\n3 4 2\n4 2 4', {
      directed: true,
      weighted: true,
    }).graph;
    const fw01 = runSync(floydWarshallAlgorithm, f01).result;
    expect(fw01.status).toBe('FOUND');
    for (let s = 1; s <= f01.n; s++) {
      const bf = runSync(bellmanFordAlgorithm, f01, { source: s }).result;
      for (let t = 1; t <= f01.n; t++) {
        expect(fw01.matrix.distUnits[s][t]).toBe(bf.distUnits[t]);
      }
    }
  });

  it('uses BigInt safely during Floyd-Warshall negative-cycle amplification and keeps events JSON-serializable', () => {
    // Chuỗi nhiều chu trình âm nối tiếp làm khoảng cách giảm lũy thừa trong lúc chạy
    const lines = ['12 22'];
    for (let i = 1; i <= 11; i++) {
      lines.push(`${i} ${i + 1} -100000`);
      lines.push(`${i + 1} ${i} -100000`);
    }
    const g = parseGraphInput(lines.join('\n'), { directed: true, weighted: true }).graph;
    const { result, events } = runSync(floydWarshallAlgorithm, g);

    expect(result.status).toBe('NEGATIVE_CYCLE');
    expect(() => JSON.stringify(events)).not.toThrow();
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it('returns INVALID from reconstructFloydPath for non-integer, NaN, and string vertex inputs without throwing', () => {
    const g = parseGraphInput('3 2\n1 2 1\n2 3 2', { directed: true, weighted: true }).graph;
    const fw = runSync(floydWarshallAlgorithm, g).result;

    expect(reconstructFloydPath(fw, 1.5, 2)).toMatchObject({ ok: false, status: 'INVALID' });
    expect(reconstructFloydPath(fw, NaN, 2)).toMatchObject({ ok: false, status: 'INVALID' });
    expect(reconstructFloydPath(fw, '1', 1)).toMatchObject({ ok: false, status: 'INVALID' });
    expect(reconstructFloydPath(fw, 1, '3')).toMatchObject({ ok: false, status: 'INVALID' });
  });

  it('completes Floyd-Warshall cleanly on n=120 negative-cycle graph while keeping finite negative-weight DAG paths exact', () => {
    const negLines = ['120 238'];
    for (let i = 1; i <= 119; i++) {
      negLines.push(`${i} ${i + 1} -100000`);
      negLines.push(`${i + 1} ${i} -100000`);
    }
    const gNeg = parseGraphInput(negLines.join('\n'), { directed: true, weighted: true }).graph;
    const t0 = performance.now();
    const itNeg = floydWarshallAlgorithm.run(gNeg, {}, { recordSteps: false });
    let fwNeg;
    while (true) {
      const s = itNeg.next();
      if (s.done) {
        fwNeg = s.value;
        break;
      }
    }
    const elapsedMs = performance.now() - t0;
    expect(fwNeg.status).toBe('NEGATIVE_CYCLE');
    expect(fwNeg.affectedVertices.length).toBe(120);
    expect(elapsedMs).toBeLessThan(200);

    const dagLines = ['5 4'];
    for (let i = 1; i <= 4; i++) {
      dagLines.push(`${i} ${i + 1} -1000000`);
    }
    const gDag = parseGraphInput(dagLines.join('\n'), { directed: true, weighted: true }).graph;
    const itDag = floydWarshallAlgorithm.run(gDag, {}, { recordSteps: false });
    let fwDag;
    while (true) {
      const s = itDag.next();
      if (s.done) {
        fwDag = s.value;
        break;
      }
    }
    expect(fwDag.status).toBe('FOUND');
    expect(fwDag.matrix.distUnits[1][5]).toBe(-4_000_000_000);
    expect(reconstructFloydPath(fwDag, 1, 5)).toMatchObject({
      ok: true,
      status: 'FOUND',
      pathVertices: [1, 2, 3, 4, 5],
      costLabel: '-4000000',
    });
  });
});
