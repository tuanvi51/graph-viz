import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIMITS } from './config/limits.js';
import { VI } from './config/vi.js';
import {
  getAlgorithmInputRequirements,
  getTaskCategory,
  hasTargetValue,
} from './config/algorithmCatalog.js';
import { PRESETS } from './data/presets.js';
import { LayoutClient } from './visual/layoutClient.js';
import { parseFlexibleGraphInput } from '@prj/graph-core/flexibleParser';

import { AlgorithmWorkerClient } from './engine/workerClient.js';
import {
  SimulationHistoryStore,
  buildResultSemanticOverlay,
} from './engine/simulationPlayer.js';
import { reconstructFloydPath } from '@prj/graph-core/algorithms/floydWarshall';
import ControlPanel from './components/ControlPanel.jsx';
import GraphCanvas from './components/GraphCanvas.jsx';
import PlayerBar from './components/PlayerBar.jsx';
import ResultPanel from './components/ResultPanel.jsx';
import AuthModal from './components/AuthModal.jsx';
import SavedGraphsDrawer from './components/SavedGraphsDrawer.jsx';
import JobHistoryDrawer from './components/JobHistoryDrawer.jsx';
import GraphGeneratorModal from './components/GraphGeneratorModal.jsx';
import CompareAlgorithmsModal from './components/CompareAlgorithmsModal.jsx';
import { setSessionExpiredListener } from './services/apiClient.js';
import { logoutAccount, tryRestoreSession } from './services/authService.js';
import {
  saveUserGraph,
  searchUserGraphVertices,
  uploadUserGraphFile,
} from './services/graphService.js';
import {
  cancelServerJob,
  createServerJob,
  downloadServerJobResult,
  getServerJob,
  queryFloydServerPair,
  subscribeServerJobProgress,
} from './services/jobService.js';
import { downloadLocalResultArtifact } from './utils/clientArtifactExport.js';
import {
  buildEffectiveAlgoParams,
  clampParamsToGraph,
} from './utils/vertexLabels.js';

const INITIAL_PRESET = PRESETS[0];
const INLINE_FILE_PARSE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024;
const TERMINAL_JOB_STATUSES = new Set(['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED']);

export function classifyUploadedFileText(text, { directed = false, weighted = false } = {}) {
  const parsed = parseFlexibleGraphInput(text, {
    directed,
    weighted,
    maxVertices: 100_000,
    maxEdges: 500_000,
  });

  if (!parsed.ok || !parsed.graph) {
    return { mode: 'error', error: parsed.error };
  }

  const effDirected =
    parsed.inferredDirected !== undefined ? parsed.inferredDirected : Boolean(directed);
  const effWeighted =
    parsed.inferredWeighted !== undefined ? parsed.inferredWeighted : Boolean(weighted);

  if (
    parsed.graph.n <= LIMITS.MAX_VERTICES &&
    parsed.graph.edges.length <= LIMITS.MAX_EDGES
  ) {
    return {
      mode: 'canvas',
      parsed,
      directed: effDirected,
      weighted: effWeighted,
    };
  }

  return {
    mode: 'large',
    parsed,
    directed: effDirected,
    weighted: effWeighted,
  };
}

function reconstructPreviewTextWithLabels(preview) {
  const raw = preview?.rawInput;
  const displayLabels = preview?.displayLabels;
  if (!raw || !displayLabels || Object.keys(displayLabels).length === 0) return raw;

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return raw;

  const n = Number(lines[0].split(/\s+/)[0]);
  if (!Number.isInteger(n) || n < 1) return raw;

  const labels = [];
  for (let i = 1; i <= n; i++) {
    labels.push(displayLabels[i] != null ? String(displayLabels[i]) : String(i));
  }
  const simple = labels.every(
    (lbl) => lbl.length > 0 && !/[\s,]/.test(lbl) && !lbl.startsWith('#') && !lbl.startsWith('{') && !lbl.startsWith('[')
  );
  const seen = new Set();
  const edges = [];
  for (let idx = 1; idx < lines.length; idx++) {
    const toks = lines[idx].split(/\s+/);
    const u = Number(toks[0]);
    const v = Number(toks[1]);
    if (!Number.isInteger(u) || !Number.isInteger(v) || u < 1 || u > n || v < 1 || v > n) return raw;
    seen.add(u);
    seen.add(v);
    edges.push({
      uLabel: labels[u - 1],
      vLabel: labels[v - 1],
      wToken: preview.weighted && toks[2] !== undefined ? toks[2] : undefined,
    });
  }

  if (simple && seen.size === n && edges.length > 0) {
    return edges
      .map((e) => (e.wToken !== undefined ? `${e.uLabel} ${e.vLabel} ${e.wToken}` : `${e.uLabel} ${e.vLabel}`))
      .join('\n');
  }

  return JSON.stringify(
    {
      vertices: labels,
      edges: edges.map((e) =>
        e.wToken !== undefined ? [e.uLabel, e.vLabel, Number(e.wToken)] : [e.uLabel, e.vLabel]
      ),
    },
    null,
    2
  );
}

function buildPreviewHighlightOverlay(previewGraph) {
  if (!previewGraph) return null;
  const persistentVertices = {};
  const persistentEdges = {};
  for (let v = 1; v <= previewGraph.n; v++) {
    persistentVertices[v] = 'selected';
  }
  for (const e of previewGraph.edges || []) {
    persistentEdges[e.id] = 'selected';
  }
  return {
    persistentVertices,
    persistentEdges,
    activeVertices: [],
    activeEdges: [],
    dimOthers: false,
  };
}

export default function App() {
  const [rawInput, setRawInput] = useState(INITIAL_PRESET.rawInput);
  const [directed, setDirected] = useState(INITIAL_PRESET.directed);
  const [weighted, setWeighted] = useState(INITIAL_PRESET.weighted);
  const [parseError, setParseError] = useState(null);

  const [graph, setGraph] = useState(
    () =>
      parseFlexibleGraphInput(INITIAL_PRESET.rawInput, {
        directed: INITIAL_PRESET.directed,
        weighted: INITIAL_PRESET.weighted,
      }).graph
  );
  const [positions, setPositions] = useState({});
  const [layout, setLayout] = useState(null);
  const [layoutPending, setLayoutPending] = useState(true);

  // Chế độ đồ thị lớn (> 200 đỉnh hoặc > 1.000 cạnh) & lát cắt preview tách biệt hoàn toàn
  const [activeLargeGraph, setActiveLargeGraph] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [previewState, setPreviewState] = useState(null);

  const layoutClientRef = useRef(null);
  const requestRef = useRef(0);

  useEffect(() => {
    const client = new LayoutClient();
    layoutClientRef.current = client;
    client
      .requestLayout(graph)
      .then((r) => {
        setPositions(r.positions);
        setLayout(r);
        setLayoutPending(false);
      })
      .catch((e) => {
        if (e.name !== 'LayoutCancelledError') {
          setParseError({ reason: e.message, suggestion: 'Thử nạp lại đồ thị.' });
          setLayoutPending(false);
        }
      });
    return () => {
      requestRef.current++;
      client.destroy();
    };
  }, []);

  const [algorithmId, setAlgorithmId] = useState(INITIAL_PRESET.defaultAlgo);
  const [params, setParams] = useState(INITIAL_PRESET.params);

  // Trạng thái chạy Worker & Player
  const [runStatus, setRunStatus] = useState('IDLE');
  const [result, setResult] = useState(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [currentStep, setCurrentStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(420);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [floydPairInfo, setFloydPairInfo] = useState(null);

  // UI phụ trợ
  const [isPresentation, setIsPresentation] = useState(false);
  const [mobileTab, setMobileTab] = useState('canvas');

  // Tài khoản & lưu đồ thị
  const [user, setUser] = useState(null);
  const [backendOffline, setBackendOffline] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [savedDrawerOpen, setSavedDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');
  const [saveGraphState, setSaveGraphState] = useState({ saving: false, message: '', isError: false });
  const [activeSavedGraph, setActiveSavedGraph] = useState(null);
  const [serverJobState, setServerJobState] = useState({
    submitting: false,
    stage: '',
    cancelling: false,
    downloadingFormat: null,
    pairQuerying: false,
    job: null,
    error: '',
  });

  const controllerRef = useRef(null);
  const workerClientRef = useRef(null);
  const historyStoreRef = useRef(null);
  const sseUnsubRef = useRef(null);
  const serverRunSeqRef = useRef(0);
  const prevUserIdRef = useRef(user?.id ?? null);
  const graphRef = useRef(graph);
  const algorithmIdRef = useRef(algorithmId);
  const paramsRef = useRef(params);
  const appliedSnapshotRef = useRef({
    rawInput: INITIAL_PRESET.rawInput,
    directed: INITIAL_PRESET.directed,
    weighted: INITIAL_PRESET.weighted,
  });

  graphRef.current = graph;
  algorithmIdRef.current = algorithmId;
  paramsRef.current = params;

  const stopServerSubscription = useCallback(() => {
    if (sseUnsubRef.current) {
      sseUnsubRef.current();
      sseUnsubRef.current = null;
    }
  }, []);

  const resetServerJob = useCallback(() => {
    serverRunSeqRef.current += 1;
    stopServerSubscription();
    setServerJobState({
      submitting: false,
      stage: '',
      cancelling: false,
      downloadingFormat: null,
      pairQuerying: false,
      job: null,
      error: '',
    });
  }, [stopServerSubscription]);

  const clearAccountScopedState = useCallback(() => {
    setSavedDrawerOpen(false);
    setHistoryDrawerOpen(false);
    setActiveSavedGraph(null);
    setActiveLargeGraph(null);
    setPreviewState(null);
    resetServerJob();
    setSaveGraphState({ saving: false, message: '', isError: false });
  }, [resetServerJob]);

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (prevUserIdRef.current !== nextUserId) {
      prevUserIdRef.current = nextUserId;
      clearAccountScopedState();
    }
  }, [user?.id, clearAccountScopedState]);

  useEffect(() => {
    const client = new AlgorithmWorkerClient();
    workerClientRef.current = client;
    return () => {
      stopServerSubscription();
      client.destroy();
      workerClientRef.current = null;
    };
  }, [stopServerSubscription]);

  useEffect(() => {
    let active = true;
    setSessionExpiredListener(() => {
      if (!active) return;
      setUser(null);
      clearAccountScopedState();
      setSessionNotice(
        'Phiên đăng nhập đã hết hạn. Ứng dụng đã chuyển về chế độ Khách và vẫn giữ nguyên đồ thị nhỏ hiện tại.'
      );
    });

    tryRestoreSession().then((res) => {
      if (!active) return;
      if (res.status === 'authenticated') {
        setUser(res.user);
        setBackendOffline(false);
      } else if (res.status === 'offline') {
        setBackendOffline(true);
      } else {
        setBackendOffline(false);
      }
    });

    return () => {
      active = false;
      setSessionExpiredListener(null);
    };
  }, [clearAccountScopedState]);

  const resetSimulation = useCallback(() => {
    workerClientRef.current?.cancelSoft();
    setIsPlaying(false);
    setRunStatus('IDLE');
    setResult(null);
    setFloydPairInfo(null);
    historyStoreRef.current = null;
    setHistoryVersion((v) => v + 1);
    setCurrentStep(0);
    setHistoryTruncated(false);
  }, []);

  const requireAuthentication = useCallback((reason) => {
    if (reason) setSessionNotice(reason);
    setAuthModalOpen(true);
  }, []);

  const applyParsedGraph = async (
    text,
    nextDirected,
    nextWeighted,
    displayLabelsOverride = null,
    parseOpts = {}
  ) => {
    const parsed = parseFlexibleGraphInput(text, {
      directed: nextDirected,
      weighted: nextWeighted,
      prevGraph: graphRef.current,
      // Saved label maps are keyed by the original vertex IDs.
      preserveVertexLabelCase: Boolean(displayLabelsOverride),
      ...parseOpts,
    });
    if (!parsed.ok || !parsed.graph) {
      setParseError(parsed.error);
      return false;
    }

    const effDirected =
      parsed.inferredDirected !== undefined ? parsed.inferredDirected : Boolean(nextDirected);
    const effWeighted =
      parsed.inferredWeighted !== undefined ? parsed.inferredWeighted : Boolean(nextWeighted);

    if (effDirected !== nextDirected) setDirected(effDirected);
    if (effWeighted !== nextWeighted) setWeighted(effWeighted);

    const id = ++requestRef.current;
    layoutClientRef.current?.cancel();
    if (displayLabelsOverride) {
      parsed.graph.displayLabels = { ...displayLabelsOverride };
    }
    setLayoutPending(true);
    setParseError(null);
    try {
      const next = await layoutClientRef.current.requestLayout(parsed.graph);
      if (id !== requestRef.current) return false;
      const isDfsCycleMode =
        algorithmIdRef.current === 'dfs' && (paramsRef.current?.dfsMode || 'cycle') === 'cycle';
      const rawClampedParams = clampParamsToGraph(paramsRef.current, parsed.graph.n, {
        allowEmptySource: isDfsCycleMode,
      });
      const clampedParams =
        rawClampedParams.dfsMode === 'path' && !hasTargetValue(rawClampedParams.target)
          ? { ...rawClampedParams, dfsMode: 'traversal' }
          : rawClampedParams;
      resetSimulation();
      resetServerJob();
      setActiveLargeGraph(null);
      setPreviewState(null);
      graphRef.current = parsed.graph;
      paramsRef.current = clampedParams;
      appliedSnapshotRef.current = {
        rawInput: text,
        directed: effDirected,
        weighted: effWeighted,
      };
      setGraph(parsed.graph);
      setParams(clampedParams);
      setPositions(next.positions);
      setLayout(next);
      setSessionNotice('');
      return true;
    } catch (e) {
      if (id === requestRef.current && e.name !== 'LayoutCancelledError') {
        setParseError({ reason: e.message, suggestion: 'Hãy thử nạp lại.' });
      }
      return false;
    } finally {
      if (id === requestRef.current) setLayoutPending(false);
    }
  };

  const ensureAppliedGraph = async () => {
    if (activeLargeGraph) return true;
    const snap = appliedSnapshotRef.current;
    if (
      snap &&
      snap.rawInput === rawInput &&
      snap.directed === directed &&
      snap.weighted === weighted
    ) {
      setParseError(null);
      return true;
    }
    return Boolean(await applyParsedGraph(rawInput, directed, weighted));
  };

  const renderPreviewSubgraphOnCanvas = useCallback(async (preview) => {
    if (!preview?.rawInput) {
      setPreviewState(null);
      return false;
    }
    const parsed = parseFlexibleGraphInput(preview.rawInput, {
      directed: Boolean(preview.directed),
      weighted: Boolean(preview.weighted),
    });
    if (!parsed.ok || !parsed.graph) return false;
    if (preview.displayLabels) {
      parsed.graph.displayLabels = { ...preview.displayLabels };
    }

    const id = ++requestRef.current;
    layoutClientRef.current?.cancel();
    setLayoutPending(true);
    try {
      const nextLayout = await layoutClientRef.current.requestLayout(parsed.graph);
      if (id !== requestRef.current) return false;
      setPreviewState({
        graph: parsed.graph,
        positions: nextLayout.positions,
        layout: nextLayout,
      });
      return true;
    } catch {
      return false;
    } finally {
      if (id === requestRef.current) setLayoutPending(false);
    }
  }, []);

  const handleDirectedChange = (nextDirected) => {
    setDirected(nextDirected);
    if (activeLargeGraph) {
      if (activeLargeGraph.localFile) {
        resetServerJob();
        setPreviewState(null);
        setActiveLargeGraph((prev) =>
          prev ? { ...prev, directed: nextDirected, needsReupload: true } : null
        );
      }
      return;
    }
    void applyParsedGraph(rawInput, nextDirected, weighted, null, { preferExplicitFlags: true });
  };

  const handleWeightedChange = (nextWeighted) => {
    setWeighted(nextWeighted);
    if (activeLargeGraph) {
      if (activeLargeGraph.localFile) {
        resetServerJob();
        setPreviewState(null);
        setActiveLargeGraph((prev) =>
          prev ? { ...prev, weighted: nextWeighted, needsReupload: true } : null
        );
      }
      return;
    }
    void applyParsedGraph(rawInput, directed, nextWeighted, null, { preferExplicitFlags: true });
  };

  const handleClearLargeGraph = () => {
    resetServerJob();
    setPreviewState(null);
    setParseError(null);
    setActiveLargeGraph(null);
    void applyParsedGraph(rawInput, directed, weighted);
  };

  const handleRequestUploadClick = () => {
    if (!user) {
      requireAuthentication('Đăng nhập để mở khóa tải file dữ liệu (.txt, .csv, .json) lên ứng dụng.');
      return false;
    }
    return true;
  };

  const handleSelectUploadFile = async (file, uploadOpts = null) => {
    if (!file) return false;
    if (!user) {
      requireAuthentication('Đăng nhập để mở khóa tải file dữ liệu (.txt, .csv, .json) lên ứng dụng.');
      return false;
    }
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      setParseError({
        line: null,
        reason: 'File vượt quá giới hạn tối đa 25 MB.',
        suggestion: 'Chọn file đồ thị có dung lượng <= 25 MB.',
      });
      return false;
    }

    const opts =
      typeof uploadOpts === 'string'
        ? { titleOverride: uploadOpts }
        : uploadOpts || {};

    setParseError(null);
    let effDirected = opts.explicitDirected !== undefined ? Boolean(opts.explicitDirected) : directed;
    let effWeighted = opts.explicitWeighted !== undefined ? Boolean(opts.explicitWeighted) : weighted;

    if (!opts.skipClientParse && file.size <= INLINE_FILE_PARSE_MAX_BYTES) {
      try {
        const text = await file.text();
        const classified = classifyUploadedFileText(text, { directed, weighted });
        if (classified.mode === 'error') {
          setParseError(classified.error);
          return false;
        }
        effDirected = classified.directed;
        effWeighted = classified.weighted;

        if (classified.mode === 'canvas') {
          setRawInput(text);
          setActiveSavedGraph(null);
          return Boolean(await applyParsedGraph(text, effDirected, effWeighted));
        }
      } catch (err) {
        setParseError({
          line: null,
          reason: err?.message || 'Không đọc được nội dung file.',
          suggestion: 'Đảm bảo file là văn bản UTF-8 (.txt, .csv, .json).',
        });
        return false;
      }
    }

    setUploadingFile(true);
    try {
      const uploaded = await uploadUserGraphFile({
        file,
        title: opts.titleOverride || file.name,
        directed: effDirected,
        weighted: effWeighted,
      });
      setBackendOffline(false);
      resetSimulation();
      resetServerJob();
      setPreviewState(null);
      setDirected(uploaded.directed);
      setWeighted(uploaded.weighted);
      const isCycleMode =
        algorithmIdRef.current === 'dfs' && (paramsRef.current?.dfsMode || 'cycle') === 'cycle';
      const nextParams = {
        source: isCycleMode ? '' : uploaded.firstVertexLabel || '1',
        target: '',
        dfsMode: isCycleMode ? 'cycle' : 'traversal',
      };
      paramsRef.current = nextParams;
      setParams(nextParams);
      setActiveLargeGraph({
        id: uploaded.id,
        title: uploaded.title,
        vertexCount: uploaded.vertexCount,
        edgeCount: uploaded.edgeCount,
        directed: uploaded.directed,
        weighted: uploaded.weighted,
        hasNegativeEdge: Boolean(uploaded.hasNegativeEdge),
        firstVertexLabel: uploaded.firstVertexLabel || '1',
        localFile: file,
        needsReupload: false,
      });
      setSessionNotice('');
      return true;
    } catch (err) {
      setParseError({
        line: null,
        reason: err?.message || 'Không thể tải file lớn lên máy chủ.',
        suggestion: 'Kiểm tra định dạng dữ liệu trong file và thử lại.',
      });
      return false;
    } finally {
      setUploadingFile(false);
    }
  };

  const ensureLargeGraphUploaded = async () => {
    if (!activeLargeGraph) throw new Error('Chưa có đồ thị lớn nào được nạp.');
    if (!activeLargeGraph.needsReupload || !activeLargeGraph.localFile) {
      return activeLargeGraph.id;
    }
    setUploadingFile(true);
    try {
      const reuploaded = await uploadUserGraphFile({
        file: activeLargeGraph.localFile,
        title: activeLargeGraph.title,
        directed,
        weighted,
        preferExplicitFlags: true,
      });
      setActiveLargeGraph((prev) =>
        prev
          ? {
              ...prev,
              id: reuploaded.id,
              vertexCount: reuploaded.vertexCount,
              edgeCount: reuploaded.edgeCount,
              directed: reuploaded.directed,
              weighted: reuploaded.weighted,
              hasNegativeEdge: Boolean(reuploaded.hasNegativeEdge),
              firstVertexLabel: reuploaded.firstVertexLabel || '1',
              needsReupload: false,
            }
          : null
      );
      return reuploaded.id;
    } finally {
      setUploadingFile(false);
    }
  };

  const handleRelayout = async () => {
    const targetGraph = activeLargeGraph ? previewState?.graph : graph;
    if (layoutPending || !targetGraph) return;
    const id = ++requestRef.current;
    setLayoutPending(true);
    try {
      const next = await layoutClientRef.current.requestLayout(targetGraph);
      if (id === requestRef.current) {
        if (activeLargeGraph) {
          setPreviewState((prev) =>
            prev ? { ...prev, positions: next.positions, layout: next } : null
          );
        } else {
          setPositions(next.positions);
          setLayout(next);
        }
      }
    } catch (e) {
      if (e.name !== 'LayoutCancelledError') {
        setParseError({ reason: e.message, suggestion: 'Thử sắp xếp lại.' });
      }
    } finally {
      if (id === requestRef.current) setLayoutPending(false);
    }
  };

  const handleSaveGraphToAccount = async (title) => {
    setSaveGraphState({ saving: true, message: '', isError: false });
    try {
      const saved = await saveUserGraph({
        title,
        rawInput,
        directed,
        weighted,
      });
      setBackendOffline(false);
      setActiveSavedGraph({
        id: saved.id,
        rawInput,
        directed,
        weighted,
      });
      setSaveGraphState({
        saving: false,
        message: `Đã lưu "${saved.title}" (${saved.vertexCount} đỉnh, ${saved.edgeCount} cạnh).`,
        isError: false,
      });
      return saved;
    } catch (err) {
      setSaveGraphState({
        saving: false,
        message: err?.message || 'Không lưu được đồ thị.',
        isError: true,
      });
      return null;
    }
  };

  const handleLoadSavedGraph = async (detail) => {
    const fitsCanvas =
      detail.rawInput != null &&
      detail.vertexCount <= LIMITS.MAX_VERTICES &&
      detail.edgeCount <= LIMITS.MAX_EDGES;

    if (fitsCanvas) {
      if (
        !(await applyParsedGraph(
          detail.rawInput,
          detail.directed,
          detail.weighted,
          detail.displayLabels
        ))
      ) {
        throw new Error('Không nạp được đồ thị. Đồ thị hiện tại được giữ nguyên.');
      }
      setRawInput(detail.rawInput);
      setDirected(detail.directed);
      setWeighted(detail.weighted);
      setActiveSavedGraph({
        id: detail.id,
        rawInput: detail.rawInput,
        directed: detail.directed,
        weighted: detail.weighted,
      });
      return;
    }

    resetSimulation();
    resetServerJob();
    setPreviewState(null);
    setParseError(null);
    setDirected(Boolean(detail.directed));
    setWeighted(Boolean(detail.weighted));
    const isCycleMode =
      algorithmIdRef.current === 'dfs' && (paramsRef.current?.dfsMode || 'cycle') === 'cycle';
    const nextParams = {
      source: isCycleMode ? '' : detail.firstVertexLabel || '1',
      target: '',
      dfsMode: isCycleMode ? 'cycle' : 'traversal',
    };
    paramsRef.current = nextParams;
    setParams(nextParams);
    setActiveLargeGraph({
      id: detail.id,
      title: detail.title,
      vertexCount: detail.vertexCount,
      edgeCount: detail.edgeCount,
      directed: Boolean(detail.directed),
      weighted: Boolean(detail.weighted),
      hasNegativeEdge: Boolean(detail.hasNegativeEdge),
      firstVertexLabel: detail.firstVertexLabel || '1',
      localFile: null,
      needsReupload: false,
    });
  };

  const handlePreviewSubgraphFromHistory = async (preview, job = null) => {
    if (!preview?.rawInput) return;
    if (activeLargeGraph && job?.userGraphId && job.userGraphId === activeLargeGraph.id) {
      await renderPreviewSubgraphOnCanvas(preview);
      return;
    }
    const displayText = reconstructPreviewTextWithLabels(preview);
    if (
      !(await applyParsedGraph(
        displayText,
        Boolean(preview.directed),
        Boolean(preview.weighted),
        preview.displayLabels
      ))
    ) {
      return;
    }
    setRawInput(displayText);
    setDirected(Boolean(preview.directed));
    setWeighted(Boolean(preview.weighted));
    setActiveSavedGraph(null);
    setSessionNotice(
      `Đang xem lát cắt kết quả (${preview.n} đỉnh, ${preview.edgeCount} cạnh) được trích xuất từ đồ thị lớn.`
    );
  };

  const handleApplyGeneratedGraph = async (generated) => {
    if (
      generated.n <= LIMITS.MAX_VERTICES &&
      generated.m <= LIMITS.MAX_EDGES
    ) {
      if (!(await applyParsedGraph(generated.rawInput, generated.directed, generated.weighted))) {
        return false;
      }
      setRawInput(generated.rawInput);
      setDirected(Boolean(generated.directed));
      setWeighted(Boolean(generated.weighted));
      setActiveSavedGraph(null);
      return true;
    }

    const genFile = new File(
      [generated.rawInput],
      `graph-${generated.n}v-${generated.m}e.txt`,
      { type: 'text/plain;charset=utf-8' }
    );
    return handleSelectUploadFile(genFile, {
      titleOverride: 'Đồ thị mẫu',
      skipClientParse: true,
      explicitDirected: Boolean(generated.directed),
      explicitWeighted: Boolean(generated.weighted),
    });
  };

  const applyCompletedLargeJob = useCallback(
    async (completedJob) => {
      setServerJobState((prev) => ({
        ...prev,
        submitting: false,
        stage: completedJob.status,
        job: completedJob,
      }));
      if (completedJob.status === 'COMPLETED' && completedJob.previewSubgraph?.rawInput) {
        await renderPreviewSubgraphOnCanvas(completedJob.previewSubgraph);
      }
    },
    [renderPreviewSubgraphOnCanvas]
  );

  const executeLargeGraphJob = async () => {
    if (!activeLargeGraph) return;
    const runSeq = ++serverRunSeqRef.current;
    stopServerSubscription();
    setPreviewState(null);
    setFloydPairInfo(null);
    setResult(null);
    setServerJobState({
      submitting: true,
      stage: 'PENDING',
      cancelling: false,
      downloadingFormat: null,
      pairQuerying: false,
      job: null,
      error: '',
    });

    try {
      const graphId = await ensureLargeGraphUploaded();
      if (runSeq !== serverRunSeqRef.current) return;

      const effectiveParams = buildEffectiveAlgoParams(
        algorithmId,
        algorithmId === 'hamilton' || algorithmId === 'prim'
          ? { ...paramsRef.current, source: activeLargeGraph.firstVertexLabel || '1' }
          : paramsRef.current
      );
      const created = await createServerJob({
        graphId,
        algorithmId,
        params: effectiveParams,
        cacheScope: 'SHARED',
      });
      if (runSeq !== serverRunSeqRef.current) return;

      if (TERMINAL_JOB_STATUSES.has(created.status)) {
        await applyCompletedLargeJob(created);
        return;
      }

      setServerJobState((prev) => ({
        ...prev,
        submitting: false,
        stage: created.status,
        job: created,
      }));

      let settled = false;
      const finalizeFromApi = async () => {
        if (settled || runSeq !== serverRunSeqRef.current) return;
        try {
          const latest = await getServerJob(created.id);
          if (settled || runSeq !== serverRunSeqRef.current) return;
          if (TERMINAL_JOB_STATUSES.has(latest.status)) {
            settled = true;
            stopServerSubscription();
            await applyCompletedLargeJob(latest);
          } else {
            setServerJobState((prev) => ({ ...prev, job: latest }));
          }
        } catch {
          // ignore transient poll error
        }
      };

      const unsub = subscribeServerJobProgress(
        created.id,
        (ev) => {
          if (settled || runSeq !== serverRunSeqRef.current) return;
          if (ev.stage) {
            setServerJobState((prev) => ({ ...prev, stage: ev.stage }));
          }
          if (TERMINAL_JOB_STATUSES.has(ev.status)) {
            void finalizeFromApi();
          }
        },
        () => {
          // fallback polling loop handles temporary SSE drop
        }
      );

      const pollInterval = window.setInterval(() => {
        if (settled || runSeq !== serverRunSeqRef.current) {
          window.clearInterval(pollInterval);
          return;
        }
        void finalizeFromApi();
      }, 900);

      sseUnsubRef.current = () => {
        settled = true;
        unsub();
        window.clearInterval(pollInterval);
      };
    } catch (err) {
      if (runSeq !== serverRunSeqRef.current) return;
      setServerJobState((prev) => ({
        ...prev,
        submitting: false,
        error: err?.message || 'Không thực thi được thuật toán trên đồ thị lớn.',
      }));
    }
  };

  const handleOpenCompare = async () => {
    if (activeLargeGraph) {
      setCompareOpen(true);
      return;
    }
    const synced = await ensureAppliedGraph();
    if (!synced) return;
    setCompareOpen(true);
  };

  const handleCancelServerJob = async (jobId) => {
    if (serverJobState.cancelling) return;
    setServerJobState((prev) => ({ ...prev, cancelling: true, error: '' }));
    try {
      const updated = await cancelServerJob(jobId);
      stopServerSubscription();
      setServerJobState((prev) => ({
        ...prev,
        cancelling: false,
        stage: updated.status,
        job: updated,
      }));
    } catch (err) {
      setServerJobState((prev) => ({
        ...prev,
        cancelling: false,
        error: err?.message || 'Không hủy được tác vụ.',
      }));
    }
  };

  const handleDownloadResult = async (format = 'json') => {
    if (activeLargeGraph && serverJobState.job?.id) {
      if (serverJobState.downloadingFormat) return;
      setServerJobState((prev) => ({ ...prev, downloadingFormat: format, error: '' }));
      try {
        await downloadServerJobResult(serverJobState.job.id, format);
      } catch (err) {
        setServerJobState((prev) => ({
          ...prev,
          error: err?.message || 'Không tải được file kết quả.',
        }));
      } finally {
        setServerJobState((prev) => ({ ...prev, downloadingFormat: null }));
      }
      return;
    }

    if (result && graphRef.current) {
      downloadLocalResultArtifact({
        result,
        graph: graphRef.current,
        algorithmId,
        params: buildEffectiveAlgoParams(
          algorithmId,
          algorithmId === 'hamilton' || algorithmId === 'prim'
            ? { ...paramsRef.current, source: 1 }
            : paramsRef.current
        ),
        format,
      });
    }
  };

  const handleQueryServerFloydPair = async (uRaw, vRaw) => {
    const jobId = serverJobState.job?.id;
    if (!jobId || serverJobState.pairQuerying) return;
    setServerJobState((prev) => ({ ...prev, pairQuerying: true, error: '' }));
    try {
      const pair = await queryFloydServerPair(jobId, String(uRaw).trim(), String(vRaw).trim());
      setFloydPairInfo(pair);
    } catch (err) {
      setServerJobState((prev) => ({
        ...prev,
        error: err?.message || 'Không truy vấn được cặp đỉnh.',
      }));
    } finally {
      setServerJobState((prev) => ({ ...prev, pairQuerying: false }));
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAccount();
      setSessionNotice('');
    } catch {
      setSessionNotice('Đã chuyển về chế độ Khách. Máy chủ chưa xác nhận đăng xuất.');
    } finally {
      setUser(null);
      clearAccountScopedState();
    }
  };

  const executeAlgorithm = async (fastMode) => {
    if (activeLargeGraph) {
      await executeLargeGraphJob();
      return;
    }

    if (!workerClientRef.current) return;
    const synced = await ensureAppliedGraph();
    if (!synced || !graphRef.current) return;
    const activeGraph = graphRef.current;
    const effectiveParams = buildEffectiveAlgoParams(
      algorithmId,
      algorithmId === 'hamilton' || algorithmId === 'prim'
        ? { ...paramsRef.current, source: 1 }
        : paramsRef.current
    );

    resetServerJob();
    setIsPlaying(false);
    setRunStatus('RUNNING');
    setResult(null);
    setFloydPairInfo(null);
    setHistoryTruncated(false);
    setCurrentStep(0);

    const store = new SimulationHistoryStore(activeGraph.n);
    historyStoreRef.current = store;
    setHistoryVersion((v) => v + 1);

    workerClientRef.current.startRun({
      algorithmId,
      graph: activeGraph,
      params: { ...effectiveParams, fastMode },
      limits: LIMITS,
      onChunk: (events, truncated) => {
        if (store.appendEvents(events) > 0) {
          setHistoryVersion((v) => v + 1);
        }
        if (truncated || store.truncated) setHistoryTruncated(true);
      },
      onDone: (finalRes, truncated) => {
        setResult(finalRes);
        setRunStatus(finalRes?.status || 'FOUND');
        if (truncated || store.truncated) setHistoryTruncated(true);
        if (!fastMode && store.length > 0) {
          setCurrentStep(1);
          setIsPlaying(true);
        } else {
          setCurrentStep(store.length);
          setIsPlaying(false);
        }
      },
      onCancelled: () => {
        setIsPlaying(false);
        setRunStatus('CANCELLED');
      },
      onError: (msg) => {
        setIsPlaying(false);
        setRunStatus('ERROR');
        setResult({
          status: 'ERROR',
          summaryKey: 'step.done',
          summaryParams: { detail: msg },
        });
      },
    });
  };

  const handleCancelRun = () => {
    if (activeLargeGraph && serverJobState.job?.id) {
      void handleCancelServerJob(serverJobState.job.id);
      return;
    }
    workerClientRef.current?.cancelHard();
  };

  const totalSteps = useMemo(
    () => (historyStoreRef.current ? historyStoreRef.current.length : 0),
    [historyVersion]
  );

  useEffect(() => {
    if (!isPlaying) return undefined;
    if (currentStep >= totalSteps) {
      setIsPlaying(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setCurrentStep((s) => Math.min(totalSteps, s + 1));
    }, speedMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, currentStep, totalSteps, speedMs]);

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (activeLargeGraph || totalSteps === 0) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep((s) => Math.min(totalSteps, s + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep((s) => Math.max(0, s - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalSteps, activeLargeGraph]);

  const simState = useMemo(() => {
    if (activeLargeGraph || !historyStoreRef.current || totalSteps === 0) return null;
    return historyStoreRef.current.getStateAt(currentStep);
  }, [activeLargeGraph, currentStep, totalSteps, historyVersion]);

  const handleSelectFloydPair = useCallback(
    (u, v) => {
      if (!result || result.algorithmId !== 'floyd_warshall') return;
      const pathRes = reconstructFloydPath(result, u, v);
      setFloydPairInfo({ u, v, ...pathRes });
    },
    [result]
  );

  const canvasGraph = activeLargeGraph ? previewState?.graph ?? null : graph;
  const canvasPositions = activeLargeGraph ? previewState?.positions ?? {} : positions;
  const canvasLayout = activeLargeGraph ? previewState?.layout ?? null : layout;

  const semanticOverlay = useMemo(() => {
    if (activeLargeGraph) {
      return previewState?.graph ? buildPreviewHighlightOverlay(previewState.graph) : null;
    }
    if (result && currentStep >= totalSteps && !isPlaying) {
      if (result.algorithmId === 'floyd_warshall' && floydPairInfo) {
        if (floydPairInfo.ok) {
          return buildResultSemanticOverlay({
            status: 'FOUND',
            pathVertices: floydPairInfo.pathVertices,
            pathEdgeIds: floydPairInfo.pathEdgeIds,
            focusResult: true,
          });
        }
        if (floydPairInfo.status === 'NEGATIVE_CYCLE') {
          return buildResultSemanticOverlay({
            status: 'NEGATIVE_CYCLE',
            affectedVertices: [floydPairInfo.u, floydPairInfo.v],
            focusResult: true,
          });
        }
      }
      return buildResultSemanticOverlay(result);
    }
    if (simState) {
      return {
        persistentVertices: simState.persistentVertices,
        persistentEdges: simState.persistentEdges,
        activeVertices: simState.activeVertices,
        activeEdges: simState.activeEdges,
        dimOthers: simState.dimOthers,
      };
    }
    return null;
  }, [activeLargeGraph, previewState, result, currentStep, totalSteps, isPlaying, simState, floydPairInfo]);

  const isServerJobBusy =
    Boolean(serverJobState.submitting) ||
    serverJobState.job?.status === 'PENDING' ||
    serverJobState.job?.status === 'RUNNING';

  const isAppRunning = runStatus === 'RUNNING' || layoutPending || isServerJobBusy;

  const { needsSource, needsTarget } = getAlgorithmInputRequirements(algorithmId, params);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-brand">
          <span className="header-logo" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="6" cy="6" r="3" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="12" cy="18" r="3" />
              <line x1="8.7" y1="7.5" x2="10.7" y2="15.3" />
              <line x1="15.3" y1="7.5" x2="13.3" y2="15.3" />
              <line x1="9" y1="6" x2="15" y2="6" />
            </svg>
          </span>
          <div className="header-brand-text">
            <h1>{VI.appTitle}</h1>
            <span className="header-tag">Interactive &amp; Scalable Graph Engine</span>
          </div>
        </div>
        <div className="header-actions">
          {user ? (
            <>
              <span className="header-badge" title={user.email}>
                <span className="status-dot" aria-hidden="true" />
                {user.name}
              </span>
              <button
                type="button"
                className="header-btn"
                onClick={() => setSavedDrawerOpen(true)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
                </svg>
                Đồ thị đã lưu
              </button>
              <button
                type="button"
                className="header-btn"
                onClick={() => setHistoryDrawerOpen(true)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                Lịch sử chạy
              </button>
              <button type="button" className="header-btn" onClick={handleLogout}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                Đăng xuất
              </button>
            </>
          ) : (
            <>
              <span className="header-badge">
                <span className={`status-dot ${backendOffline ? 'is-offline' : 'is-guest'}`} aria-hidden="true" />
                {backendOffline ? 'Khách (Offline)' : 'Chế độ Khách'}
              </span>
              <button
                type="button"
                className="header-btn primary"
                onClick={() => {
                  setSessionNotice('');
                  setAuthModalOpen(true);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  <polyline points="10 17 15 12 10 7" />
                  <line x1="15" y1="12" x2="3" y2="12" />
                </svg>
                Đăng nhập
              </button>
            </>
          )}
        </div>
      </header>

      {sessionNotice && (
        <div className="alert-box alert-warn session-banner" role="status">
          <span>{sessionNotice}</span>
          <button type="button" onClick={() => setSessionNotice('')}>
            Đóng
          </button>
        </div>
      )}

      <div className="mobile-tabs">
        <button
          type="button"
          className={mobileTab === 'input' ? 'primary' : ''}
          onClick={() => setMobileTab('input')}
        >
          Nhập &amp; Thuật toán
        </button>
        <button
          type="button"
          className={mobileTab === 'canvas' ? 'primary' : ''}
          onClick={() => setMobileTab('canvas')}
        >
          Đồ thị
        </button>
        <button
          type="button"
          className={mobileTab === 'result' ? 'primary' : ''}
          onClick={() => setMobileTab('result')}
        >
          Kết quả
        </button>
      </div>

      <main className={`workspace-grid ${isPresentation ? 'is-presentation' : ''}`}>
        <ControlPanel
          className={mobileTab !== 'input' ? 'mobile-hidden' : ''}
          rawInput={rawInput}
          onRawInputChange={setRawInput}
          directed={directed}
          onDirectedChange={handleDirectedChange}
          weighted={weighted}
          onWeightedChange={handleWeightedChange}
          parseError={parseError}
          graph={activeLargeGraph ? null : graph}
          largeGraph={
            activeLargeGraph
              ? {
                  ...activeLargeGraph,
                  hasLocalFile: Boolean(activeLargeGraph.localFile),
                  firstVertexLabel: activeLargeGraph.firstVertexLabel || '1',
                }
              : null
          }
          uploadingFile={uploadingFile}
          onClearLargeGraph={handleClearLargeGraph}
          onSelectUploadFile={handleSelectUploadFile}
          onRequestUploadClick={handleRequestUploadClick}
          onSearchLargeVertices={
            activeLargeGraph?.id
              ? (q) => searchUserGraphVertices(activeLargeGraph.id, { q, limit: 50 })
              : null
          }
          displayLabels={graph?.displayLabels ?? null}
          onOpenGenerator={() => setGeneratorOpen(true)}
          onOpenCompare={handleOpenCompare}
          onApplyInput={() => {
            void applyParsedGraph(rawInput, directed, weighted);
          }}
          algorithmId={algorithmId}
          onAlgorithmChange={(id) => {
            resetSimulation();
            resetServerJob();
            algorithmIdRef.current = id;
            setAlgorithmId(id);
          }}
          onAlgorithmSelectionChange={(nextId, nextParams) => {
            resetSimulation();
            resetServerJob();
            algorithmIdRef.current = nextId;
            setAlgorithmId(nextId);
            paramsRef.current = nextParams;
            setParams(nextParams);
          }}
          params={params}
          onParamsChange={(nextParams) => {
            resetSimulation();
            resetServerJob();
            paramsRef.current = nextParams;
            setParams(nextParams);
          }}
          onRunSimulation={() => executeAlgorithm(false)}
          onRunFast={() => executeAlgorithm(true)}
          isRunning={isAppRunning}
          layoutPending={layoutPending}
          user={user}
          onSaveGraphToAccount={async (title) => Boolean(await handleSaveGraphToAccount(title))}
          saveGraphState={saveGraphState}
          onOpenSavedGraphs={() => setSavedDrawerOpen(true)}
        />

        <section className={`main-stage ${mobileTab !== 'canvas' ? 'mobile-hidden' : ''}`}>
          <GraphCanvas
            graph={canvasGraph}
            positions={canvasPositions}
            layout={canvasLayout}
            layoutPending={layoutPending}
            onRelayout={handleRelayout}
            semanticOverlay={semanticOverlay}
            isSimulating={isAppRunning || isPlaying}
            isPresentation={isPresentation}
            onTogglePresentation={() => setIsPresentation((p) => !p)}
            onPositionsChange={(nextPos) => {
              if (activeLargeGraph) {
                setPreviewState((prev) => (prev ? { ...prev, positions: nextPos } : null));
              } else {
                setPositions(nextPos);
              }
            }}
            controllerRef={controllerRef}
            isPreviewSubgraph={Boolean(activeLargeGraph && previewState?.graph)}
            largeGraphMeta={activeLargeGraph}
            canPickSource={needsSource}
            canPickTarget={needsTarget}
            sourceOptional={algorithmId === 'dfs' && (params.dfsMode || 'cycle') === 'cycle'}
            currentSource={params.source}
            currentTarget={params.target}
            onPickSource={(val) => {
              resetSimulation();
              resetServerJob();
              setParams((prev) => {
                const next = { ...prev, source: val };
                paramsRef.current = next;
                return next;
              });
            }}
            onPickTarget={(val) => {
              resetSimulation();
              resetServerJob();
              setParams((prev) => {
                const next = { ...prev, target: val };
                if (algorithmId === 'dfs' && getTaskCategory(algorithmId, prev) === 'path') {
                  next.dfsMode = hasTargetValue(val) ? 'path' : 'traversal';
                }
                paramsRef.current = next;
                return next;
              });
            }}
          />

          <PlayerBar
            totalSteps={totalSteps}
            currentStep={currentStep}
            isPlaying={isPlaying}
            isRunning={isAppRunning}
            speedMs={speedMs}
            onSpeedChange={setSpeedMs}
            onTogglePlay={() => {
              if (currentStep >= totalSteps && totalSteps > 0) setCurrentStep(0);
              setIsPlaying((p) => !p);
            }}
            onPrev={() => {
              setIsPlaying(false);
              setCurrentStep((s) => Math.max(0, s - 1));
            }}
            onNext={() => {
              setIsPlaying(false);
              setCurrentStep((s) => Math.min(totalSteps, s + 1));
            }}
            onReset={() => {
              setIsPlaying(false);
              setCurrentStep(0);
            }}
            onSeekStep={(nextStep) => {
              setIsPlaying(false);
              setCurrentStep(Math.max(0, Math.min(totalSteps, nextStep)));
            }}
            onRerun={() => executeAlgorithm(false)}
            onCancelRun={handleCancelRun}
            historyTruncated={historyTruncated}
            hiddenOrLocked={Boolean(activeLargeGraph)}
          />
        </section>

        <ResultPanel
          className={mobileTab !== 'result' ? 'mobile-hidden' : ''}
          status={runStatus}
          graph={activeLargeGraph ? null : graph}
          result={activeLargeGraph ? null : result}
          simState={simState}
          isSimulating={isAppRunning || isPlaying}
          floydPairInfo={floydPairInfo}
          onSelectFloydPair={handleSelectFloydPair}
          serverJobState={activeLargeGraph ? serverJobState : null}
          onCancelServerJob={handleCancelServerJob}
          onDownloadResult={handleDownloadResult}
          onQueryServerFloydPair={handleQueryServerFloydPair}
          historyTruncated={historyTruncated}
        />
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setBackendOffline(false);
          setSessionNotice('');
        }}
      />

      {user && (
        <>
          <SavedGraphsDrawer
            key={`saved-${user.id}`}
            isOpen={savedDrawerOpen}
            onClose={() => setSavedDrawerOpen(false)}
            onLoadGraph={handleLoadSavedGraph}
            onDeleteGraph={(deletedId) => {
              setActiveSavedGraph((prev) => (prev?.id === deletedId ? null : prev));
              if (activeLargeGraph?.id === deletedId) {
                handleClearLargeGraph();
              }
            }}
          />

          <JobHistoryDrawer
            key={`history-${user.id}`}
            isOpen={historyDrawerOpen}
            onClose={() => setHistoryDrawerOpen(false)}
            onPreviewSubgraph={handlePreviewSubgraphFromHistory}
          />
        </>
      )}

      <GraphGeneratorModal
        isOpen={generatorOpen}
        onClose={() => setGeneratorOpen(false)}
        onApplyGenerated={handleApplyGeneratedGraph}
        directed={directed}
        weighted={weighted}
        user={user}
        onRequireAuth={requireAuthentication}
      />

      <CompareAlgorithmsModal
        isOpen={compareOpen}
        onClose={() => setCompareOpen(false)}
        graph={activeLargeGraph ? null : graph}
        largeGraph={activeLargeGraph}
        ensureLargeGraphUploaded={ensureLargeGraphUploaded}
        params={params}
      />
    </div>
  );
}
