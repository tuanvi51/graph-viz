import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildCacheKey,
  canonicalizeGraph,
  computeGraphHash,
  parseGraphInput,
  serializeCanonicalGraph,
  sha256Hex,
} from '../src/index.js';

describe('sha256Hex & canonicalizer', () => {
  it('matches Node crypto SHA-256 on empty, ASCII, and UTF-8 inputs', () => {
    for (const sample of ['', 'abc', 'v1|D1|W1|N:4|E:1,2,1000', 'đồ thị có dấu tiếng Việt']) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(sha256Hex(sample)).toBe(expected);
    }
  });

  it('produces identical canonical graph and graphHash despite whitespace, comments, flipped undirected edges, and decimal formatting', () => {
    const inputA = [
      '# header',
      '4 5',
      '2 1 1.500',
      '3 2 -0',
      '1 2 2.5',
      '4 4 9', // self-loop -> ignored
      '1 2 1.5', // duplicate -> ignored
    ].join('\n');

    const inputB = [
      '  4   5  ',
      '',
      '1   2   2.50',
      '2 1 1.5',
      '# comment inside',
      '2 3 0.000',
      '4 4 1',
      '1 2 1.500',
    ].join('\r\n');

    const parsedA = parseGraphInput(inputA, { directed: false, weighted: true });
    const parsedB = parseGraphInput(inputB, { directed: false, weighted: true });
    expect(parsedA.ok).toBe(true);
    expect(parsedB.ok).toBe(true);

    const canonA = canonicalizeGraph(parsedA.graph);
    const canonB = canonicalizeGraph(parsedB.graph);

    expect(canonA).toEqual(canonB);
    expect(canonA.edges.every((e) => !e.id.startsWith('e_') && e.sourceLine === undefined)).toBe(true);
    expect(computeGraphHash(parsedA.graph)).toBe(computeGraphHash(parsedB.graph));
    expect(serializeCanonicalGraph(canonA)).toBe(serializeCanonicalGraph(canonB));
  });

  it('distinguishes directed orientation, isolated vertices, and parallel weighted edges in graphHash', () => {
    const g3 = parseGraphInput('3 1\n1 2', { directed: false, weighted: false }).graph;
    const g4 = parseGraphInput('4 1\n1 2', { directed: false, weighted: false }).graph;
    expect(computeGraphHash(g3)).not.toBe(computeGraphHash(g4));

    const dirA = parseGraphInput('2 1\n1 2', { directed: true, weighted: false }).graph;
    const dirB = parseGraphInput('2 1\n2 1', { directed: true, weighted: false }).graph;
    expect(computeGraphHash(dirA)).not.toBe(computeGraphHash(dirB));

    const par = parseGraphInput('2 2\n1 2 3\n1 2 5', { directed: false, weighted: true }).graph;
    expect(canonicalizeGraph(par).edges).toHaveLength(2);
  });
});

describe('buildCacheKey', () => {
  it('resolves auto_sp to dijkstra/bfs/bellman_ford consistently and respects scope & algoVersion', () => {
    const posWeighted = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 2\n2 3 3', { directed: true, weighted: true }).graph
    );
    const posHash = computeGraphHash(posWeighted);

    const kAuto = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'auto_sp',
      graphMeta: posWeighted,
      params: { source: '1', target: 3, fastMode: true },
    });
    const kDij = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'dijkstra',
      graphMeta: posWeighted,
      params: { source: 1, target: '3', fastMode: false },
    });
    expect(kAuto.resolvedAlgorithmId).toBe('dijkstra');
    expect(kAuto.cacheKey).toBe(kDij.cacheKey);

    // Unweighted -> auto_sp resolves to bfs
    const unw = canonicalizeGraph(
      parseGraphInput('3 2\n1 2\n2 3', { directed: false, weighted: false }).graph
    );
    const unwHash = computeGraphHash(unw);
    const kUnwAuto = buildCacheKey({
      graphHash: unwHash,
      requestedAlgorithmId: 'auto_sp',
      graphMeta: unw,
      params: { source: 1, target: 3 },
    });
    const kBfs = buildCacheKey({
      graphHash: unwHash,
      requestedAlgorithmId: 'bfs',
      graphMeta: unw,
      params: { source: 1, target: 3 },
    });
    expect(kUnwAuto.resolvedAlgorithmId).toBe('bfs');
    expect(kUnwAuto.cacheKey).toBe(kBfs.cacheKey);

    // Negative edge -> auto_sp resolves to bellman_ford
    const neg = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 -2\n2 3 5', { directed: true, weighted: true }).graph
    );
    const negHash = computeGraphHash(neg);
    const kNegAuto = buildCacheKey({
      graphHash: negHash,
      requestedAlgorithmId: 'auto_sp',
      graphMeta: neg,
      params: { source: 1, target: 3 },
    });
    const kBf = buildCacheKey({
      graphHash: negHash,
      requestedAlgorithmId: 'bellman_ford',
      graphMeta: neg,
      params: { source: 1, target: 3 },
    });
    expect(kNegAuto.resolvedAlgorithmId).toBe('bellman_ford');
    expect(kNegAuto.cacheKey).toBe(kBf.cacheKey);

    // PRIVATE scope isolates different owners and requires ownerUserId
    const privA = buildCacheKey({
      scope: 'PRIVATE',
      ownerUserId: 'user-a',
      graphHash: posHash,
      requestedAlgorithmId: 'dijkstra',
      graphMeta: posWeighted,
      params: { source: 1, target: 3 },
    });
    const privB = buildCacheKey({
      scope: 'PRIVATE',
      ownerUserId: 'user-b',
      graphHash: posHash,
      requestedAlgorithmId: 'dijkstra',
      graphMeta: posWeighted,
      params: { source: 1, target: 3 },
    });
    expect(privA.cacheKey).not.toBe(privB.cacheKey);
    expect(privA.cacheKey).not.toBe(kDij.cacheKey);
    expect(() =>
      buildCacheKey({
        scope: 'PRIVATE',
        graphHash: posHash,
        requestedAlgorithmId: 'dijkstra',
        graphMeta: posWeighted,
      })
    ).toThrow();

    // Bumping algoVersion invalidates cacheKey
    const bumped = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'dijkstra',
      graphMeta: posWeighted,
      params: { source: 1, target: 3 },
      algoVersions: { dijkstra: kDij.algoVersion + 1 },
    });
    expect(bumped.cacheKey).not.toBe(kDij.cacheKey);

    // DFS cycle distinguishes whole-graph (no source) vs specific source vertex
    const kDfsAll = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'dfs',
      graphMeta: posWeighted,
      params: { dfsMode: 'cycle' },
    });
    const kDfsFrom1 = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'dfs',
      graphMeta: posWeighted,
      params: { dfsMode: 'cycle', source: 1 },
    });
    const kDfsFrom2 = buildCacheKey({
      graphHash: posHash,
      requestedAlgorithmId: 'dfs',
      graphMeta: posWeighted,
      params: { dfsMode: 'cycle', source: 2 },
    });
    expect(kDfsAll.normalizedParams).toEqual({ dfsMode: 'cycle' });
    expect(kDfsFrom1.normalizedParams).toEqual({ dfsMode: 'cycle', source: 1 });
    expect(kDfsAll.cacheKey).not.toBe(kDfsFrom1.cacheKey);
    expect(kDfsFrom1.cacheKey).not.toBe(kDfsFrom2.cacheKey);
  });

  it('normalizes prim empty source, rejects dfs 0 vertices, and enforces shared jobParamsSchema bounds', async () => {
    const { primAlgorithm, dfsAlgorithm, canonicalizeGraph, parseGraphInput } = await import('../src/index.js');
    const { jobParamsSchema, pairQuerySchema } = await import('@prj/shared');

    const gUndir = canonicalizeGraph(parseGraphInput('3 2\n1 2 5\n2 3 7', { directed: false, weighted: true }).graph);
    expect(primAlgorithm.validate(gUndir, { source: '' }).ok).toBe(true);
    const primRes = (() => {
      const it = primAlgorithm.run(gUndir, { source: '' }, { recordSteps: false });
      while (true) { const s = it.next(); if (s.done) return s.value; }
    })();
    expect(primRes.treeCount).toBe(1);
    expect(primRes.treeVertices).toEqual([1, 2, 3]);
    expect(primRes.params.source).toBe(1);

    expect(dfsAlgorithm.validate(gUndir, { target: 0 }).ok).toBe(false);
    expect(dfsAlgorithm.validate(gUndir, { source: 0, target: 0 }).ok).toBe(false);

    expect(jobParamsSchema.parse({ source: '', target: '' })).toEqual({});
    expect(jobParamsSchema.parse({ source: null, target: undefined })).toEqual({});
    expect(jobParamsSchema.parse({ source: ' 2 ', target: 3 })).toEqual({ source: 2, target: 3 });
    expect(jobParamsSchema.safeParse({ source: true }).success).toBe(false);
    expect(jobParamsSchema.safeParse({ target: [2] }).success).toBe(false);
    expect(jobParamsSchema.safeParse({ source: { v: 1 } }).success).toBe(false);
    expect(jobParamsSchema.parse({ source: '1.5' })).toEqual({ source: '1.5' });
    expect(jobParamsSchema.safeParse({ source: 1.5 }).success).toBe(false);
    expect(jobParamsSchema.safeParse({ source: 1e25 }).success).toBe(false);
    expect(jobParamsSchema.safeParse({ source: 100001 }).success).toBe(false);
    expect(pairQuerySchema.safeParse({ u: 1, v: 1001 }).success).toBe(false);
    expect(pairQuerySchema.safeParse({ u: true, v: 2 }).success).toBe(false);
    expect(pairQuerySchema.parse({ u: '1', v: '1000' })).toEqual({ u: 1, v: 1000 });
  });
});
