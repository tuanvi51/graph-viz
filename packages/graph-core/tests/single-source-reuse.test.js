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

  it('matches direct bellman_ford and dijkstra outputs when source === target or path > 30 vertices', () => {
    // 1) Bellman-Ford with side-branch negative cycle and source === target = 1
    const negBranch = canonicalizeGraph(
      parseGraphInput('4 4\n1 2 1\n2 3 -2\n3 2 1\n1 4 5', {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullBf = runFast('bellman_ford', negBranch, { source: 1 });
    const directBf = runFast('bellman_ford', negBranch, { source: 1, target: 1 });
    const { visitedVertices: _bfVis, distUnits: _bfDist, ...directBfComparable } = directBf;
    expect(reconstructSingleSourcePath(fullBf, 1)).toEqual(directBfComparable);

    // 2) Dijkstra source === target has no extraNote field and matches direct output
    const pos = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 4\n2 3 6', {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullDij = runFast('dijkstra', pos, { source: 1 });
    const directDij = runFast('dijkstra', pos, { source: 1, target: 1 });
    const { visitedVertices: _dijVis, ...directDijComparable } = directDij;
    const derivedDijSelf = reconstructSingleSourcePath(fullDij, 1);
    expect(derivedDijSelf).toEqual(directDijComparable);
    expect('extraNote' in derivedDijSelf.summaryParams).toBe(false);

    // 3) 35-node path summaryParams.path matches direct bfs/dijkstra (untruncated)
    const edges = [];
    for (let i = 1; i < 35; i++) {
      edges.push(`${i} ${i + 1} 1`);
    }
    const longChain = canonicalizeGraph(
      parseGraphInput(`35 34\n${edges.join('\n')}`, {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullLongBfs = runFast('bfs', longChain, { source: 1 });
    const directLongBfs = runFast('bfs', longChain, { source: 1, target: 35 });
    const derivedLongBfs = reconstructSingleSourcePath(fullLongBfs, 35);
    expect(derivedLongBfs.summaryParams.path).toBe(directLongBfs.summaryParams.path);
    expect(derivedLongBfs.summaryParams.path).not.toContain('...');

    const fullLongDij = runFast('dijkstra', longChain, { source: 1 });
    const directLongDij = runFast('dijkstra', longChain, { source: 1, target: 35 });
    const derivedLongDij = reconstructSingleSourcePath(fullLongDij, 35);
    expect(derivedLongDij.summaryParams.path).toBe(directLongDij.summaryParams.path);
    expect(derivedLongDij.summaryParams.path).not.toContain('...');
  });

  it('preserves bellman_ford cycle metadata on FOUND and UNREACHABLE targets and affectedVertices on source === target without cycle', () => {
    const negWithUnreachable = canonicalizeGraph(
      parseGraphInput('5 4\n1 2 1\n2 3 -2\n3 2 1\n1 4 5', {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullBf = runFast('bellman_ford', negWithUnreachable, { source: 1 });

    // FOUND (source !== target) with side-branch negative cycle
    const directFound = runFast('bellman_ford', negWithUnreachable, { source: 1, target: 4 });
    const derivedFound = reconstructSingleSourcePath(fullBf, 4);
    const { visitedVertices: _fVis, distUnits: _fDist, ...directFoundComparable } = directFound;
    expect(derivedFound).toEqual(directFoundComparable);
    expect(derivedFound.hasNegativeCycle).toBe(true);
    expect(derivedFound.affectedVertices).toEqual(directFound.affectedVertices);
    expect(derivedFound.cycleVertices).toEqual(directFound.cycleVertices);
    expect(derivedFound.cycleEdgeIds).toEqual(directFound.cycleEdgeIds);

    // UNREACHABLE with side-branch negative cycle
    const directUnreach = runFast('bellman_ford', negWithUnreachable, { source: 1, target: 5 });
    const derivedUnreach = reconstructSingleSourcePath(fullBf, 5);
    const { visitedVertices: _uVis, distUnits: _uDist, ...directUnreachComparable } = directUnreach;
    expect(derivedUnreach).toEqual(directUnreachComparable);
    expect(derivedUnreach.hasNegativeCycle).toBe(true);
    expect(derivedUnreach.affectedVertices).toEqual(directUnreach.affectedVertices);
    expect(derivedUnreach.cycleVertices).toEqual(directUnreach.cycleVertices);
    expect(derivedUnreach.cycleEdgeIds).toEqual(directUnreach.cycleEdgeIds);

    // source === target when !hasNegativeCycle still includes affectedVertices: []
    const noNeg = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 4\n2 3 6', {
        directed: true,
        weighted: true,
      }).graph
    );
    const fullNoNeg = runFast('bellman_ford', noNeg, { source: 1 });
    const directSelf = runFast('bellman_ford', noNeg, { source: 1, target: 1 });
    const derivedSelf = reconstructSingleSourcePath(fullNoNeg, 1);
    const { visitedVertices: _sVis, distUnits: _sDist, ...directSelfComparable } = directSelf;
    expect(derivedSelf).toEqual(directSelfComparable);
    expect(derivedSelf.hasNegativeCycle).toBe(false);
    expect(derivedSelf.affectedVertices).toEqual([]);
  });
});
