import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIMITS } from './config/limits.js';
import { VI } from './config/vi.js';
import { PRESETS } from './data/presets.js';
import { getInputExample } from './data/inputExamples.js';
import { LayoutClient } from './visual/layoutClient.js';
import { parseGraphInput } from './graph/graphParser.js';

import { AlgorithmWorkerClient } from './engine/workerClient.js';
import {
  SimulationHistoryStore,
  buildResultSemanticOverlay,
} from './engine/simulationPlayer.js';
import { reconstructFloydPath } from './algorithms/floydWarshall.js';
import ControlPanel from './components/ControlPanel.jsx';
import GraphCanvas from './components/GraphCanvas.jsx';
import PlayerBar from './components/PlayerBar.jsx';
import ResultPanel from './components/ResultPanel.jsx';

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

  const applyParsedGraph = async (text, nextDirected, nextWeighted) => {
    const id=++requestRef.current;
    layoutClientRef.current?.cancel();
    const parsed=parseGraphInput(text,{directed:nextDirected,weighted:nextWeighted,prevGraph:graph});
    if(!parsed.ok){setParseError(parsed.error);setLayoutPending(false);return;}
    setLayoutPending(true);setParseError(null);
    try {
      const next=await layoutClientRef.current.requestLayout(parsed.graph);
      if(id!==requestRef.current)return;
      resetSimulation();setGraph(parsed.graph);setPositions(next.positions);setLayout(next);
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
        <div>
          <h1>{VI.appTitle}</h1>
          <div className="subtitle">{VI.appSubtitle}</div>
        </div>
        <div className="header-actions">
          <span className="subtitle">
            {VI.statusLabels[runStatus] || runStatus}
          </span>
        </div>
      </header>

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
          isRunning={runStatus === 'RUNNING' || layoutPending}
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
    </div>
  );
}
