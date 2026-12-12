import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIMITS } from './config/limits.js';
import { VI } from './config/vi.js';
import { PRESETS } from './data/presets.js';
import { getInputExample } from './data/inputExamples.js';
import { LayoutClient } from './visual/layoutClient.js';
import { parseGraphInput } from '@prj/graph-core/graphParser';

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
import LargeJobPanel from './components/LargeJobPanel.jsx';
import GraphGeneratorModal from './components/GraphGeneratorModal.jsx';
import CompareAlgorithmsModal from './components/CompareAlgorithmsModal.jsx';
import { setSessionExpiredListener } from './services/apiClient.js';
import { logoutAccount, tryRestoreSession } from './services/authService.js';
import { saveUserGraph } from './services/graphService.js';
import {
  cancelServerJob,
  createServerJob,
  downloadServerJobResult,
  getServerJob,
} from './services/jobService.js';

const INITIAL_PRESET = PRESETS[0];

export default function App() {
  const [rawInput, setRawInput] = useState(INITIAL_PRESET.rawInput);
  const [directed, setDirected] = useState(INITIAL_PRESET.directed);
  const [weighted, setWeighted] = useState(INITIAL_PRESET.weighted);
  const [parseError, setParseError] = useState(null);

  const [graph, setGraph] = useState(() =>
    parseGraphInput(INITIAL_PRESET.rawInput, {
      directed: INITIAL_PRESET.directed,
      weighted: INITIAL_PRESET.weighted,
    }).graph
  );
  const [positions,setPositions]=useState({});
  const [layout,setLayout]=useState(null);
  const [layoutPending,setLayoutPending]=useState(true);
  const layoutClientRef=useRef(null);
  const requestRef=useRef(0);
  useEffect(()=>{const client=new LayoutClient();layoutClientRef.current=client;
    client.requestLayout(graph).then(r=>{setPositions(r.positions);setLayout(r);setLayoutPending(false);}).catch(e=>{if(e.name!=='LayoutCancelledError'){setParseError({reason:e.message,suggestion:'Thử nạp lại đồ thị.'});setLayoutPending(false);}});
    return()=>{requestRef.current++;client.destroy();};
  },[]);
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
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mobileTab, setMobileTab] = useState('canvas');

  // Tài khoản & lưu đồ thị (Guest mode mặc định hoạt động ngay cả khi backend tắt)
  const [user, setUser] = useState(null);
  const [backendOffline, setBackendOffline] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [savedDrawerOpen, setSavedDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [largeJobOpen, setLargeJobOpen] = useState(false);
  const [largeSavedGraph, setLargeSavedGraph] = useState(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');
  const [saveGraphState, setSaveGraphState] = useState({ saving: false, message: '', isError: false });
  const [activeSavedGraph, setActiveSavedGraph] = useState(null);
  const [privateCache, setPrivateCache] = useState(false);
  const [serverJobState, setServerJobState] = useState({ submitting: false, job: null, error: '' });

  const controllerRef = useRef(null);
  const workerClientRef = useRef(null);
  const historyStoreRef = useRef(null);

  // Khởi tạo Worker client + cleanup đúng chuẩn React Strict Mode
  useEffect(() => {
    const client = new AlgorithmWorkerClient();
    workerClientRef.current = client;
    return () => {
      client.destroy();
      workerClientRef.current = null;
    };
  }, []);

  // Khôi phục phiên đăng nhập từ HttpOnly cookie (nếu backend đang bật) và lắng nghe hết phiên
  useEffect(() => {
    let active = true;
    setSessionExpiredListener(() => {
      if (!active) return;
      setUser(null);
      setSavedDrawerOpen(false);
      setHistoryDrawerOpen(false);
      setSessionNotice('Phiên đăng nhập đã hết hạn. Ứng dụng đã chuyển về chế độ Khách và vẫn giữ nguyên đồ thị hiện tại.');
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
  }, []);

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

  const applyParsedGraph = async (text, nextDirected, nextWeighted, displayLabels = null) => {
    const id=++requestRef.current;
    layoutClientRef.current?.cancel();
    const parsed=parseGraphInput(text,{directed:nextDirected,weighted:nextWeighted,prevGraph:graph});
    if(!parsed.ok){setParseError(parsed.error);setLayoutPending(false);return false;}
    if (displayLabels) parsed.graph.displayLabels = { ...displayLabels };
    setLayoutPending(true);setParseError(null);
    try {
      const next=await layoutClientRef.current.requestLayout(parsed.graph);
      if(id!==requestRef.current)return false;
      resetSimulation();setGraph(parsed.graph);setPositions(next.positions);setLayout(next);
      setSessionNotice('');
      return true;
    } catch(e){if(id===requestRef.current&&e.name!=='LayoutCancelledError')setParseError({reason:e.message,suggestion:'Hãy thử nạp lại.'});}
    finally {if(id===requestRef.current)setLayoutPending(false);}
  };
  const handleUseExample=()=>{
    const p=getInputExample({directed,weighted});
    setRawInput(p.rawInput);
    applyParsedGraph(p.rawInput,p.directed,p.weighted);
  };
  const handleDirectedChange=setDirected;
  const handleWeightedChange=setWeighted;
  const handleRelayout=async()=>{
    if(layoutPending)return;
    const id=++requestRef.current;setLayoutPending(true);
    try {const next=await layoutClientRef.current.requestLayout(graph);if(id===requestRef.current){setPositions(next.positions);setLayout(next);}}
    catch(e){if(e.name!=='LayoutCancelledError')setParseError({reason:e.message,suggestion:'Thử sắp xếp lại.'});}
    finally{if(id===requestRef.current)setLayoutPending(false);}
  };

  // Theo dõi trạng thái server job đang chạy
  useEffect(() => {
    const job = serverJobState.job;
    if (!job || (job.status !== 'PENDING' && job.status !== 'RUNNING')) {
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const updated = await getServerJob(job.id);
        if (!cancelled) {
          setServerJobState((prev) => ({ ...prev, job: updated }));
        }
      } catch {
        // Bỏ qua lỗi polling tạm thời
      }
    }, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [serverJobState.job]);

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
    if (detail.rawInput == null || detail.vertexCount > LIMITS.MAX_VERTICES || detail.edgeCount > LIMITS.MAX_EDGES) {
      throw new Error('Đồ thị vượt giới hạn canvas (200 đỉnh, 1000 cạnh). Dùng Chạy đồ thị lớn để chạy trên server và xem preview.');
    }
    if (!await applyParsedGraph(detail.rawInput, detail.directed, detail.weighted, detail.displayLabels)) {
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
  };

  const handlePreviewSubgraph = async (preview) => {
    if (!preview?.rawInput) return;
    if (!await applyParsedGraph(preview.rawInput, Boolean(preview.directed), Boolean(preview.weighted), preview.displayLabels)) return;
    setRawInput(preview.rawInput);
    setDirected(Boolean(preview.directed));
    setWeighted(Boolean(preview.weighted));
    setActiveSavedGraph(null);
    setSessionNotice(
      `Đang xem đồ thị kết quả con (${preview.n} đỉnh, ${preview.edgeCount} cạnh) được trích xuất từ đồ thị lớn.`
    );
  };

  const handleApplyGeneratedGraph = async (generated) => {
    if (!await applyParsedGraph(generated.rawInput, generated.directed, generated.weighted)) return false;
    setRawInput(generated.rawInput);
    setDirected(Boolean(generated.directed));
    setWeighted(Boolean(generated.weighted));
    setActiveSavedGraph(null);
    return true;
  };

  const handleRunServerJob = async () => {
    setServerJobState({ submitting: true, job: null, error: '' });
    try {
      let graphId = activeSavedGraph?.id;
      const matchesActive =
        activeSavedGraph &&
        activeSavedGraph.rawInput === rawInput &&
        activeSavedGraph.directed === directed &&
        activeSavedGraph.weighted === weighted;

      if (!matchesActive) {
        const saved = await saveUserGraph({
          title: `Chạy ${algorithmId} (${new Date().toLocaleTimeString('vi-VN')})`,
          rawInput,
          directed,
          weighted,
        });
        graphId = saved.id;
        setActiveSavedGraph({
          id: saved.id,
          rawInput,
          directed,
          weighted,
        });
      }

      const job = await createServerJob({
        graphId,
        algorithmId,
        params,
        cacheScope: privateCache ? 'PRIVATE' : 'SHARED',
      });
      setServerJobState({ submitting: false, job, error: '' });
    } catch (err) {
      setServerJobState({
        submitting: false,
        job: null,
        error: err?.message || 'Không gửi được tác vụ lên server.',
      });
    }
  };

  const handleCancelServerJob = async (jobId) => {
    try {
      const updated = await cancelServerJob(jobId);
      setServerJobState((prev) => ({ ...prev, job: updated, error: '' }));
    } catch (err) {
      setServerJobState((prev) => ({
        ...prev,
        error: err?.message || 'Không hủy được tác vụ.',
      }));
    }
  };

  const handleDownloadServerJob = async (jobId) => {
    try {
      await downloadServerJobResult(jobId);
    } catch (err) {
      setServerJobState((prev) => ({
        ...prev,
        error: err?.message || 'Không tải được file kết quả.',
      }));
    }
  };

  const handleLogout = async () => {
    await logoutAccount();
    setUser(null);
    setSavedDrawerOpen(false);
    setHistoryDrawerOpen(false);
    setActiveSavedGraph(null);
    setServerJobState({ submitting: false, job: null, error: '' });
    setSaveGraphState({ saving: false, message: '', isError: false });
  };
  const executeAlgorithm = useCallback(
    (fastMode) => {
      if (!graph || !workerClientRef.current) return;
      setIsPlaying(false);
      setRunStatus('RUNNING');
      setResult(null);
      setFloydPairInfo(null);
      setHistoryTruncated(false);
      setCurrentStep(0);

      const store = new SimulationHistoryStore(graph.n);
      historyStoreRef.current = store;
      setHistoryVersion((v) => v + 1);

      workerClientRef.current.startRun({
        algorithmId,
        graph,
        params: { ...params, fastMode },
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
    },
    [algorithmId, graph, params]
  );

  const handleCancelRun = () => {
    workerClientRef.current?.cancelHard();
  };

  const totalSteps = useMemo(
    () => (historyStoreRef.current ? historyStoreRef.current.length : 0),
    [historyVersion]
  );

  // Tự động phát bước chạy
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

  // Phím tắt an toàn (Space, Left, Right, Home)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('[role="dialog"]')) return;
      if (totalSteps === 0) return;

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
  }, [totalSteps]);

  const simState = useMemo(() => {
    if (!historyStoreRef.current) return null;
    if (currentStep === 0 && totalSteps === 0 && !result) return null;
    return historyStoreRef.current.getStateAt(currentStep);
  }, [currentStep, totalSteps, result, historyVersion]);

  const handleSelectFloydPair = useCallback(
    (u, v) => {
      if (!result || result.algorithmId !== 'floyd_warshall') return;
      const pathRes = reconstructFloydPath(result, u, v);
      setFloydPairInfo({ u, v, ...pathRes });
    },
    [result]
  );

  const semanticOverlay = useMemo(() => {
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
  }, [result, currentStep, totalSteps, isPlaying, simState, floydPairInfo]);

  return (
    <div className={`app-shell ${reduceMotion ? 'reduce-motion' : ''}`}>
      <header className="app-header">
        <h1>{VI.appTitle}</h1>
        <div className="header-actions">
          {user ? (
            <>
              <span className="header-badge" title={user.email}>
                {user.name}
              </span>
              <button
                type="button"
                className="header-btn"
                onClick={() => setLargeJobOpen(true)}
              >
                File lớn
              </button>
              <button
                type="button"
                className="header-btn"
                onClick={() => setSavedDrawerOpen(true)}
              >
                Đồ thị đã lưu
              </button>
              <button
                type="button"
                className="header-btn"
                onClick={() => setHistoryDrawerOpen(true)}
              >
                Lịch sử chạy
              </button>
              <button type="button" className="header-btn" onClick={handleLogout}>
                Đăng xuất
              </button>
            </>
          ) : (
            <>
              <span className="header-badge">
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
          graph={graph}
          onUseExample={handleUseExample}
          onOpenGenerator={() => setGeneratorOpen(true)}
          onOpenCompare={() => setCompareOpen(true)}
          onOpenLargeUpload={() => setLargeJobOpen(true)}
          onApplyInput={() => {
            applyParsedGraph(rawInput, directed, weighted);
          }}
          algorithmId={algorithmId}
          onAlgorithmChange={(id) => {
            resetSimulation();
            setAlgorithmId(id);
          }}
          params={params}
          onParamsChange={(nextParams) => {
            resetSimulation();
            setParams(nextParams);
          }}
          onRunSimulation={() => executeAlgorithm(false)}
          onRunFast={() => executeAlgorithm(true)}
          onRunServer={handleRunServerJob}
          serverJob={serverJobState}
          privateCache={privateCache}
          onPrivateCacheChange={setPrivateCache}
          onCancelServerJob={handleCancelServerJob}
          onDownloadServerJob={handleDownloadServerJob}
          onOpenJobHistory={() => setHistoryDrawerOpen(true)}
          isRunning={runStatus === 'RUNNING' || layoutPending}
          user={user}
          onSaveGraphToAccount={async (title) => Boolean(await handleSaveGraphToAccount(title))}
          saveGraphState={saveGraphState}
          onOpenSavedGraphs={() => setSavedDrawerOpen(true)}
        />

        <section className={`main-stage ${mobileTab !== 'canvas' ? 'mobile-hidden' : ''}`}>
          <GraphCanvas
            graph={graph}
            positions={positions}
            layout={layout}
            layoutPending={layoutPending}
            onRelayout={handleRelayout}
            semanticOverlay={semanticOverlay}

            isSimulating={runStatus === 'RUNNING' || isPlaying}
            isPresentation={isPresentation}
            onTogglePresentation={() => setIsPresentation((p) => !p)}
            onPositionsChange={setPositions}

            controllerRef={controllerRef}
          />

          <PlayerBar
            totalSteps={totalSteps}
            currentStep={currentStep}
            isPlaying={isPlaying}
            isRunning={runStatus === 'RUNNING' || layoutPending}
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
            onRerun={() => executeAlgorithm(false)}
            onCancelRun={handleCancelRun}
            historyTruncated={historyTruncated}
          />
        </section>

        <ResultPanel
          className={mobileTab !== 'result' ? 'mobile-hidden' : ''}
          status={runStatus}
          result={result}
          simState={simState}
          isSimulating={runStatus === 'RUNNING' || isPlaying}
          floydPairInfo={floydPairInfo}
          onSelectFloydPair={handleSelectFloydPair}
          historyTruncated={historyTruncated}
          reduceMotion={reduceMotion}
          onToggleReduceMotion={setReduceMotion}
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

      <SavedGraphsDrawer
        isOpen={savedDrawerOpen}
        onClose={() => setSavedDrawerOpen(false)}
        onLoadGraph={handleLoadSavedGraph}
        onRunServerGraph={(saved) => {
          setLargeSavedGraph(saved);
          setSavedDrawerOpen(false);
          setLargeJobOpen(true);
        }}
      />

      <JobHistoryDrawer
        isOpen={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        onPreviewSubgraph={handlePreviewSubgraph}
      />

      <LargeJobPanel
        isOpen={largeJobOpen}
        initialGraph={largeSavedGraph}
        onClose={() => setLargeJobOpen(false)}
        onPreviewSubgraph={handlePreviewSubgraph}
      />

      <GraphGeneratorModal
        isOpen={generatorOpen}
        onClose={() => setGeneratorOpen(false)}
        onApplyGenerated={handleApplyGeneratedGraph}
      />

      <CompareAlgorithmsModal
        isOpen={compareOpen}
        onClose={() => setCompareOpen(false)}
        graph={graph}
        params={params}
      />
    </div>
  );
}
