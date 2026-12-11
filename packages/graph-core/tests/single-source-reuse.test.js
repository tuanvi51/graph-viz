import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_REGISTRY,
  canonicalizeGraph,
  parseGraphInput,
  reconstructSingleSourcePath,
} from '../src/index.js';

function runFast(algoId, canon, params) {
  const it = ALGORITHM_REGISTRY[algoId].run(canon, params, { recordSteps: false });
  while (true) {
    const s = it.next();
    if (s.done) return s.value;
  }
}

describe('Single-Source Path Reconstruction (from full source tree)', () => {
  it('reconstructs paths identically to direct target runs for BFS, Dijkstra, and Bellman-Ford (and refuses early-exit runs)', () => {
    const pos = canonicalizeGraph(
      parseGraphInput('5 6\n1 2 2\n1 3 5\n2 3 1\n2 4 4\n3 4 1\n4 5 2', {
        directed: true,
        weighted: true,
      }).graph
    );

    // 1) Early-exit run (has target) has NO parentTree -> reconstructSingleSourcePath returns null
    const earlyDij = runFast('dijkstra', pos, { source: 1, target: 3 });
    expect(earlyDij.parentTree).toBeUndefined();
    expect(reconstructSingleSourcePath(earlyDij, 5)).toBeNull();

    // 2) Full source tree run (target omitted) -> reconstructs every target accurately
    const fullDij = runFast('dijkstra', pos, { source: 1 });
    expect(fullDij.parentTree).toBeDefined();
    for (let t = 1; t <= 5; t++) {
      const derived = reconstructSingleSourcePath(fullDij, t);
      const direct = runFast('dijkstra', pos, { source: 1, target: t });
      expect(derived.status).toBe(direct.status);
      expect(derived.pathVertices).toEqual(direct.pathVertices);
      expect(derived.pathEdgeIds).toEqual(direct.pathEdgeIds);
      expect(derived.totalWeightUnits).toBe(direct.totalWeightUnits);
    }

    const fullBfs = runFast('bfs', pos, { source: 1 });
    for (let t = 1; t <= 5; t++) {
      const derived = reconstructSingleSourcePath(fullBfs, t);
      const direct = runFast('bfs', pos, { source: 1, target: t });
      expect(derived.status).toBe(direct.status);
      expect(derived.pathVertices).toEqual(direct.pathVertices);
      expect(derived.hops).toBe(direct.hops);
    }

    const neg = canonicalizeGraph(
      parseGraphInput('5 5\n1 2 1\n2 3 -2\n3 2 1\n1 4 2\n4 5 3', {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullBf = runFast('bellman_ford', neg, { source: 1 });
    expect(reconstructSingleSourcePath(fullBf, 5)).toMatchObject({
      status: 'FOUND',
      pathVertices: [1, 4, 5],
      totalWeightUnits: 5000,
    });
    expect(reconstructSingleSourcePath(fullBf, 3)).toMatchObject({
      status: 'NEGATIVE_CYCLE',
    });
  });
});
