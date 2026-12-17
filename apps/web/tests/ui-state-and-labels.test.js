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
import ResultPanel, {
  buildFinalSingleSourceRows,
  cleanComplexityLabel,
} from '../src/components/ResultPanel.jsx';
import FloydMatrix from '../src/components/FloydMatrix.jsx';
import CompareAlgorithmsModal from '../src/components/CompareAlgorithmsModal.jsx';
import AuthModal from '../src/components/AuthModal.jsx';
import GraphGeneratorModal, {
  getMaxGeneratorEdges,
  getMaxGeneratorVertices,
} from '../src/components/GraphGeneratorModal.jsx';
import SavedGraphsDrawer from '../src/components/SavedGraphsDrawer.jsx';
import JobHistoryDrawer from '../src/components/JobHistoryDrawer.jsx';
import GraphCanvas, { resolvePickedCanvasVertex } from '../src/components/GraphCanvas.jsx';
import PlayerBar from '../src/components/PlayerBar.jsx';
import App, { classifyUploadedFileText } from '../src/App.jsx';
import { buildLocalArtifactPayload, exportLocalResultArtifact } from '../src/utils/clientArtifactExport.js';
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
    expect(
      buildEffectiveAlgoParams('dijkstra', { source: 'HaNoi', target: 'QuangNinh' })
    ).toEqual({
      source: 'HaNoi',
      target: 'QuangNinh',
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

  it('renders unified 1-flow ControlPanel with Tải file in Section 2, no legacy server box, and Large Graph Card mode', () => {
    const loggedInSmallHtml = renderToStaticMarkup(
      React.createElement(ControlPanel, {
        rawInput: 'A B 4\nB C 2',
        onRawInputChange: () => {},
        directed: true,
        onDirectedChange: () => {},
        weighted: true,
        onWeightedChange: () => {},
        parseError: null,
        graph: { n: 3, rawInput: 'A B 4\nB C 2', directed: true, weighted: true, edges: [] },
        displayLabels: { 1: 'A', 2: 'B', 3: 'C' },
        onUseExample: () => {},
        onOpenGenerator: () => {},
        onOpenCompare: () => {},
        onApplyInput: () => {},
        onSelectUploadFile: () => {},
        onRequestUploadClick: () => true,
        algorithmId: 'dijkstra',
        onAlgorithmChange: () => {},
        params: { source: 1, target: 3, dfsMode: 'cycle' },
        onParamsChange: () => {},
        onRunSimulation: () => {},
        onRunFast: () => {},
        isRunning: false,
        user: { id: 'u1', name: 'Demo', email: 'demo@hust.edu.vn' },
      })
    );
    expect(loggedInSmallHtml).toContain('Tải file');
    expect(loggedInSmallHtml).toContain('Sinh mẫu');
    expect(loggedInSmallHtml).not.toContain('>Ví dụ<');
    expect(loggedInSmallHtml).not.toContain('Thực thi trên Máy chủ');
    expect(loggedInSmallHtml).not.toContain('Chạy Server');
    expect(loggedInSmallHtml).not.toContain('Tải file lớn');
    expect(loggedInSmallHtml).not.toContain('Cache riêng tư');

    const largeModeHtml = renderToStaticMarkup(
      React.createElement(ControlPanel, {
        rawInput: '',
        onRawInputChange: () => {},
        directed: true,
        onDirectedChange: () => {},
        weighted: true,
        onWeightedChange: () => {},
        parseError: null,
        graph: null,
        largeGraph: {
          id: 'g-large',
          title: 'Road Net',
          vertexCount: 50000,
          edgeCount: 120000,
          directed: true,
          weighted: true,
          hasLocalFile: false,
        },
        onClearLargeGraph: () => {},
        onUseExample: () => {},
        onOpenGenerator: () => {},
        onOpenCompare: () => {},
        onApplyInput: () => {},
        onSelectUploadFile: () => {},
        onRequestUploadClick: () => true,
        algorithmId: 'dijkstra',
        onAlgorithmChange: () => {},
        params: { source: 'HaNoi', target: 'DaNang', dfsMode: 'cycle' },
        onParamsChange: () => {},
        onRunSimulation: () => {},
        onRunFast: () => {},
        isRunning: false,
        user: { id: 'u1', name: 'Demo', email: 'demo@hust.edu.vn' },
      })
    );
    expect(largeModeHtml).toContain('Road Net');
    expect(largeModeHtml).toContain('50.000');
    expect(largeModeHtml).toContain('Nhập tay mới');
    expect(largeModeHtml).toContain('Chạy thuật toán');
    expect(largeModeHtml).toContain('value="HaNoi"');
    expect(largeModeHtml).toContain('disabled=""');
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
    expect(historyHtml).not.toContain('bấm "Chạy Server"');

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
        onSeekStep: () => {},
        historyTruncated: false,
      })
    );
    expect(playerHtml).toContain('aria-label="Tua nhanh bước mô phỏng"');
    expect(playerHtml).toContain('max="10"');
    expect(playerHtml).toContain('value="4"');

    const lockedPlayerHtml = renderToStaticMarkup(
      React.createElement(PlayerBar, {
        totalSteps: 0,
        currentStep: 0,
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
        hiddenOrLocked: true,
        lockedReason: 'Đồ thị lớn chạy chế độ tốc độ cao — không ghi bước trung gian.',
      })
    );
    expect(lockedPlayerHtml).toContain('không ghi bước trung gian');
    expect(lockedPlayerHtml).not.toContain('Chạy lại');
  });

  it('exports labeled JSON/TXT/CSV artifacts directly on browser and renders unified ResultPanel download & vertical table', () => {
    const graph = {
      n: 2,
      directed: true,
      weighted: true,
      displayLabels: { 1: 'HaNoi', 2: 'HaiPhong' },
      edges: [{ id: 'e1', u: 1, v: 2, weightUnits: 120000, weightLabel: '120' }],
    };
    const result = {
      algorithmId: 'dijkstra',
      status: 'FOUND',
      pathVertices: [1, 2],
      pathEdgeIds: ['1>2:120000'],
      totalWeightLabel: '120',
      hops: 1,
    };

    const payload = buildLocalArtifactPayload({
      result,
      graph,
      algorithmId: 'auto_sp',
      params: { source: 1, target: 2 },
    });
    expect(payload.resolvedAlgorithmId).toBe('dijkstra');

    const txtOut = exportLocalResultArtifact({
      result,
      graph,
      algorithmId: 'auto_sp',
      params: { source: 1, target: 2 },
      format: 'txt',
    });
    expect(txtOut.content).toContain('PATH: HaNoi -> HaiPhong');

    const csvOut = exportLocalResultArtifact({
      result,
      graph,
      algorithmId: 'auto_sp',
      params: { source: 1, target: 2 },
      format: 'csv',
    });
    expect(csvOut.content).toContain('edge,"HaNoi","HaiPhong",120');

    const panelHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'FOUND',
        graph,
        result,
        simState: {
          n: 2,
          dist: { 1: '0', 2: '120' },
          prev: { 1: null, 2: 1 },
          textKey: 'step.done',
          textParams: {},
        },
        isSimulating: false,
        floydPairInfo: null,
        onSelectFloydPair: () => {},
        onDownloadResult: () => {},
        historyTruncated: false,
        reduceMotion: false,
        onToggleReduceMotion: () => {},
      })
    );
    expect(panelHtml).toContain('Tải JSON');
    expect(panelHtml).toContain('TXT');
    expect(panelHtml).toContain('CSV');
    expect(panelHtml).toContain('<th>Đỉnh</th>');
    expect(panelHtml).toContain('<th>dist</th>');
    expect(panelHtml).toContain('<th>prev</th>');

    const runningServerHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'IDLE',
        graph: null,
        result: null,
        simState: null,
        isSimulating: false,
        serverJobState: {
          submitting: false,
          stage: 'COMPUTING',
          job: { id: 'j-1', status: 'RUNNING', requestedAlgorithmId: 'dijkstra' },
        },
        onCancelServerJob: () => {},
        onDownloadResult: () => {},
        historyTruncated: false,
        reduceMotion: false,
        onToggleReduceMotion: () => {},
      })
    );
    expect(runningServerHtml).toContain('Đang tính toán thuật toán');
    expect(runningServerHtml).toContain('Hủy tính toán');
  });

  it('resolves picked canvas vertex to original label on previewSubgraph and internal ID on standard canvas', () => {
    const previewGraph = { n: 2, edges: [], displayLabels: { 1: 'HaNoi', 2: '2450' } };
    expect(resolvePickedCanvasVertex(1, previewGraph, true)).toBe('HaNoi');
    expect(resolvePickedCanvasVertex(2, previewGraph, true)).toBe('2450');
    expect(resolvePickedCanvasVertex(2, previewGraph, false)).toBe(2);

    const previewCanvasHtml = renderToStaticMarkup(
      React.createElement(GraphCanvas, {
        graph: previewGraph,
        positions: {},
        layout: null,
        layoutPending: false,
        onRelayout: () => {},
        semanticOverlay: null,
        isSimulating: false,
        isPresentation: false,
        onTogglePresentation: () => {},
        onPositionsChange: () => {},
        isPreviewSubgraph: true,
        largeGraphMeta: { title: 'Big Net', vertexCount: 50000, edgeCount: 200000 },
      })
    );
    expect(previewCanvasHtml).toContain('lát cắt kết quả');
    expect(previewCanvasHtml).toContain('50.000');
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

  it('includes auto_sp option and enables large-graph comparison in CompareAlgorithmsModal', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompareAlgorithmsModal, {
        isOpen: true,
        onClose: () => {},
        graph: { n: 2, edges: [], displayLabels: { 1: 'A', 2: 'B' } },
        params: { source: 1, target: 2, dfsMode: 'cycle' },
      })
    );
    expect(html).toContain('value="auto_sp"');

    const largeCompareHtml = renderToStaticMarkup(
      React.createElement(CompareAlgorithmsModal, {
        isOpen: true,
        onClose: () => {},
        graph: null,
        largeGraph: {
          id: 'lg-1',
          title: 'Big Benchmark',
          vertexCount: 20000,
          edgeCount: 40000,
          directed: false,
          weighted: true,
        },
        params: { source: '1', target: '500', dfsMode: 'cycle' },
      })
    );
    expect(largeCompareHtml).toContain('Big Benchmark');
    expect(largeCompareHtml).toContain('20.000');
    expect(largeCompareHtml).not.toContain('disabled=""');
  });

  it('simplifies SavedGraphsDrawer to a single Mở đồ thị button without Hash and streamlines GraphGeneratorModal to (n, m) inheriting outer directed/weighted flags', () => {
    expect(getMaxGeneratorVertices('random_dense')).toBe(62000);
    expect(getMaxGeneratorVertices('random_sparse')).toBe(100000);
    expect(getMaxGeneratorEdges(6, false)).toBe(15);
    expect(getMaxGeneratorEdges(6, true)).toBe(30);
    expect(getMaxGeneratorEdges(10000, true)).toBe(500000);

    const genModalHtml = renderToStaticMarkup(
      React.createElement(GraphGeneratorModal, {
        isOpen: true,
        onClose: () => {},
        onApplyGenerated: async () => true,
        directed: true,
        weighted: false,
      })
    );
    expect(genModalHtml).toContain('Số đỉnh');
    expect(genModalHtml).toContain('Số cạnh');
    expect(genModalHtml).toContain('Có hướng');
    expect(genModalHtml).toContain('Không trọng số');
    expect(genModalHtml).not.toContain('type="checkbox"');
    expect(genModalHtml).not.toContain('Cấu trúc đồ thị mẫu');

    const savedWithItemHtml = renderToStaticMarkup(
      React.createElement(SavedGraphsDrawer, {
        isOpen: true,
        onClose: () => {},
        onLoadGraph: async () => {},
        initialGraphs: [
          {
            id: 'g-1',
            title: 'Đồ thị giao thông',
            directed: true,
            weighted: true,
            vertexCount: 5000,
            edgeCount: 15000,
            graphHash: 'abcdef1234567890',
            createdAt: new Date('2026-12-17T08:00:00Z').toISOString(),
          },
        ],
      })
    );
    expect(savedWithItemHtml).toContain('Mở đồ thị');
    expect(savedWithItemHtml).not.toContain('Chạy trên server');
    expect(savedWithItemHtml).not.toContain('Hash:');
  });

  it('uses clean UTF-8 error message in elkLayoutEngine.js', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/visual/elkLayoutEngine.js'),
      'utf8'
    );
    expect(src).toContain('Bố cục không hợp lệ.');
    expect(src).not.toContain('Bá»‘');
  });

  it('classifies <=200v/<=1000e files to canvas mode and >200v or >1000e files to large server mode, and renders unified <App /> cleanly', () => {
    const smallFile = classifyUploadedFileText('HN HP 100\nHP QN 50', {
      directed: true,
      weighted: true,
    });
    expect(smallFile.mode).toBe('canvas');
    expect(smallFile.parsed.displayLabels).toEqual({ 1: 'HN', 2: 'HP', 3: 'QN' });

    const manyVertsJson = JSON.stringify({
      directed: true,
      weighted: true,
      edges: Array.from({ length: 249 }, (_, i) => [i + 1, i + 2, 1]),
    });
    const largeVerts = classifyUploadedFileText(manyVertsJson, {
      directed: false,
      weighted: false,
    });
    expect(largeVerts.mode).toBe('large');
    expect(largeVerts.directed).toBe(true);
    expect(largeVerts.weighted).toBe(true);

    // 50 vertices (<=200) but 1050 edges (>1000) -> must route to 'large', never cram onto SVG canvas!
    const dense50Lines = [];
    for (let u = 1; u <= 50 && dense50Lines.length < 1050; u++) {
      for (let v = u + 1; v <= 50 && dense50Lines.length < 1050; v++) {
        dense50Lines.push(`${u} ${v}`);
      }
    }
    const dense50 = classifyUploadedFileText(dense50Lines.join('\n'), {
      directed: false,
      weighted: false,
    });
    expect(dense50.mode).toBe('large');

    const appHtml = renderToStaticMarkup(React.createElement(App));
    expect(appHtml).toContain('Tải file');
    expect(appHtml).not.toContain('File lớn');
    expect(appHtml).not.toContain('Thực thi trên Máy chủ');
    expect(appHtml).not.toContain('Chạy Server');
    expect(appHtml).not.toContain('Tải file lớn');
    expect(appHtml).not.toContain('Cache riêng tư');
  });

  it('exports local browser artifacts (JSON/TXT/CSV) with labeled paths & canonical edges, keeps SVG mounted in large-graph placeholder, and hides export on NOT_APPLICABLE', () => {
    const labeledGraph = {
      n: 3,
      directed: true,
      weighted: true,
      displayLabels: { 1: 'HaNoi', 2: 'HaiPhong', 3: 'QuangNinh' },
      edges: [
        { id: 'e_1', u: 1, v: 2, weightUnits: 120000, weightLabel: '120' },
        { id: 'e_2', u: 2, v: 3, weightUnits: 60000, weightLabel: '60' },
      ],
    };
    const pathResult = {
      status: 'FOUND',
      algorithmId: 'dijkstra',
      pathVertices: [1, 2, 3],
      pathEdgeIds: ['e_1', 'e_2'],
      totalWeightUnits: 180000,
      totalWeightLabel: '180',
      hops: 2,
      computeMs: 1.2,
    };

    const jsonOut = exportLocalResultArtifact({
      result: pathResult,
      graph: labeledGraph,
      algorithmId: 'auto_sp',
      params: { source: 1, target: 3 },
      format: 'json',
    });
    const parsedJson = JSON.parse(jsonOut.content);
    expect(parsedJson.result.pathVerticesLabeled).toEqual(['HaNoi', 'HaiPhong', 'QuangNinh']);

    const txtOut = exportLocalResultArtifact({
      result: pathResult,
      graph: labeledGraph,
      algorithmId: 'dijkstra',
      params: { source: 1, target: 3 },
      format: 'txt',
    });
    expect(txtOut.content).toContain('PATH: HaNoi -> HaiPhong -> QuangNinh');

    const csvOut = exportLocalResultArtifact({
      result: pathResult,
      graph: labeledGraph,
      algorithmId: 'dijkstra',
      params: { source: 1, target: 3 },
      format: 'csv',
    });
    expect(csvOut.content).toContain('edge,"HaNoi","HaiPhong",120');

    // Placeholder canvas keeps <svg> mounted (hidden) so GraphSvgController never detaches
    const placeholderHtml = renderToStaticMarkup(
      React.createElement(GraphCanvas, {
        graph: null,
        positions: {},
        layout: null,
        layoutPending: false,
        onRelayout: () => {},
        semanticOverlay: null,
        isSimulating: false,
        isPresentation: false,
        onTogglePresentation: () => {},
        onPositionsChange: () => {},
        largeGraphMeta: { title: 'Big Net', vertexCount: 50000, edgeCount: 150000 },
      })
    );
    expect(placeholderHtml).toContain('class="graph-svg"');
    expect(placeholderHtml).toContain('display:none');
    expect(placeholderHtml).toContain('Big Net');

    // ResultPanel hides export buttons when status is NOT_APPLICABLE
    const notApplicableHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'NOT_APPLICABLE',
        graph: labeledGraph,
        result: { status: 'NOT_APPLICABLE', algorithmId: 'kruskal' },
        simState: null,
        isSimulating: false,
        floydPairInfo: null,
        onSelectFloydPair: () => {},
        onDownloadResult: () => {},
        historyTruncated: false,
      })
    );
    expect(notApplicableHtml).not.toContain('Tải JSON');
  });

  it('renders scientific 2-pane ResultPanel: auto-compact idle, header export, clean complexity, unified solution strips, single-source fast-run table, and active-row highlight', () => {
    expect(cleanComplexityLabel('O((n + m) log m) [lazy heap]')).toBe('O((n + m) log m)');
    expect(cleanComplexityLabel('O(n³)')).toBe('O(n³)');

    // 1. Auto-compact IDLE state
    const idleHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'IDLE',
        graph: { n: 3, edges: [] },
        result: null,
        simState: null,
        isSimulating: false,
      })
    );
    expect(idleHtml).toContain('is-idle');
    expect(idleHtml).not.toContain('Tải JSON');

    // 2. Path result: eliminates 3x prose duplication & Cạnh chuẩn hóa, renders computeMs + header export, preserves BF branch warning
    const labeledGraph = {
      n: 4,
      displayLabels: { 1: 'HN', 2: 'HP', 3: 'QN', 4: 'LS' },
      edges: [],
    };
    const pathHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'FOUND',
        graph: labeledGraph,
        result: {
          status: 'FOUND',
          algorithmId: 'bellman_ford',
          hasNegativeCycle: true,
          pathVertices: [1, 2, 3],
          totalWeightLabel: '180',
          edgeCountAfterDedup: 5,
          computeMs: 0.42,
          complexity: 'O(n · m)',
          summaryKey: 'bf.summary_path',
          summaryParams: {
            source: 1,
            target: 3,
            path: '1 → 2 → 3',
            cost: '180',
            extraNote: ' (Lưu ý: đồ thị có chu trình âm nhưng không dẫn tới đích).',
          },
        },
        simState: null,
        isSimulating: false,
        onDownloadResult: () => {},
      })
    );
    expect(pathHtml).toContain('0.42 ms');
    expect(pathHtml).toContain('Tải JSON');
    expect(pathHtml).not.toContain('Cạnh chuẩn hóa');
    expect(pathHtml).not.toContain('Bellman–Ford tìm được đường đi ngắn nhất');
    expect(pathHtml).toContain('chu trình âm nhưng không dẫn tới đích');
    expect(pathHtml).not.toContain('Bước hiện tại');

    // 3. Traversal order strip (truncates > 32 chips) & Negative cycle strip
    const order40 = Array.from({ length: 40 }, (_, idx) => idx + 1);
    const traversalHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'FOUND',
        graph: { n: 40, edges: [] },
        result: {
          status: 'FOUND',
          algorithmId: 'dfs',
          order: order40,
          summaryKey: 'dfs.summary_traversal',
          summaryParams: { source: 1, order: order40.join(' → '), visitedCount: 40, n: 40 },
        },
        simState: null,
        isSimulating: false,
      })
    );
    expect(traversalHtml).toContain('Thứ tự duyệt:');
    expect(traversalHtml).toContain('+8 đỉnh');
    expect(traversalHtml).toContain('is-blue');

    const negCycleHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'NEGATIVE_CYCLE',
        graph: labeledGraph,
        result: {
          status: 'NEGATIVE_CYCLE',
          algorithmId: 'bellman_ford',
          cycleVertices: [2, 3, 2],
          summaryKey: 'bf.summary_neg_target',
          summaryParams: { source: 1, target: 3, cycle: '2 → 3 → 2' },
        },
        simState: null,
        isSimulating: false,
      })
    );
    expect(negCycleHtml).toContain('Chu trình âm:');
    expect(negCycleHtml).toContain('is-red');

    // 4. Single-Source fast run (simState = null, no target) -> renders final distance table with 0, weights, ∞, -∞
    const singleSourceResult = {
      status: 'NEGATIVE_CYCLE',
      algorithmId: 'bellman_ford',
      params: { source: 1 },
      distUnits: [null, 0, 120000, 999000, null],
      affectedVertices: [3],
      parentTree: {
        n: 4,
        source: 1,
        parentVertex: [0, 0, 1, 2, 0],
      },
      summaryKey: 'bf.summary_neg_all',
      summaryParams: { source: 1, affectedCount: 1, cycle: '3 → 3' },
    };
    const rows = buildFinalSingleSourceRows(singleSourceResult, 4);
    expect(rows).toEqual([
      { vertexId: 1, distText: '0', prevId: null, isNegativeCycle: false },
      { vertexId: 2, distText: '120', prevId: 1, isNegativeCycle: false },
      { vertexId: 3, distText: '-∞', prevId: 2, isNegativeCycle: true },
      { vertexId: 4, distText: '∞', prevId: null, isNegativeCycle: false },
    ]);

    const fastSingleSourceHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'NEGATIVE_CYCLE',
        graph: labeledGraph,
        result: singleSourceResult,
        simState: null,
        isSimulating: false,
      })
    );
    expect(fastSingleSourceHtml).toContain('Bảng khoảng cách từ nguồn');
    expect(fastSingleSourceHtml).toContain('-∞');
    expect(fastSingleSourceHtml).toContain('∞');
    expect(fastSingleSourceHtml).not.toContain('Bước hiện tại');

    // 5. Step-by-step active-row highlighting in trace table
    const activeTraceHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'RUNNING',
        graph: labeledGraph,
        result: null,
        simState: {
          n: 4,
          activeVertices: [2],
          dist: { 1: '0', 2: '120', 3: '∞', 4: '∞' },
          prev: { 1: null, 2: 1, 3: null, 4: null },
          textKey: 'dijkstra.relax',
          textParams: { u: 1, v: 2, w: '120', oldDist: '∞', newDist: '120' },
        },
        isSimulating: true,
      })
    );
    expect(activeTraceHtml).toContain('is-active-row');

    // 6. Bellman-Ford edge cases: FOUND with cycleVertices witness, UNREACHABLE with cycleVertices & distUnits + explicit target
    const bfFoundWithNegWitnessHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'FOUND',
        graph: labeledGraph,
        result: {
          status: 'FOUND',
          algorithmId: 'bellman_ford',
          params: { source: 1, target: 4 },
          hasNegativeCycle: true,
          pathVertices: [1, 4],
          cycleVertices: [2, 3, 2],
          totalWeightLabel: '10',
          summaryKey: 'bf.summary_path',
          summaryParams: { source: 1, target: 4, path: '1 → 4', cost: '10', extraNote: '' },
        },
        simState: null,
        isSimulating: false,
      })
    );
    expect(bfFoundWithNegWitnessHtml).toContain('Đường đi:');
    expect(bfFoundWithNegWitnessHtml).not.toContain('is-purple');
    expect(bfFoundWithNegWitnessHtml).toContain('chu trình âm nhưng không dẫn tới đích');

    const bfUnreachableTargetHtml = renderToStaticMarkup(
      React.createElement(ResultPanel, {
        status: 'UNREACHABLE',
        graph: labeledGraph,
        result: {
          status: 'UNREACHABLE',
          algorithmId: 'bellman_ford',
          params: { source: 1, target: 4 },
          hasNegativeCycle: true,
          cycleVertices: [2, 3, 2],
          distUnits: [null, 0, -999, -999, null],
          summaryKey: 'dijkstra.summary_unreachable',
          summaryParams: { source: 1, target: 4 },
        },
        simState: null,
        isSimulating: false,
      })
    );
    expect(bfUnreachableTargetHtml).toContain('Không có đường đi');
    expect(bfUnreachableTargetHtml).not.toContain('is-purple');
    expect(bfUnreachableTargetHtml).not.toContain('Bảng khoảng cách từ nguồn');

    // 7. Large graph auto_sp badge reflects hasNegativeEdge -> Bellman-Ford
    const negLargeControlHtml = renderToStaticMarkup(
      React.createElement(ControlPanel, {
        rawInput: '',
        onRawInputChange: () => {},
        directed: true,
        onDirectedChange: () => {},
        weighted: true,
        onWeightedChange: () => {},
        parseError: null,
        graph: null,
        largeGraph: {
          id: 'lg-neg',
          title: 'Neg Net',
          vertexCount: 500,
          edgeCount: 900,
          directed: true,
          weighted: true,
          hasNegativeEdge: true,
          hasLocalFile: false,
        },
        onClearLargeGraph: () => {},
        onOpenGenerator: () => {},
        onOpenCompare: () => {},
        onApplyInput: () => {},
        algorithmId: 'auto_sp',
        onAlgorithmChange: () => {},
        params: { source: '1', target: '500', dfsMode: 'cycle' },
        onParamsChange: () => {},
        onRunSimulation: () => {},
        onRunFast: () => {},
        isRunning: false,
        user: { id: 'u1', name: 'Demo', email: 'demo@hust.edu.vn' },
      })
    );
    expect(negLargeControlHtml).toContain('Bellman–Ford');
  });
});
