import React, { useEffect, useRef, useState } from 'react';
import { COMPARE_ALGORITHM_IDS } from '../config/algorithmCatalog.js';
import { ComparisonClient } from '../engine/comparisonClient.js';
import { cancelServerJob, createServerJob, getServerJob } from '../services/jobService.js';
import { VI, formatMessage } from '../config/vi.js';
import {
  buildEffectiveAlgoParams,
  formatDisplayMessageParams,
  formatVertexLabel,
} from '../utils/vertexLabels.js';
import { useModalDialog } from '../utils/useModalDialog.js';

const TERMINAL_JOB_STATUSES = new Set(['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED']);

export function buildCompareAlgoParams(
  algoId,
  params = {},
  { dfsMode = 'cycle', isLargeMode = false, largeGraph = null } = {}
) {
  const base = algoId === 'dfs' ? { ...params, dfsMode } : { ...params };
  const hasSource =
    base.source !== undefined && base.source !== null && String(base.source).trim() !== '';
  const fallbackSource = isLargeMode ? (largeGraph?.firstVertexLabel || '1') : 1;

  if (algoId === 'prim' || algoId === 'hamilton') {
    base.source = fallbackSource;
  } else if (
    isLargeMode &&
    !hasSource &&
    algoId !== 'kruskal' &&
    !(algoId === 'dfs' && dfsMode === 'cycle')
  ) {
    base.source = fallbackSource;
  }

  return buildEffectiveAlgoParams(algoId, base);
}

async function waitForJobCompletion(jobId, shouldStop) {
  let current = await getServerJob(jobId);
  while (!TERMINAL_JOB_STATUSES.has(current.status)) {
    if (shouldStop()) {
      const err = new Error('Đã hủy so sánh');
      err.name = 'AbortError';
      throw err;
    }
    await new Promise((r) => setTimeout(r, 250));
    if (shouldStop()) {
      const err = new Error('Đã hủy so sánh');
      err.name = 'AbortError';
      throw err;
    }
    current = await getServerJob(jobId);
  }
  return current;
}

function mapServerJobToCompareCard(job) {
  const sum = job.summaryJson || {};
  const mappedStatus =
    job.status === 'COMPLETED'
      ? sum.status || 'FOUND'
      : job.status === 'TIMEOUT'
        ? 'LIMIT_REACHED'
        : job.status === 'CANCELLED'
          ? 'CANCELLED'
          : 'ERROR';

  return {
    ...sum,
    status: mappedStatus,
    algorithmId: job.resolvedAlgorithmId || sum.algorithmId,
    computeMs: sum.computeTimeMs ?? 0,
    cacheHit: Boolean(job.cacheHit),
    errorMessage: job.errorMessage || null,
  };
}

export default function CompareAlgorithmsModal({
  isOpen,
  onClose,
  graph,
  largeGraph = null,
  ensureLargeGraphUploaded,
  params,
}) {
  const [algoA, setAlgoA] = useState('bfs');
  const [algoB, setAlgoB] = useState('dijkstra');
  const hasTarget =
    params?.target !== undefined && params?.target !== null && String(params.target).trim() !== '';
  const [dfsMode, setDfsMode] = useState(() =>
    hasTarget ? 'path' : params?.dfsMode || 'cycle'
  );
  const [comparison, setComparison] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const clientRef = useRef(null);
  const activeServerJobIdsRef = useRef([]);
  const runRef = useRef(0);
  const dialogRef = useRef(null);
  const algoASelectRef = useRef(null);

  const isLargeMode = Boolean(!graph && largeGraph);

  const abortInFlightRuns = () => {
    runRef.current += 1;
    clientRef.current?.cancel();
    clientRef.current = null;
    const ids = [...activeServerJobIdsRef.current];
    activeServerJobIdsRef.current = [];
    if (ids.length > 0) {
      void Promise.allSettled(ids.map((id) => cancelServerJob(id)));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      abortInFlightRuns();
      setRunning(false);
      return;
    }
    const nextHasTarget =
      params?.target !== undefined && params?.target !== null && String(params.target).trim() !== '';
    setDfsMode(nextHasTarget ? 'path' : params?.dfsMode || 'cycle');
    setComparison(null);
    setError('');
    setRunning(false);
  }, [isOpen]);

  useEffect(() => () => abortInFlightRuns(), []);

  const handleCancel = async () => {
    runRef.current += 1;
    clientRef.current?.cancel();
    const ids = [...activeServerJobIdsRef.current];
    activeServerJobIdsRef.current = [];
    setRunning(false);
    await Promise.allSettled(ids.map((id) => cancelServerJob(id)));
  };

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    initialFocusRef: algoASelectRef,
    closeDisabled: running,
  });

  if (!isOpen) return null;

  const handleCompare = async () => {
    if (!graph && !largeGraph) return;
    const runId = ++runRef.current;
    setRunning(true);
    setComparison(null);
    setError('');

    const paramsA = buildCompareAlgoParams(algoA, params, { dfsMode, isLargeMode, largeGraph });
    const paramsB = buildCompareAlgoParams(algoB, params, { dfsMode, isLargeMode, largeGraph });

    try {
      if (isLargeMode) {
        const graphId = ensureLargeGraphUploaded
          ? await ensureLargeGraphUploaded()
          : largeGraph.id;
        if (runId !== runRef.current) return;

        const [settledA, settledB] = await Promise.allSettled([
          createServerJob({ graphId, algorithmId: algoA, params: paramsA }),
          createServerJob({ graphId, algorithmId: algoB, params: paramsB }),
        ]);

        const createdJobs = [settledA, settledB]
          .filter((s) => s.status === 'fulfilled')
          .map((s) => s.value);

        const nonTerminalIds = createdJobs
          .filter((j) => !TERMINAL_JOB_STATUSES.has(j.status))
          .map((j) => j.id);

        if (runId !== runRef.current) {
          if (nonTerminalIds.length > 0) {
            await Promise.allSettled(nonTerminalIds.map((id) => cancelServerJob(id)));
          }
          return;
        }

        activeServerJobIdsRef.current = nonTerminalIds;

        const fatalRejection = [settledA, settledB].find(
          (s) => s.status === 'rejected' && s.reason?.code !== 'ALGORITHM_NOT_APPLICABLE'
        );
        if (fatalRejection && fatalRejection.status === 'rejected') {
          const toCancel = [...activeServerJobIdsRef.current];
          activeServerJobIdsRef.current = [];
          await Promise.allSettled(toCancel.map((id) => cancelServerJob(id)));
          throw fatalRejection.reason;
        }

        const resolveSlotCard = async (settled, slotAlgoId) => {
          if (settled.status === 'rejected') {
            return {
              status: 'NOT_APPLICABLE',
              algorithmId: slotAlgoId,
              computeMs: 0,
              cacheHit: false,
              errorMessage: settled.reason?.message || 'Thuật toán không áp dụng cho đồ thị này.',
            };
          }
          const created = settled.value;
          const finished = TERMINAL_JOB_STATUSES.has(created.status)
            ? created
            : await waitForJobCompletion(created.id, () => runId !== runRef.current);
          return mapServerJobToCompareCard(finished);
        };

        const [cardA, cardB] = await Promise.all([
          resolveSlotCard(settledA, algoA),
          resolveSlotCard(settledB, algoB),
        ]);

        activeServerJobIdsRef.current = [];
        if (runId === runRef.current) {
          setComparison({
            algoA,
            algoB,
            resA: cardA,
            resB: cardB,
          });
        }
        return;
      }

      clientRef.current ??= new ComparisonClient();
      const next = await clientRef.current.run({
        graph,
        params,
        paramsA,
        paramsB,
        algoA,
        algoB,
      });
      if (runId === runRef.current) setComparison(next);
    } catch (err) {
      if (runId === runRef.current && err?.name !== 'AbortError') {
        setError(err?.message || 'Không thể chạy đối chiếu thuật toán.');
      }
    } finally {
      if (runId === runRef.current) setRunning(false);
    }
  };

  const displayLabels = graph?.displayLabels ?? null;

  const renderCard = (slotLabel, algoId, res) => {
    const summaryText = res?.summaryKey
      ? formatMessage(
          res.summaryKey,
          formatDisplayMessageParams(res.summaryParams, displayLabels)
        )
      : null;
    const resolvedSuffix =
      algoId === 'auto_sp' && res?.algorithmId && VI.algorithms[res.algorithmId]
        ? ` (${VI.algorithms[res.algorithmId]})`
        : '';
    return (
      <div className={`result-summary status-${res.status}`} style={{ minWidth: 0 }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <span className="mini-tag">{slotLabel}</span>
          {res.cacheHit && <span className="job-pill job-pill-CACHE">Cache Hit</span>}
        </div>
        <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>
          {(VI.algorithms[algoId] || algoId) + resolvedSuffix}
        </div>
        <div className="result-chips-row">
          <span className={`meta-chip status-chip-${res.status}`}>
            {VI.statusLabels[res.status] || res.status}
          </span>
          {res.complexity && <span className="meta-chip">{res.complexity}</span>}
        </div>
        {(res.totalWeightLabel !== undefined || res.hops !== undefined) && (
          <div className="row-wrap" style={{ fontSize: '0.83rem', gap: 10 }}>
            {res.totalWeightLabel !== undefined && (
              <span>
                Chi phí: <strong>{res.totalWeightLabel}</strong>
              </span>
            )}
            {res.hops !== undefined && (
              <span>
                Số cạnh: <strong>{res.hops}</strong>
              </span>
            )}
          </div>
        )}
        {res.pathVertices && res.pathVertices.length > 0 && (
          <div className="path-strip" style={{ fontSize: '0.81rem' }}>
            {res.pathVertices.slice(0, 24).map((v, idx) => (
              <React.Fragment key={`cmp-${idx}-${v}`}>
                {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                <span className="vertex-chip is-green">{formatVertexLabel(v, displayLabels)}</span>
              </React.Fragment>
            ))}
            {res.pathVertices.length > 24 && (
              <span className="meta-chip">
                +{(res.pathVertices.length - 24).toLocaleString('vi-VN')} đỉnh
              </span>
            )}
          </div>
        )}
        {summaryText && <div style={{ fontSize: '0.82rem', color: '#334155' }}>{summaryText}</div>}
        {res.errorMessage && (
          <div style={{ fontSize: '0.82rem', color: '#b91c1c' }}>{res.errorMessage}</div>
        )}
      </div>
    );
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-modal-title"
      >
        <div className="pro-modal-header">
          <div className="pro-modal-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="18" rx="1" />
              <rect x="14" y="3" width="7" height="18" rx="1" />
            </svg>
          </div>
          <div className="pro-modal-title-group">
            <h2 id="compare-modal-title" className="pro-modal-title">
              So sánh 2 thuật toán song song
            </h2>
            <p className="pro-modal-subtitle">
              Đối chiếu kết quả và độ phức tạp trên cùng đồ thị hiện tại.
            </p>
          </div>
          <button type="button" className="icon-btn" disabled={running} onClick={onClose} aria-label="Đóng">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {isLargeMode && (
          <div className="alert-box alert-info" role="status" style={{ marginBottom: 12 }}>
            Đang đối chiếu trên đồ thị lớn <strong>{largeGraph.title}</strong> (
            {largeGraph.vertexCount.toLocaleString('vi-VN')} đỉnh •{' '}
            {largeGraph.edgeCount.toLocaleString('vi-VN')} cạnh).
          </div>
        )}

        <div className="compare-selector-grid">
          <label className="field-label">
            Thuật toán A
            <select
              ref={algoASelectRef}
              disabled={running}
              value={algoA}
              onChange={(e) => {
                setAlgoA(e.target.value);
                setComparison(null);
              }}
            >
              {COMPARE_ALGORITHM_IDS.map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
          <span className="vs-pill" aria-hidden="true">VS</span>
          <label className="field-label">
            Thuật toán B
            <select
              disabled={running}
              value={algoB}
              onChange={(e) => {
                setAlgoB(e.target.value);
                setComparison(null);
              }}
            >
              {COMPARE_ALGORITHM_IDS.map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
        </div>

        {(algoA === 'dfs' || algoB === 'dfs') && (
          <label className="field-label" style={{ marginBottom: 12 }}>
            Chế độ DFS khi so sánh
            <select
              disabled={running}
              value={dfsMode}
              onChange={(e) => {
                setDfsMode(e.target.value);
                setComparison(null);
              }}
            >
              <option value="path">Tìm 1 đường đi a → b</option>
              <option value="cycle">Tìm chu trình</option>
              <option value="traversal">Duyệt DFS từ nguồn</option>
            </select>
          </label>
        )}

        <div className="row-wrap">
          <button
            type="button"
            className="primary"
            style={{ flex: 1 }}
            onClick={handleCompare}
            disabled={(!graph && !largeGraph) || running}
          >
            {running && (
              <svg className="spin-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            )}
            {running ? 'Đang chạy đối chiếu…' : 'Chạy so sánh ngay'}
          </button>
          {running && (
            <button type="button" className="danger-outline" onClick={handleCancel}>
              Hủy so sánh
            </button>
          )}
        </div>

        {running && (
          <div className="alert-box alert-info" role="status" style={{ marginTop: 10 }}>
            {isLargeMode
              ? 'Đang thực thi song song hai thuật toán trên dữ liệu lớn…'
              : 'Đang thực thi hai thuật toán trên Web Worker riêng biệt…'}
          </div>
        )}

        {error && (
          <div className="alert-box alert-error" role="alert" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}

        {comparison && (
          <div className="compare-grid">
            {renderCard('Thuật toán A', comparison.algoA, comparison.resA)}
            {renderCard('Thuật toán B', comparison.algoB, comparison.resB)}
          </div>
        )}
      </div>
    </div>
  );
}
