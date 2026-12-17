import { describe, expect, it, vi, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildEffectiveAlgoParams,
  clampParamsToGraph,
  formatMessageParams,
  formatVertexLabel,
  resolveVertexInput,
} from '../src/utils/vertexLabels.js';
import ControlPanel from '../src/components/ControlPanel.jsx';
import ResultPanel from '../src/components/ResultPanel.jsx';
import FloydMatrix from '../src/components/FloydMatrix.jsx';
import LargeJobPanel from '../src/components/LargeJobPanel.jsx';
import CompareAlgorithmsModal from '../src/components/CompareAlgorithmsModal.jsx';
import AuthModal from '../src/components/AuthModal.jsx';
import GraphGeneratorModal from '../src/components/GraphGeneratorModal.jsx';
import SavedGraphsDrawer from '../src/components/SavedGraphsDrawer.jsx';
import JobHistoryDrawer from '../src/components/JobHistoryDrawer.jsx';
import GraphCanvas from '../src/components/GraphCanvas.jsx';
import PlayerBar from '../src/components/PlayerBar.jsx';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('vertexLabels helpers', () => {
  it('resolves strict integer 1..n when displayLabels is absent and exact label match when present', () => {
    expect(resolveVertexInput('1.5', 4, null).ok).toBe(false);
    expect(resolveVertexInput('', 4, null).ok).toBe(false);
    expect(resolveVertexInput(NaN, 4, null).ok).toBe(false);
    expect(resolveVertexInput('0', 4, null).ok).toBe(false);
    expect(resolveVertexInput('5', 4, null).ok).toBe(false);
    expect(resolveVertexInput(' 2 ', 4, null)).toEqual({ ok: true, id: 2 });

    expect(
      resolveVertexInput('198', 4, { 1: '198', 2: '199', 3: '200', 4: '201' })
    ).toEqual({ ok: true, id: 1 });
    expect(
      resolveVertexInput('1', 4, { 1: '198', 2: '199', 3: '200', 4: '201' }).ok
    ).toBe(false);
    expect(resolveVertexInput('0', 3, { 1: '0', 2: '1', 3: '2' })).toEqual({ ok: true, id: 1 });
  });

  it('clamps out-of-range params when graph size shrinks', () => {
    expect(clampParamsToGraph({ source: 1, target: 5, dfsMode: 'cycle' }, 3)).toEqual({
      source: 1,
      target: '',
      dfsMode: 'cycle',
    });
    expect(clampParamsToGraph({ source: 5, target: 2, dfsMode: 'path' }, 3)).toEqual({
      source: 1,
      target: 2,
      dfsMode: 'path',
    });
  });

  it('sanitizes algorithm-scoped params and shifts zeroIndexed numeric values without shifting empty target', () => {
    expect(buildEffectiveAlgoParams('kruskal', { source: 1, target: 5, dfsMode: 'cycle' })).toEqual({});
    expect(buildEffectiveAlgoParams('floyd_warshall', { source: 1, target: 5, dfsMode: 'path' })).toEqual({});
    expect(buildEffectiveAlgoParams('prim', { source: '0', target: '2' }, { zeroIndexed: true })).toEqual({
      source: 1,
    });
    expect(buildEffectiveAlgoParams('hamilton', { source: 2, target: 3 })).toEqual({ source: 2 });

    const dijkstraNoTarget = buildEffectiveAlgoParams(
      'dijkstra',
      { source: '0', target: '' },
      { zeroIndexed: true }
    );
    expect(dijkstraNoTarget).toEqual({ source: 1 });
    expect('target' in dijkstraNoTarget).toBe(false);

    expect(
      buildEffectiveAlgoParams('dijkstra', { source: '0', target: '2' }, { zeroIndexed: true })
    ).toEqual({ source: 1, target: 3 });

    expect(buildEffectiveAlgoParams('dfs', { source: 1, target: 5, dfsMode: 'cycle' })).toEqual({
      dfsMode: 'cycle',
    });
    expect(buildEffectiveAlgoParams('dfs', { source: 2, target: 5, dfsMode: 'traversal' })).toEqual({
      dfsMode: 'traversal',
      source: 2,
    });
    expect(buildEffectiveAlgoParams('dfs', { source: 1, target: 4 })).toEqual({
      dfsMode: 'path',
      source: 1,
      target: 4,
    });
  });

  it('formats vertex labels and message params consistently', () => {
    const labels = { 1: 'HN', 2: 'DN', 3: 'HCM' };
    expect(formatVertexLabel(2, labels)).toBe('DN');
    expect(formatVertexLabel(2, null)).toBe('2');
    expect(
      formatMessageParams({ source: 1, target: 3, path: '1 → 2 → 3' }, labels)
    ).toEqual({
      source: 'HN',
      target: 'HCM',
      path: 'HN → DN → HCM',
    });
  });
});

describe('UI components displayLabels & validation', () => {
  it('renders labeled vertex selectors in ControlPanel when displayLabels is provided', () => {
    const html = renderToStaticMarkup(
      React.createElement(ControlPanel, {
        rawInput: '2 1\n1 2',
        onRawInputChange: () => {},
        directed: true,
        onDirectedChange: () => {},
        weighted: false,
        onWeightedChange: () => {},
        parseError: null,
        graph: { n: 2, rawInput: '2 1\n1 2', directed: true, weighted: false, edges: [] },
        displayLabels: { 1: 'HN', 2: 'HCM' },
        onUseExample: () => {},
        onOpenGenerator: () => {},
        onOpenCompare: () => {},
        onOpenLargeUpload: () => {},
        onApplyInput: () => {},
        algorithmId: 'bfs',
        onAlgorithmChange: () => {},
        params: { source: 1, target: 2, dfsMode: 'cycle' },
        onParamsChange: () => {},
        onRunSimulation: () => {},
        onRunFast: () => {},
        onRunServer: () => {},
        isRunning: false,
        user: null,
      })
    );
    expect(html).toContain('<option value="1" selected="">HN</option>');
    expect(html).toContain('<option value="2">HCM</option>');
  });

  it('formats ResultPanel and FloydMatrix headers with displayLabels and renders explicit INVALID message', () => {
    const graph = { n: 2, displayLabels: { 1: '198', 2: '199' } };
    const result = {
      algorithmId: 'floyd_warshall',
      status: 'FOUND',
      pathVertices: [1, 2],
      matrix: {
        n: 2,
        cellStatus: [[], [null, 'FOUND', 'FOUND'], [null, 'UNREACHABLE', 'FOUND']],
        distUnits: [[], [null, 0, 5000], [null, null, 0]],
      },
    };
    const html = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'FOUND',
        graph,
        result,
        simState: {
          n: 2,
          queue: [1, 2],
          dist: { 1: '0', 2: '5' },
          prev: { 1: undefined, 2: '1' },
          textKey: 'fw.pivot',
          textParams: { k: 1, n: 2 },
        },
        isSimulating: false,
        floydPairInfo: { u: 1, v: 99, ok: false, status: 'INVALID' },
        onSelectFloydPair: () => {},
        historyTruncated: false,
        reduceMotion: false,
        onToggleReduceMotion: () => {},
      })
    );
    expect(html).toContain('198 → 199');
    expect(html).toContain('<th>198</th>');
    expect(html).toContain('<th>199</th>');
    expect(html).toContain('không hợp lệ');
    expect(html).not.toContain('Không có đường đi.');
  });

  it('supports auto_sp and per-algorithm params in comparison.worker', async () => {
    const postMessage = vi.fn();
    vi.stubGlobal('self', { postMessage });
    await import('../src/engine/comparison.worker.js');
    const graph = {
      n: 3,
      directed: true,
      weighted: true,
      edges: [
        { id: 'e1', u: 1, v: 2, weightUnits: 2000, weightLabel: '2' },
        { id: 'e2', u: 2, v: 3, weightUnits: 3000, weightLabel: '3' },
      ],
    };
    self.onmessage({
      data: {
        graph,
        params: { source: 1, target: 3 },
        paramsA: { source: 1, target: 3 },
        paramsB: {},
        algoA: 'auto_sp',
        algoB: 'floyd_warshall',
      },
    });
    const { comparison } = postMessage.mock.calls[0][0];
    expect(comparison.resA.algorithmId).toBe('dijkstra');
    expect(comparison.resA.totalWeightLabel).toBe('5');
    expect(comparison.resB.status).toBe('FOUND');
  });

  it('renders FloydMatrix text inputs for labeled pair queries', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloydMatrix, {
        n: 2,
        displayLabels: { 1: 'HN', 2: 'DN' },
        result: {
          matrix: {
            n: 2,
            cellStatus: [[], [null, 'FOUND', 'FOUND'], [null, 'UNREACHABLE', 'FOUND']],
            distUnits: [[], [null, 0, 1000], [null, null, 0]],
          },
        },
        simState: null,
        isSimulating: false,
        selectedPair: null,
        onSelectPair: () => {},
      })
    );
    expect(html).toContain('value="HN"');
    expect(html).toContain('value="DN"');
    expect(html).toContain('<th>HN</th>');
    expect(html).toContain('<th>DN</th>');
  });

  it('renders LargeJobPanel closed safely when isOpen is false and preloads initialGraph when open', () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(LargeJobPanel, { isOpen: false, onClose: () => {} })
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      React.createElement(LargeJobPanel, {
        isOpen: true,
        onClose: () => {},
        initialGraph: {
          id: 'g-1',
          title: 'Road Net',
          inputFormat: 'CSV',
          directed: true,
          weighted: true,
          vertexCount: 500,
          edgeCount: 1200,
          graphHash: 'abcdef1234567890',
        },
      })
    );
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain('min="1"');
    expect(openHtml).toContain('type="file"');
  });

  it('renders AuthModal with complete WAI-ARIA tablist/tabpanel contract and password toggle', () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        onClose: () => {},
        onAuthenticated: () => {},
      })
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('id="auth-tab-login"');
    expect(html).toContain('id="auth-tab-register"');
    expect(html).toContain('aria-controls="auth-tabpanel"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-labelledby="auth-tab-login"');
    expect(html).toContain('type="email"');
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-pressed="false"');
  });

  it('renders accessible aria-modal dialogs for Generator, SavedGraphs, and JobHistory and keeps GraphCanvas/PlayerBar free of dialog roles', () => {
    const genHtml = renderToStaticMarkup(
      React.createElement(GraphGeneratorModal, {
        isOpen: true,
        onClose: () => {},
        onApplyGenerated: async () => true,
      })
    );
    expect(genHtml).toContain('aria-modal="true"');
    expect(genHtml).toContain('tabindex="-1"');

    const savedHtml = renderToStaticMarkup(
      React.createElement(SavedGraphsDrawer, {
        isOpen: true,
        onClose: () => {},
        onLoadGraph: async () => {},
      })
    );
    expect(savedHtml).toContain('aria-modal="true"');
    expect(savedHtml).toContain('Chưa có đồ thị nào được lưu');

    const historyHtml = renderToStaticMarkup(
      React.createElement(JobHistoryDrawer, {
        isOpen: true,
        onClose: () => {},
      })
    );
    expect(historyHtml).toContain('aria-modal="true"');
    expect(historyHtml).toContain('Chưa có tác vụ nào chạy trên Server');

    const canvasHtml = renderToStaticMarkup(
      React.createElement(GraphCanvas, {
        graph: { n: 3, edges: [], directed: false, weighted: true },
        positions: {},
        layout: null,
        layoutPending: false,
        onRelayout: () => {},
        semanticOverlay: null,
        isSimulating: false,
        isPresentation: false,
        onTogglePresentation: () => {},
        onPositionsChange: () => {},
      })
    );
    expect(canvasHtml).not.toContain('role="dialog"');

    const playerHtml = renderToStaticMarkup(
      React.createElement(PlayerBar, {
        totalSteps: 10,
        currentStep: 4,
        isPlaying: false,
        isRunning: false,
        speedMs: 400,
        onSpeedChange: () => {},
        onTogglePlay: () => {},
        onPrev: () => {},
        onNext: () => {},
        onReset: () => {},
        onRerun: () => {},
        onCancelRun: () => {},
        historyTruncated: false,
      })
    );
    expect(playerHtml).toContain('role="progressbar"');
    expect(playerHtml).toContain('aria-valuenow="4"');
  });

  it('omits duplicate suggestion line in ResultPanel when suggestionKey equals summaryKey', () => {
    const html = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'NOT_APPLICABLE',
        graph: { n: 2, edges: [] },
        result: {
          algorithmId: 'dijkstra',
          status: 'NOT_APPLICABLE',
          summaryKey: 'err.negativeEdgeDijkstra',
          suggestionKey: 'err.negativeEdgeDijkstra',
        },
        simState: null,
        isSimulating: false,
        floydPairInfo: null,
        onSelectFloydPair: () => {},
        historyTruncated: false,
        reduceMotion: false,
        onToggleReduceMotion: () => {},
      })
    );
    expect(html).not.toContain('Gợi ý:');
  });

  it('includes auto_sp option in CompareAlgorithmsModal', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompareAlgorithmsModal, {
        isOpen: true,
        onClose: () => {},
        graph: { n: 2, edges: [], displayLabels: { 1: 'A', 2: 'B' } },
        params: { source: 1, target: 2, dfsMode: 'cycle' },
      })
    );
    expect(html).toContain('value="auto_sp"');
  });

  it('uses clean UTF-8 error message in elkLayoutEngine.js', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/visual/elkLayoutEngine.js'),
      'utf8'
    );
    expect(src).toContain('Bố cục không hợp lệ.');
    expect(src).not.toContain('Bá»‘');
  });
});
