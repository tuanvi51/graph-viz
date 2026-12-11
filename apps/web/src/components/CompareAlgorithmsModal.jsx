import React, { useEffect, useState } from 'react';
import { ALGORITHM_REGISTRY } from '@prj/graph-core/algorithms';
import { canonicalizeGraph } from '@prj/graph-core/canonicalizer';
import { VI, formatMessage } from '../config/vi.js';

function runAlgoFastSync(algoId, canonGraph, params) {
  const algo = ALGORITHM_REGISTRY[algoId];
  if (!algo) return { status: 'ERROR', computeMs: 0 };
  const val = algo.validate ? algo.validate(canonGraph, params) : { ok: true };
  if (!val.ok) {
    return {
      status: 'NOT_APPLICABLE',
      summaryKey: val.reasonKey,
      summaryParams: val.reasonParams,
      complexity: algo.complexity,
      computeMs: 0,
    };
  }
  const start = performance.now();
  const it = algo.run(canonGraph, params, { recordSteps: false });
  let res;
  while (true) {
    const step = it.next();
    if (step.done) {
      res = step.value;
      break;
    }
  }
  const computeMs = Number((performance.now() - start).toFixed(2));
  return { ...res, computeMs };
}

export default function CompareAlgorithmsModal({ isOpen, onClose, graph, params }) {
  const [algoA, setAlgoA] = useState('dijkstra');
  const [algoB, setAlgoB] = useState('bellman_ford');
  const [comparison, setComparison] = useState(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCompare = () => {
    if (!graph) return;
    const canon = canonicalizeGraph(graph);
    const resA = runAlgoFastSync(algoA, canon, params);
    const resB = runAlgoFastSync(algoB, canon, params);
    setComparison({ resA, resB, algoA, algoB });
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
            <select value={algoA} onChange={(e) => setAlgoA(e.target.value)}>
              {Object.keys(ALGORITHM_REGISTRY).map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: '0.84rem' }}>
            Thuật toán B
            <select value={algoB} onChange={(e) => setAlgoB(e.target.value)}>
              {Object.keys(ALGORITHM_REGISTRY).map((id) => (
                <option key={id} value={id}>
                  {VI.algorithms[id] || id}
                </option>
              ))}
            </select>
          </label>
        </div>

        <button type="button" className="primary" onClick={handleCompare} disabled={!graph}>
          Chạy so sánh ngay
        </button>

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
