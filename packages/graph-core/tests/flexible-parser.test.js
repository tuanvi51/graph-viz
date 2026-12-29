import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_REGISTRY,
  generateSampleGraph,
  parseFlexibleGraphInput,
  parseGraphStream,
} from '../src/index.js';

describe('Flexible Graph Input Parser (Client & Server Unified Reader)', () => {
  it('parses freeform string-labeled edge lists without requiring an n m header', () => {
    const res = parseFlexibleGraphInput(
      [
        '# Tuyến đường miền Bắc',
        'HaNoi HaiPhong 120',
        'HaiPhong QuangNinh 60',
      ].join('\n'),
      { directed: true, weighted: true }
    );

    expect(res.ok).toBe(true);
    expect(res.inputFormat).toBe('TXT_EDGE_LIST');
    expect(res.usedHeaderFormat).toBe(false);
    expect(res.hasCustomLabels).toBe(true);
    expect(res.graph.n).toBe(3);
    expect(res.graph.edges).toHaveLength(2);
    expect(res.displayLabels).toEqual({
      1: 'haiphong',
      2: 'hanoi',
      3: 'quangninh',
    });
    expect(res.labelMap).toEqual([null, 'haiphong', 'hanoi', 'quangninh']);
  });

  it.each([
    ['TXT_EDGE_LIST', 'HÀ_NỘI HUẾ\nhà_nội huế\nHuế ĐÀ_NẴNG'],
    ['CSV', 'u,v\nHÀ_NỘI,HUẾ\nhà_nội,huế\nHuế,ĐÀ_NẴNG'],
    ['JSON', JSON.stringify({
      vertices: ['HÀ_NỘI', 'hà_nội', 'CÔ_LẬP', 'cô_lập'],
      edges: [['HÀ_NỘI', 'HUẾ'], ['hà_nội', 'huế'], ['Huế', 'ĐÀ_NẴNG']],
    })],
  ])('maps case variants to the same vertex in %s on both input paths', async (inputFormat, rawInput) => {
    const labelMap = inputFormat === 'JSON'
      ? [null, 'cô_lập', 'huế', 'hà_nội', 'đà_nẵng']
      : [null, 'huế', 'hà_nội', 'đà_nẵng'];
    const options = { directed: true, maxVertices: labelMap.length - 1 };
    const typed = parseFlexibleGraphInput(rawInput, options);
    const uploaded = await parseGraphStream(rawInput, { ...options, inputFormat });
    expect(typed).toMatchObject({ ok: true, labelMap, graph: { n: labelMap.length - 1 } });
    expect(typed.graph.edges).toHaveLength(2);
    expect(uploaded).toMatchObject({ ok: true, labelMap, graphHash: typed.graphHash });
  });

  it('auto-maps 0-indexed integer vertices without a manual zeroIndexed checkbox', () => {
    const res = parseFlexibleGraphInput('0 1 5\n1 2 3', {
      directed: false,
      weighted: true,
    });

    expect(res.ok).toBe(true);
    expect(res.hasCustomLabels).toBe(true);
    expect(res.graph.n).toBe(3);
    expect(res.displayLabels).toEqual({ 1: '0', 2: '1', 3: '2' });
  });

  it('keeps the original vertex IDs when reopening a saved graph with a legacy label map', () => {
    const raw = 'HaNoi HaiPhong\nHanoi HaNoi';
    const saved = parseFlexibleGraphInput(raw, { directed: true, preserveVertexLabelCase: true });
    expect(saved.labelMap).toEqual([null, 'HaNoi', 'HaiPhong', 'Hanoi']);
    expect(saved.canonicalText).toBe('3 2\n1 2\n3 1');
    expect(parseFlexibleGraphInput(raw, { directed: true }).labelMap).toEqual([null, 'haiphong', 'hanoi']);
  });

  it('preserves backward-compatible n m header with isolated vertices while parsing non-matching 2-col lists as freeform edges', () => {
    const withHeader = parseFlexibleGraphInput('4 1\n1 2', {
      directed: false,
      weighted: false,
    });
    expect(withHeader.ok).toBe(true);
    expect(withHeader.usedHeaderFormat).toBe(true);
    expect(withHeader.graph.n).toBe(4);
    expect(withHeader.graph.edges).toHaveLength(1);
    expect(withHeader.hasCustomLabels).toBe(false);
    expect(withHeader.graph.normalizationReport.headerFallbackLine).toBeUndefined();

    const freeform = parseFlexibleGraphInput('3 1\n1 2\n2 3', {
      directed: false,
      weighted: false,
    });
    expect(freeform.ok).toBe(true);
    expect(freeform.usedHeaderFormat).toBe(false);
    expect(freeform.graph.n).toBe(3);
    expect(freeform.graph.edges).toHaveLength(3);

    const outOfRangeHeader = parseFlexibleGraphInput('3 1\n1 5 2', {
      directed: false,
      weighted: true,
    });
    expect(outOfRangeHeader.ok).toBe(false);
    expect(outOfRangeHeader.error.line).toBe(2);
  });

  it('flags suspicious numeric headers only when falling back to an edge list', () => {
    const missingEdge = parseFlexibleGraphInput('# comment\n\n4 2\n1 2');
    expect(missingEdge.graph.normalizationReport.headerFallbackLine).toBe(3);
    expect(missingEdge.graph.edges).toHaveLength(2);

    for (const text of ['0 0', '3 1\n1 5']) {
      const fallback = parseFlexibleGraphInput(text);
      expect(fallback.usedHeaderFormat).toBe(false);
      expect(fallback.graph.normalizationReport.headerFallbackLine).toBe(1);
    }

    for (const text of ['A B\nB C', '4,2\n1,2', '2 4 1\n1 2 1', '4 0']) {
      expect(parseFlexibleGraphInput(text).graph.normalizationReport.headerFallbackLine).toBeUndefined();
    }
  });

  it('tolerates 3-column weighted lines when weighted=false (ignoring negative weights for Dijkstra) and defaults 2-column lines to weight 1 when weighted=true', () => {
    const unweightedFrom3Col = parseFlexibleGraphInput('A B -5\nB C 3', {
      directed: true,
      weighted: false,
    });
    expect(unweightedFrom3Col.ok).toBe(true);
    expect(unweightedFrom3Col.graph.normalizationReport.ignoredWeightCount).toBe(2);
    expect(unweightedFrom3Col.canonicalGraph.hasNegativeEdge).toBe(false);
    expect(unweightedFrom3Col.graph.edges.every((e) => e.weightUnits === 1000)).toBe(true);

    const dijkstraValidation = ALGORITHM_REGISTRY.dijkstra.validate(
      unweightedFrom3Col.canonicalGraph,
      { source: 1, target: 3 }
    );
    expect(dijkstraValidation.ok).toBe(true);

    const weightedFrom2Col = parseFlexibleGraphInput('A B\nB C', {
      directed: true,
      weighted: true,
    });
    expect(weightedFrom2Col.ok).toBe(true);
    expect(weightedFrom2Col.graph.normalizationReport.defaultedWeightCount).toBe(2);
    expect(weightedFrom2Col.graph.edges.every((e) => e.weightUnits === 1000 && e.weightLabel === '1')).toBe(
      true
    );
  });

  it('auto-detects CSV and JSON text and reports inferredDirected / inferredWeighted from JSON', () => {
    const csvRes = parseFlexibleGraphInput('u,v,w\nHN,DN,750\nDN,HCM,900', {
      directed: true,
      weighted: true,
    });
    expect(csvRes.ok).toBe(true);
    expect(csvRes.inputFormat).toBe('CSV');
    expect(csvRes.displayLabels).toEqual({ 1: 'dn', 2: 'hcm', 3: 'hn' });

    const jsonRes = parseFlexibleGraphInput(
      JSON.stringify({
        directed: true,
        weighted: true,
        edges: [{ u: 'S', v: 'T', w: 9 }],
      }),
      { directed: false, weighted: false }
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.inputFormat).toBe('JSON');
    expect(jsonRes.inferredDirected).toBe(true);
    expect(jsonRes.inferredWeighted).toBe(true);
    expect(jsonRes.graph.directed).toBe(true);
    expect(jsonRes.graph.weighted).toBe(true);
    expect(jsonRes.displayLabels).toEqual({ 1: 's', 2: 't' });
  });

  it('supports headerless labeled TXT_EDGE_LIST and flexibleWeights in parseGraphStream for large file uploads', async () => {
    const txtNoHeader = await parseGraphStream('HaNoi HaiPhong 120\nHaiPhong QuangNinh 60', {
      inputFormat: 'TXT_EDGE_LIST',
      directed: true,
      weighted: true,
    });
    expect(txtNoHeader.ok).toBe(true);
    expect(txtNoHeader.canonicalGraph.n).toBe(3);
    expect(txtNoHeader.hasCustomLabels).toBe(true);
    expect(txtNoHeader.labelMap).toEqual([null, 'haiphong', 'hanoi', 'quangninh']);

    const csvFlex = await parseGraphStream('A,B,99\nB,C', {
      inputFormat: 'CSV',
      directed: false,
      weighted: true,
      flexibleWeights: true,
    });
    expect(csvFlex.ok).toBe(true);
    expect(csvFlex.canonicalGraph.edges).toHaveLength(2);

    const jsonFlex = await parseGraphStream(
      JSON.stringify({
        directed: true,
        weighted: true,
        nodes: ['A', 'B', 'CoLap'],
        edges: [
          ['A', 'B', null],
          ['A', 'CoLap'],
        ],
      }),
      {
        inputFormat: 'JSON',
        directed: false,
        weighted: true,
        flexibleWeights: true,
        preferExplicitFlags: true,
      }
    );
    expect(jsonFlex.ok).toBe(true);
    expect(jsonFlex.canonicalGraph.n).toBe(3);
    expect(jsonFlex.canonicalGraph.directed).toBe(false);
    expect(jsonFlex.canonicalGraph.weighted).toBe(true);
    expect(jsonFlex.canonicalGraph.edges).toHaveLength(2);

    const jsonArrayRoot = await parseGraphStream(JSON.stringify([['X', 'Y', 7]]), {
      inputFormat: 'JSON',
      directed: true,
      weighted: true,
      flexibleWeights: true,
    });
    expect(jsonArrayRoot.ok).toBe(true);
    expect(jsonArrayRoot.canonicalGraph.n).toBe(2);
  });

  it('rejects negative self-loops across TXT, CSV, and JSON when weighted=true while allowing non-negative self-loops', async () => {
    const options = { directed: true, weighted: true };
    for (const [inputFormat, rawInput] of [
      ['TXT_EDGE_LIST', 'A a -5\nA B 2'],
      ['CSV', 'A,a,-2\nA,B,2'],
      ['JSON', '{"weighted":true,"edges":[["A","a",-1],["A","B",2]]}'],
    ]) {
      const error = { ok: false, error: { reason: 'Không hỗ trợ cạnh khuyên âm.' } };
      expect(parseFlexibleGraphInput(rawInput, options)).toMatchObject(error);
      expect(await parseGraphStream(rawInput, { ...options, inputFormat })).toMatchObject(error);
    }
    expect(
      parseFlexibleGraphInput('2 2\n1 1 -3\n1 2 4', { directed: true, weighted: true }).ok
    ).toBe(false);

    // Non-negative self-loop is stripped cleanly; when weighted=false negative 3rd col is ignored
    const nonNeg = parseFlexibleGraphInput('A A 0\nA B -3', { directed: true, weighted: true });
    expect(nonNeg.ok).toBe(true);
    expect(nonNeg.graph.normalizationReport.removedLoopCount).toBe(1);

    const unweightedNegLoop = parseFlexibleGraphInput('A A -5\nA B 2', {
      directed: true,
      weighted: false,
    });
    expect(unweightedNegLoop.ok).toBe(true);
  });

  it('handles all exception and boundary inputs cleanly (empty, comments, BOM, token counts, bad weights, limits, CSV/JSON errors, preferExplicitFlags)', () => {
    // Empty & comments-only
    expect(parseFlexibleGraphInput('').ok).toBe(false);
    expect(parseFlexibleGraphInput('   \n  \t ').ok).toBe(false);
    expect(parseFlexibleGraphInput('# chỉ có chú thích\n   # dòng 2').ok).toBe(false);

    // UTF-8 BOM + exact duplicate dedup + parallel multi-edges + positive self-loop
    const bomDedup = parseFlexibleGraphInput(
      '\uFEFFHaNoi HaiPhong 10\nHaNoi HaiPhong 4\nHaNoi HaiPhong 4\nHaNoi HaNoi 2',
      {
        directed: true,
        weighted: true,
      }
    );
    expect(bomDedup.ok).toBe(true);
    expect(bomDedup.graph.edges).toHaveLength(2);
    expect(bomDedup.graph.normalizationReport.droppedCount).toBe(1);
    expect(bomDedup.graph.normalizationReport.removedLoopCount).toBe(1);

    // Invalid token counts (1 token, 4 tokens) with exact line numbers
    const oneTok = parseFlexibleGraphInput('A B\nCO_LE');
    expect(oneTok.ok).toBe(false);
    expect(oneTok.error.line).toBe(2);

    const fourTok = parseFlexibleGraphInput('A B 1 2', { weighted: true });
    expect(fourTok.ok).toBe(false);
    expect(fourTok.error.line).toBe(1);

    // Invalid weights (non-numeric, > 3 decimals, > 1_000_000)
    expect(parseFlexibleGraphInput('A B abc', { weighted: true }).ok).toBe(false);
    expect(parseFlexibleGraphInput('A B abc', { weighted: false }).ok).toBe(false);
    expect(parseFlexibleGraphInput('A B 1.2345', { weighted: true }).ok).toBe(false);
    expect(parseFlexibleGraphInput('A B 1000001', { weighted: true }).ok).toBe(false);

    // Vertex and edge bounds
    const overVerts = Array.from({ length: 10 }, (_, i) => `V${i} V${i + 1}`).join('\n');
    expect(parseFlexibleGraphInput(overVerts, { maxVertices: 5 }).ok).toBe(false);
    expect(parseFlexibleGraphInput(overVerts, { maxVertices: 20, maxEdges: 5 }).ok).toBe(false);

    // CSV exceptions
    expect(parseFlexibleGraphInput('u,v,w').ok).toBe(false);
    expect(parseFlexibleGraphInput('A,,5', { weighted: true }).ok).toBe(false);
    expect(parseFlexibleGraphInput('A,B,5,9', { weighted: true }).ok).toBe(false);

    // JSON exceptions + "nodes" isolated vertex + preferExplicitFlags override
    expect(parseFlexibleGraphInput('{bad json').ok).toBe(false);
    expect(parseFlexibleGraphInput('{"directed":true}').ok).toBe(false);
    expect(parseFlexibleGraphInput('{"edges":[["A",null,5]]}').ok).toBe(false);
    expect(parseFlexibleGraphInput('{"weighted":true,"edges":[["A","B",{}]]}').ok).toBe(false);

    const jsonWithNodes = JSON.stringify({
      directed: true,
      weighted: true,
      nodes: ['A', 'B', 'CoLap'],
      edges: [['A', 'B', 7]],
    });
    const parsedNodes = parseFlexibleGraphInput(jsonWithNodes, {
      directed: false,
      weighted: false,
      preferExplicitFlags: true,
    });
    expect(parsedNodes.ok).toBe(true);
    expect(parsedNodes.graph.n).toBe(3);
    expect(parsedNodes.graph.directed).toBe(false);
    expect(parsedNodes.graph.weighted).toBe(false);
    expect(parsedNodes.displayLabels).toEqual({ 1: 'a', 2: 'b', 3: 'colap' });
  });

  it('generates exact (n, m) graphs for sparse, dense complete K_n, and 0-edge cases using outer directed/weighted flags', () => {
    const completeUndir = generateSampleGraph({
      n: 6,
      m: 15,
      directed: false,
      weighted: true,
      seed: 101,
    });
    expect(completeUndir.n).toBe(6);
    expect(completeUndir.m).toBe(15);
    expect(completeUndir.directed).toBe(false);
    expect(completeUndir.weighted).toBe(true);

    const parsedComplete = parseFlexibleGraphInput(completeUndir.rawInput, {
      directed: false,
      weighted: true,
    });
    expect(parsedComplete.ok).toBe(true);
    expect(parsedComplete.graph.edges).toHaveLength(15);

    const zeroEdge = generateSampleGraph({
      n: 5,
      m: 0,
      directed: true,
      weighted: false,
      seed: 7,
    });
    expect(zeroEdge.n).toBe(5);
    expect(zeroEdge.m).toBe(0);

    const largeExplicit = generateSampleGraph({
      n: 300,
      m: 900,
      directed: true,
      weighted: true,
      seed: 55,
    });
    expect(largeExplicit.n).toBe(300);
    expect(largeExplicit.m).toBe(900);
  });
});
