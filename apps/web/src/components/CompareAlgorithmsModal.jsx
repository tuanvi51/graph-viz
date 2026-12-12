import React, { useEffect, useRef, useState } from 'react';
import { ALGORITHM_REGISTRY } from '@prj/graph-core/algorithms';
import { ComparisonClient } from '../engine/comparisonClient.js';
import { VI, formatMessage } from '../config/vi.js';

export default function CompareAlgorithmsModal({ isOpen, onClose, graph, params }) {
  const [algoA, setAlgoA] = useState('dijkstra');
  const [algoB, setAlgoB] = useState('bellman_ford');
  const [comparison, setComparison] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const clientRef = useRef(null);
  const runRef = useRef(0);

  useEffect(() => {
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

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCompare = async () => {
    if (!graph) return;
    const runId = ++runRef.current;
    setRunning(true);
    setComparison(null);
    setError('');
    clientRef.current ??= new ComparisonClient();
    try {
      const next = await clientRef.current.run({ graph, params, algoA, algoB });
      if (runId === runRef.current) setComparison(next);
    } catch (err) {
      if (runId === runRef.current && err.name !== 'AbortError') setError(err.message);
    } finally {
      if (runId === runRef.current) setRunning(false);
    }
  };

  const renderCard = (algoId, res) => {
    const summaryText = res?.summaryKey
      ? formatMessage(res.summaryKey, res.summaryParams)
      : null;
    return (
      <div className={`result-summary status-${res.status}`} style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>{VI.algorithms[algoId] || algoId}</div>
        <div style={{ fontSize: '0.82rem' }}>
          Trạng thái: <strong>{VI.statusLabels[res.status] || res.status}</strong> •{' '}
          {res.computeMs} ms
        </div>
        {res.complexity && (
          <div className="muted-note">Độ phức tạp: {res.complexity}</div>
        )}
        {res.totalWeightLabel !== undefined && (
          <div style={{ fontSize: '0.84rem', marginTop: 4 }}>
            Tổng chi phí: <strong>{res.totalWeightLabel}</strong>
          </div>
        )}
        {res.hops !== undefined && (
          <div style={{ fontSize: '0.84rem', marginTop: 4 }}>
            Số cạnh: <strong>{res.hops}</strong>
          </div>
        )}
        {summaryText && <div style={{ fontSize: '0.82rem', marginTop: 4 }}>{summaryText}</div>}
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
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-modal-title"
      >
        <div className="modal-header">
          <h2 id="compare-modal-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            So sánh 2 thuật toán trên cùng đồ thị
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <div className="row-2" style={{ marginBottom: 10 }}>
          <label style={{ fontSize: '0.84rem' }}>
            Thuật toán A
            <select disabled={running} value={algoA} onChange={(e) => { setAlgoA(e.target.value); setComparison(null); }}>
              {Object.keys(ALGORITHM_REGISTRY).map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: '0.84rem' }}>
            Thuật toán B
            <select disabled={running} value={algoB} onChange={(e) => { setAlgoB(e.target.value); setComparison(null); }}>
              {Object.keys(ALGORITHM_REGISTRY).map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
        </div>

        <button type="button" className="primary" onClick={handleCompare} disabled={!graph || running}>
          {running ? 'Đang so sánh…' : 'Chạy so sánh ngay'}
        </button>
        {running && <button type="button" onClick={handleCancel}>Hủy so sánh</button>}
        {running && <p role="status">Đang chạy hai thuật toán trên cùng đồ thị…</p>}
        {error && <p role="alert">{error}</p>}

        {comparison && (
          <div className="row-wrap" style={{ marginTop: 12, alignItems: 'stretch' }}>
            {renderCard(comparison.algoA, comparison.resA)}
            {renderCard(comparison.algoB, comparison.resB)}
          </div>
        )}
      </div>
    </div>
  );
}
