import React, { useEffect, useRef, useState } from 'react';
import { ALGORITHM_REGISTRY } from '@prj/graph-core/algorithms';
import { ComparisonClient } from '../engine/comparisonClient.js';
import { VI, formatMessage } from '../config/vi.js';
import {
  buildEffectiveAlgoParams,
  formatMessageParams,
  formatVertexLabel,
} from '../utils/vertexLabels.js';
import { useModalDialog } from '../utils/useModalDialog.js';

const COMPARE_ALGORITHM_IDS = ['auto_sp', ...Object.keys(ALGORITHM_REGISTRY)];

export default function CompareAlgorithmsModal({ isOpen, onClose, graph, params }) {
  const [algoA, setAlgoA] = useState('dijkstra');
  const [algoB, setAlgoB] = useState('bellman_ford');
  const hasTarget =
    params?.target !== undefined && params?.target !== null && String(params.target).trim() !== '';
  const [dfsMode, setDfsMode] = useState(() =>
    hasTarget ? 'path' : params?.dfsMode || 'cycle'
  );
  const [comparison, setComparison] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const clientRef = useRef(null);
  const runRef = useRef(0);
  const dialogRef = useRef(null);
  const algoASelectRef = useRef(null);

  useEffect(() => {
    const nextHasTarget =
      params?.target !== undefined && params?.target !== null && String(params.target).trim() !== '';
    setDfsMode(nextHasTarget ? 'path' : params?.dfsMode || 'cycle');
    setComparison(null);
    setError('');
    setRunning(false);
    return () => {
      runRef.current += 1;
      clientRef.current?.cancel();
      clientRef.current = null;
    };
  }, [isOpen, graph, params]);

  const handleCancel = () => {
    runRef.current += 1;
    clientRef.current?.cancel();
    setRunning(false);
  };

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    initialFocusRef: algoASelectRef,
  });

  if (!isOpen) return null;

  const handleCompare = async () => {
    if (!graph) return;
    const runId = ++runRef.current;
    setRunning(true);
    setComparison(null);
    setError('');
    clientRef.current ??= new ComparisonClient();
    const paramsA = buildEffectiveAlgoParams(
      algoA,
      algoA === 'dfs' ? { ...params, dfsMode } : params
    );
    const paramsB = buildEffectiveAlgoParams(
      algoB,
      algoB === 'dfs' ? { ...params, dfsMode } : params
    );
    try {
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
      if (runId === runRef.current && err.name !== 'AbortError') setError(err.message);
    } finally {
      if (runId === runRef.current) setRunning(false);
    }
  };

  const displayLabels = graph?.displayLabels ?? null;

  const renderCard = (slotLabel, algoId, res) => {
    const summaryText = res?.summaryKey
      ? formatMessage(res.summaryKey, formatMessageParams(res.summaryParams, displayLabels))
      : null;
    const resolvedSuffix =
      algoId === 'auto_sp' && res?.algorithmId && VI.algorithms[res.algorithmId]
        ? ` (${VI.algorithms[res.algorithmId]})`
        : '';
    return (
      <div className={`result-summary status-${res.status}`} style={{ minWidth: 0 }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <span className="mini-tag">{slotLabel}</span>
          <span className="meta-chip">{res.computeMs} ms</span>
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
            {res.pathVertices.map((v, idx) => (
              <React.Fragment key={`${v}-${idx}`}>
                {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                <span className="vertex-chip is-green">{formatVertexLabel(v, displayLabels)}</span>
              </React.Fragment>
            ))}
          </div>
        )}
        {summaryText && <div style={{ fontSize: '0.82rem', color: '#334155' }}>{summaryText}</div>}
      </div>
    );
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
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
              Đối chiếu kết quả, độ phức tạp và thời gian thực thi trên cùng đồ thị hiện tại.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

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
            disabled={!graph || running}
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
            Đang thực thi hai thuật toán trên Web Worker riêng biệt…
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
