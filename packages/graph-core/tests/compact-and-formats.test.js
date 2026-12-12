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
});

describe('Streaming Parser, Custom Labels, Multi-format Export & Subgraph Preview', () => {
  it('accepts split JSON tokens and metadata after edges, and rejects incomplete or oversized input', async () => {
    const options = { inputFormat: 'JSON', jsonChunks: true, maxLineLength: 64 };
    const result = await parseGraphStream(['{"edges":[["H', 'N","DN",-2]],\n', '"weighted":true,"directed":true}'], options);
    expect(result.canonicalText).toBe('2 1\n2 1 -2');
    expect(result.labelMap).toEqual([null, 'DN', 'HN']);
    for (const invalid of ['{"edges":[[1,2],]}', '{"edges":[', '{"edges":[[1,2]]}true']) {
      expect((await parseGraphStream([invalid], options)).ok).toBe(false);
    }
    async function* tooLong() {
      yield '{"edges":[\n';
      yield ' '.repeat(65);
      throw new Error('read beyond oversized line');
    }
    expect((await parseGraphStream(tooLong(), options)).error).toMatchObject({ line: 2, reason: 'Dòng JSON vượt giới hạn độ dài' });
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
    // Sorted alphabetically: DN -> 1, HCM -> 2, HN -> 3
    expect(parsed.labelMap).toEqual([null, 'DN', 'HCM', 'HN']);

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
    expect(parsedOut.result.pathVerticesLabeled).toEqual(['HN', 'DN', 'HCM']);

    const txtOut = formatArtifactOutput(artifact, 'txt', parsed.labelMap);
    expect(txtOut.content).toContain('PATH: HN -> DN -> HCM');
    expect(txtOut.content).toContain('HN DN 750');

    const csvOut = formatArtifactOutput(artifact, 'csv', parsed.labelMap);
    expect(csvOut.content).toContain('edge,"HN","DN",750');
    expect(csvOut.content).toContain('edge,"DN","HCM",900');
  });

  it('parses JSON and 0-indexed TXT inputs and extracts <= 200 vertex preview subgraph for large graphs', async () => {
    const jsonRes = await parseGraphStream(
      linesFromString(JSON.stringify({ directed: false, weighted: true, edges: [['A', 'B', 3], ['B', 'C', 4]] })),
      { inputFormat: 'JSON' }
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.labelMap).toEqual([null, 'A', 'B', 'C']);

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
});
