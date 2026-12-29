import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_REGISTRY,
  assertArrayBufferBudget,
  buildCompactGraph,
  canonicalizeGraph,
  extractPreviewSubgraph,
  formatArtifactOutput,
  generateSampleGraph,
  parseGraphInput,
  parseGraphStream,
  runCompactAlgorithm,
} from '../src/index.js';

async function* linesFromString(text) {
  for (const line of text.split(/\r?\n/)) {
    yield line;
  }
}

describe('Compact Graph CSR & ArrayBuffer Budget', () => {
  it('rejects oversized (n, m) before allocating TypedArrays', () => {
    expect(() => assertArrayBufferBudget(10_000_000, 10_000_000, false)).toThrow(RangeError);
  });

  it('matches standard algorithm execution bit-for-bit on BFS, Dijkstra, and Kruskal', () => {
    const sample = generateSampleGraph({
      type: 'random_dense',
      n: 30,
      directed: false,
      weighted: true,
      seed: 123,
    });
    const canon = canonicalizeGraph(
      parseGraphInput(sample.rawInput, { directed: false, weighted: true }).graph
    );
    const csr = buildCompactGraph(canon);

    for (const [algoId, params] of [
      ['bfs', { source: 1, target: 25 }],
      ['bfs', { source: 1 }],
      ['dijkstra', { source: 1, target: 25 }],
      ['dijkstra', { source: 1 }],
      ['kruskal', {}],
    ]) {
      const it = ALGORITHM_REGISTRY[algoId].run(canon, params, { recordSteps: false });
      let stdRes;
      while (true) {
        const s = it.next();
        if (s.done) {
          stdRes = s.value;
          break;
        }
      }
      const csrRes = runCompactAlgorithm(csr, algoId, params);
      expect(csrRes).toEqual(stdRes);
    }
  });

  it('matches standard BFS and Dijkstra summaryParams identically for graphs with n > 30', () => {
    const edges = [];
    for (let i = 1; i < 35; i++) {
      edges.push(`${i} ${i + 1} 2`);
    }
    const g35 = canonicalizeGraph(
      parseGraphInput(`35 ${edges.length}\n${edges.join('\n')}`, { directed: false, weighted: true }).graph
    );
    const csr35 = buildCompactGraph(g35);

    for (const [algoId, params] of [
      ['bfs', { source: 1 }],
      ['bfs', { source: 1, target: 35 }],
      ['dijkstra', { source: 1, target: 35 }],
    ]) {
      const it = ALGORITHM_REGISTRY[algoId].run(g35, params, { recordSteps: false });
      let stdRes;
      while (true) {
        const s = it.next();
        if (s.done) {
          stdRes = s.value;
          break;
        }
      }
      const csrRes = runCompactAlgorithm(csr35, algoId, params);
      expect(csrRes).toEqual(stdRes);
    }
  });

  it('validates bounds, negative-edge Dijkstra, and directed Kruskal in CompactGraph', () => {
    const gNeg = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 -5\n2 3 4', { directed: true, weighted: true }).graph
    );
    const csrNeg = buildCompactGraph(gNeg);
    expect(csrNeg.hasNegativeEdge).toBe(true);
    expect(() => runCompactAlgorithm(csrNeg, 'dijkstra', { source: 1, target: 2 })).toThrow('err.dijkstra_negative');

    const gDirected = canonicalizeGraph(
      parseGraphInput('3 2\n1 2 1\n2 3 2', { directed: true, weighted: true }).graph
    );
    const csrDirected = buildCompactGraph(gDirected);
    expect(() => runCompactAlgorithm(csrDirected, 'kruskal', {})).toThrow('err.mst_directed');

    expect(() => runCompactAlgorithm(csrDirected, 'bfs', { source: 999 })).toThrow(RangeError);
    expect(() => runCompactAlgorithm(csrDirected, 'bfs', { source: 1, target: 999 })).toThrow(RangeError);
    expect(() => runCompactAlgorithm(csrDirected, 'bfs', { source: 1.5 })).toThrow(RangeError);
    expect(() => runCompactAlgorithm(csrDirected, 'dijkstra', { source: 999 })).toThrow(RangeError);
    expect(() => runCompactAlgorithm(csrDirected, 'dijkstra', { source: 1, target: 0 })).toThrow(RangeError);
  });
});

describe('Streaming Parser, Custom Labels, Multi-format Export & Subgraph Preview', () => {
  it('accepts split JSON tokens and metadata after edges, and rejects incomplete or oversized input', async () => {
    const options = { inputFormat: 'JSON', jsonChunks: true, maxLineLength: 64 };
    const result = await parseGraphStream(['{"edges":[["H', 'N","DN",-2]],\n', '"weighted":true,"directed":true}'], options);
    expect(result.canonicalText).toBe('2 1\n2 1 -2');
    expect(result.labelMap).toEqual([null, 'dn', 'hn']);
    for (const invalid of ['{"edges":[[1,2],]}', '{"edges":[', '{"edges":[[1,2]]}true']) {
      expect((await parseGraphStream([invalid], options)).ok).toBe(false);
    }
    async function* tooLarge() {
      yield '{"edges":[\n';
      yield ' '.repeat(13 * 1024 * 1024);
      yield ' '.repeat(13 * 1024 * 1024);
      throw new Error('read beyond oversized upload');
    }
    expect((await parseGraphStream(tooLarge(), options)).error).toMatchObject({ reason: 'File JSON vượt giới hạn dung lượng' });
  });
  it('rejects lines exceeding MAX_LINE_LENGTH without reading further', async () => {
    const longLine = '1 '.repeat(3000);
    const res = await parseGraphStream(linesFromString(`3 1\n${longLine}`), {
      inputFormat: 'TXT_EDGE_LIST',
      maxLineLength: 128,
    });
    expect(res.ok).toBe(false);
    expect(res.error.line).toBe(2);
  });

  it('parses CSV with string vertex labels, preserves canonical hash, and restores labels in JSON/TXT/CSV export', async () => {
    const csvText = [
      'source,target,weight',
      'HN,DN,750',
      'DN,HCM,900',
      'HN,HCM,1800',
    ].join('\n');

    const parsed = await parseGraphStream(linesFromString(csvText), {
      inputFormat: 'CSV',
      directed: true,
      weighted: true,
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.hasCustomLabels).toBe(true);
    expect(parsed.labelMap).toEqual([null, 'dn', 'hcm', 'hn']);

    const artifact = {
      jobId: 'job-1',
      graphHash: parsed.graphHash,
      requestedAlgorithmId: 'dijkstra',
      resolvedAlgorithmId: 'dijkstra',
      computeTimeMs: 2,
      result: {
        status: 'FOUND',
        pathVertices: [3, 1, 2],
        pathEdgeIds: ['3>1:750000', '1>2:900000'],
        totalWeightLabel: '1650',
      },
    };

    const jsonOut = formatArtifactOutput(artifact, 'json', parsed.labelMap);
    const parsedOut = JSON.parse(jsonOut.content);
    expect(parsedOut.result.pathVerticesLabeled).toEqual(['hn', 'dn', 'hcm']);

    const txtOut = formatArtifactOutput(artifact, 'txt', parsed.labelMap);
    expect(txtOut.content).toContain('PATH: hn -> dn -> hcm');
    expect(txtOut.content).toContain('hn dn 750');

    const csvOut = formatArtifactOutput(artifact, 'csv', parsed.labelMap);
    expect(csvOut.content).toContain('edge,"hn","dn",750');
    expect(csvOut.content).toContain('edge,"dn","hcm",900');
  });

  it('parses JSON and 0-indexed TXT inputs and extracts <= 200 vertex preview subgraph for large graphs', async () => {
    const jsonRes = await parseGraphStream(
      linesFromString(JSON.stringify({ directed: false, weighted: true, edges: [['A', 'B', 3], ['B', 'C', 4]] })),
      { inputFormat: 'JSON' }
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.labelMap).toEqual([null, 'a', 'b', 'c']);

    const txt0 = await parseGraphStream(linesFromString('3 2\n0 1\n1 2'), {
      inputFormat: 'TXT_EDGE_LIST',
      zeroIndexed: true,
      directed: true,
      weighted: false,
    });
    expect(txt0.ok).toBe(true);
    expect(txt0.labelMap).toEqual([null, '0', '1', '2']);

    // 250-vertex path graph -> preview subgraph extracted cleanly
    const large = generateSampleGraph({ type: 'tree', n: 250, weighted: false, seed: 7 });
    const parsedLarge = await parseGraphStream(linesFromString(large.rawInput), {
      inputFormat: 'TXT_EDGE_LIST',
      directed: false,
      weighted: false,
    });
    expect(parsedLarge.ok).toBe(true);

    const preview = extractPreviewSubgraph(
      {
        pathVertices: [1, 50, 250],
        pathEdgeIds: ['1-50', '50-250'],
      },
      parsedLarge.canonicalGraph,
      null,
      200
    );
    expect(preview).toBeTruthy();
    expect(preview.n).toBe(3);
    expect(preview.displayLabels).toEqual({ 1: '1', 2: '50', 3: '250' });
  });

  it('sorts all-non-negative-integer 1..10 labels numerically in CSV/JSON while preserving UTF-16 sort for string labels', async () => {
    const chainEdges = Array.from({ length: 9 }, (_, i) => [i + 1, i + 2]);
    const txtInput = `10 9\n${chainEdges.map(([u, v]) => `${u} ${v}`).join('\n')}`;
    const csvInput = chainEdges.map(([u, v]) => `${u},${v}`).join('\n');
    const jsonInput = JSON.stringify({ edges: chainEdges });

    const txtRes = await parseGraphStream(linesFromString(txtInput), { inputFormat: 'TXT_EDGE_LIST' });
    const csvRes = await parseGraphStream(linesFromString(csvInput), { inputFormat: 'CSV' });
    const jsonRes = await parseGraphStream(linesFromString(jsonInput), { inputFormat: 'JSON' });

    expect(txtRes.ok).toBe(true);
    expect(csvRes.ok).toBe(true);
    expect(jsonRes.ok).toBe(true);

    expect(csvRes.hasCustomLabels).toBe(false);
    expect(csvRes.labelMap).toBeNull();
    expect(csvRes.graphHash).toBe(txtRes.graphHash);

    expect(jsonRes.hasCustomLabels).toBe(false);
    expect(jsonRes.labelMap).toBeNull();
    expect(jsonRes.graphHash).toBe(txtRes.graphHash);

    const bfsRes = runCompactAlgorithm(buildCompactGraph(csvRes.canonicalGraph), 'bfs', { source: 2, target: 10 });
    expect(bfsRes.status).toBe('FOUND');
    expect(bfsRes.hops).toBe(8);

    const strCsv = await parseGraphStream('HN,DN\nDN,HCM', { inputFormat: 'CSV' });
    expect(strCsv.ok).toBe(true);
    expect(strCsv.labelMap).toEqual([null, 'dn', 'hcm', 'hn']);
  });

  it('parses minified single-line JSON > 4096 chars, UTF-8 BOM across formats, and plain string inputs', async () => {
    const manyEdges = Array.from({ length: 450 }, (_, i) => [i + 1, i + 2]);
    const minifiedJson = JSON.stringify({ edges: manyEdges });
    expect(minifiedJson.length).toBeGreaterThan(4096);

    const minRes = await parseGraphStream([minifiedJson], { inputFormat: 'JSON', jsonChunks: true });
    expect(minRes.ok).toBe(true);
    expect(minRes.canonicalGraph.n).toBe(451);

    expect((await parseGraphStream(['\uFEFF{"edges":[[1,2]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(true);
    expect((await parseGraphStream(linesFromString('\uFEFF2 1\n1 2'), { inputFormat: 'TXT_EDGE_LIST' })).ok).toBe(true);
    expect((await parseGraphStream(linesFromString('\uFEFFu,v\n1,2'), { inputFormat: 'CSV' })).ok).toBe(true);

    const txtStr = await parseGraphStream('2 1\n1 2', { inputFormat: 'TXT_EDGE_LIST' });
    const csvStr = await parseGraphStream('1,2', { inputFormat: 'CSV' });
    const jsonStr = await parseGraphStream('{"edges":[[1,2]]}', { inputFormat: 'JSON' });
    expect(txtStr.ok).toBe(true);
    expect(csvStr.ok).toBe(true);
    expect(jsonStr.ok).toBe(true);
    expect(csvStr.graphHash).toBe(txtStr.graphHash);
    expect(jsonStr.graphHash).toBe(txtStr.graphHash);
  });

  it('rejects 3-column unweighted CSV, empty/object JSON vertex labels, and array/object JSON weights', async () => {
    expect((await parseGraphStream(linesFromString('1,2,999'), { inputFormat: 'CSV', weighted: false })).ok).toBe(false);
    expect((await parseGraphStream(['{"edges":[["","B"]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
    expect((await parseGraphStream(['{"edges":[[{},"C"]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
    expect((await parseGraphStream(['{"vertices":["","B"],"edges":[["A","B"]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
    expect((await parseGraphStream(['{"vertices":[{},"C"],"edges":[["A","C"]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
    expect((await parseGraphStream(['{"weighted":true,"edges":[[1,2,[2]]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
    expect((await parseGraphStream(['{"edges":[[1,2,[2]]]}'], { inputFormat: 'JSON', jsonChunks: true })).ok).toBe(false);
  });

  it('escapes quotes in CSV export and omits Bellman-Ford UNREACHABLE side-branch cycles in TXT/CSV', () => {
    const labelMap = [null, 'A"1', 'B"2'];
    const foundArtifact = {
      jobId: 'job-quote',
      graphHash: 'h1',
      requestedAlgorithmId: 'dijkstra',
      resolvedAlgorithmId: 'dijkstra',
      computeTimeMs: 1,
      result: {
        status: 'FOUND',
        pathVertices: [1, 2],
        pathEdgeIds: ['1>2:1000'],
      },
    };
    const foundCsv = formatArtifactOutput(foundArtifact, 'csv', labelMap).content;
    expect(foundCsv).toContain('edge,"A""1","B""2",1');

    const visitArtifact = {
      ...foundArtifact,
      result: { status: 'FOUND', order: [1] },
    };
    const visitCsv = formatArtifactOutput(visitArtifact, 'csv', labelMap).content;
    expect(visitCsv).toContain('visit,1,"A""1",');

    const unreachableBfArtifact = {
      jobId: 'job-bf-unreach',
      graphHash: 'h2',
      requestedAlgorithmId: 'bellman_ford',
      resolvedAlgorithmId: 'bellman_ford',
      computeTimeMs: 3,
      result: {
        status: 'UNREACHABLE',
        hasNegativeCycle: true,
        affectedVertices: [2, 3],
        cycleVertices: [2, 3, 2],
        cycleEdgeIds: ['2>3:-1000', '3>2:-1000'],
        visitedVertices: [1],
      },
    };
    const bfTxt = formatArtifactOutput(unreachableBfArtifact, 'txt').content;
    expect(bfTxt).toContain('# Status: UNREACHABLE');
    expect(bfTxt).not.toContain('PATH:');
    expect(bfTxt).not.toContain('EDGES');
    expect(bfTxt).toContain('VERTICES (1): 1');

    const bfCsv = formatArtifactOutput(unreachableBfArtifact, 'csv').content;
    expect(bfCsv).not.toContain('edge,');
    expect(bfCsv).toContain('visit,1,"1",');
  });

  it('respects maxVertices vertex budget when adding edges in extractPreviewSubgraph', async () => {
    const large = generateSampleGraph({ type: 'tree', n: 250, weighted: true, seed: 11 });
    const parsedLarge = await parseGraphStream(linesFromString(large.rawInput), {
      inputFormat: 'TXT_EDGE_LIST',
      directed: false,
      weighted: true,
    });
    expect(parsedLarge.ok).toBe(true);

    const preview = extractPreviewSubgraph(
      {
        treeVertices: [1, 2, 3, 4],
        treeEdgeIds: ['1-2:1000', '3-4:1000', '5-6:1000'],
      },
      parsedLarge.canonicalGraph,
      null,
      5
    );
    expect(preview).not.toBeNull();
    expect(preview.n).toBe(4);
    expect(preview.edgeCount).toBe(2);
  });

  it('returns null from extractPreviewSubgraph when bellman_ford returns UNREACHABLE with side-branch negative cycle on large graph', async () => {
    const large = generateSampleGraph({ type: 'tree', n: 250, weighted: true, seed: 13 });
    const parsedLarge = await parseGraphStream(linesFromString(large.rawInput), {
      inputFormat: 'TXT_EDGE_LIST',
      directed: true,
      weighted: true,
    });
    expect(parsedLarge.ok).toBe(true);

    const preview = extractPreviewSubgraph(
      {
        status: 'UNREACHABLE',
        algorithmId: 'bellman_ford',
        hasNegativeCycle: true,
        affectedVertices: [2, 3],
        cycleVertices: [2, 3, 2],
        cycleEdgeIds: ['2>3:-1000', '3>2:-1000'],
      },
      parsedLarge.canonicalGraph,
      null,
      200
    );
    expect(preview).toBeNull();
  });

  it('extracts a connected 200-vertex subtree for Kruskal MST and BFS/DFS/Dijkstra parentTree previews, and returns null on NO_SOLUTION', async () => {
    const runAlgo = (algo, graph, params) => {
      const it = algo.run(graph, params, { recordSteps: false });
      while (true) {
        const s = it.next();
        if (s.done) return s.value;
      }
    };

    // 1. Connected 300-vertex weighted graph where Kruskal picks 100 disjoint light pairs across 1..300 first
    const kruskalEdges = [];
    for (let i = 1; i <= 100; i++) {
      kruskalEdges.push(`${i} ${i + 200} 1`);
    }
    for (let i = 1; i < 300; i++) {
      kruskalEdges.push(`${i} ${i + 1} 50`);
    }
    const parsedUndir = await parseGraphStream(
      linesFromString(`300 ${kruskalEdges.length}\n${kruskalEdges.join('\n')}`),
      {
        inputFormat: 'TXT_EDGE_LIST',
        directed: false,
        weighted: true,
      }
    );
    expect(parsedUndir.ok).toBe(true);
    const kruskalRes = runAlgo(ALGORITHM_REGISTRY.kruskal, parsedUndir.canonicalGraph, {});
    const kruskalPreview = extractPreviewSubgraph(kruskalRes, parsedUndir.canonicalGraph, null, 200);
    expect(kruskalPreview).not.toBeNull();
    expect(kruskalPreview.n).toBe(200);
    expect(kruskalPreview.edgeCount).toBe(199);

    // 2. Directed 250-vertex DAG: BFS, Dijkstra, and DFS (traversal, no target) produce connected 200-vertex/199-edge tree previews
    const dagLines = ['250 249'];
    for (let i = 1; i < 250; i++) {
      dagLines.push(`${i} ${i + 1} ${(i % 7) + 1}`);
    }
    const parsedDag = await parseGraphStream(linesFromString(dagLines.join('\n')), {
      inputFormat: 'TXT_EDGE_LIST',
      directed: true,
      weighted: true,
    });
    expect(parsedDag.ok).toBe(true);

    for (const [algoId, params] of [
      ['bfs', { source: 1 }],
      ['dijkstra', { source: 1 }],
      ['dfs', { dfsMode: 'traversal', source: 1 }],
    ]) {
      const res = runAlgo(ALGORITHM_REGISTRY[algoId], parsedDag.canonicalGraph, params);
      const preview = extractPreviewSubgraph(res, parsedDag.canonicalGraph, null, 200);
      expect(preview, `${algoId} preview should not be null`).not.toBeNull();
      expect(preview.n, `${algoId} preview vertices`).toBe(200);
      expect(preview.edgeCount, `${algoId} preview edges`).toBe(199);
    }

    // 3. DFS cycle NO_SOLUTION returns null instead of 200-vertex 0-edge dot grid
    const noCycleRes = runAlgo(ALGORITHM_REGISTRY.dfs, parsedDag.canonicalGraph, { dfsMode: 'cycle' });
    expect(noCycleRes.status).toBe('NO_SOLUTION');
    expect(extractPreviewSubgraph(noCycleRes, parsedDag.canonicalGraph, null, 200)).toBeNull();
  });
});
