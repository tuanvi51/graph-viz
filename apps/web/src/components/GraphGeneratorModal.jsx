import React, { useRef, useState } from 'react';
import { generateSampleGraph } from '@prj/graph-core/generator';
import { LIMITS } from '../config/limits.js';
import { useModalDialog } from '../utils/useModalDialog.js';

export default function GraphGeneratorModal({ isOpen, onClose, onApplyGenerated }) {
  const [type, setType] = useState('random_sparse');
  const [n, setN] = useState(12);
  const [directed, setDirected] = useState(false);
  const [weighted, setWeighted] = useState(true);
  const [seed, setSeed] = useState(42);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const typeSelectRef = useRef(null);

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    initialFocusRef: typeSelectRef,
  });

  if (!isOpen) return null;

  const handleGenerateToCanvas = async () => {
    setError('');
    const numN = Number(n);
    if (!Number.isInteger(numN) || numN < 2 || numN > 200) {
      setError('Để vẽ trực tiếp lên canvas, số đỉnh n phải từ 2 đến 200. Với đồ thị lớn hơn, hãy bấm "Tải file .txt".');
      return;
    }
    const generated = generateSampleGraph({
      type,
      n: numN,
      directed,
      weighted,
      seed: Number(seed) || 42,
    });
    if (generated.m > LIMITS.MAX_EDGES) {
      setError(`Đồ thị có ${generated.m} cạnh, vượt giới hạn canvas ${LIMITS.MAX_EDGES} cạnh. Hãy giảm số đỉnh hoặc tải file .txt.`);
      return;
    }
    if (!(await onApplyGenerated(generated))) {
      setError('Không thể nạp đồ thị lên canvas.');
      return;
    }
    onClose();
  };

  const handleDownloadTxt = () => {
    setError('');
    const numN = Number(n);
    if (!Number.isInteger(numN) || numN < 2 || numN > 100000) {
      setError('Số đỉnh n phải trong khoảng 2..100000.');
      return;
    }
    const generated = generateSampleGraph({
      type,
      n: numN,
      directed,
      weighted,
      seed: Number(seed) || 42,
    });
    const blob = new Blob([generated.rawInput], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `generated-${type}-n${numN}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gen-modal-title"
      >
        <div className="pro-modal-header">
          <div className="pro-modal-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v3m0 12v3M3 12h3m12 0h3m-2.6-6.4-2.1 2.1M8.7 15.3l-2.1 2.1m0-11.8 2.1 2.1m6.6 6.6 2.1 2.1" />
            </svg>
          </div>
          <div className="pro-modal-title-group">
            <h2 id="gen-modal-title" className="pro-modal-title">
              Sinh đồ thị mẫu / Benchmark
            </h2>
            <p className="pro-modal-subtitle">
              Tạo nhanh cấu trúc đồ thị chuẩn lên khung vẽ hoặc xuất file lớn để kiểm thử hiệu năng.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="field-group" style={{ gap: 12 }}>
          <label className="field-label">
            Cấu trúc đồ thị mẫu
            <select ref={typeSelectRef} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="random_sparse">Ngẫu nhiên thưa (~2n cạnh)</option>
              <option value="random_dense">Ngẫu nhiên dày (~8n cạnh)</option>
              <option value="tree">Cây liên thông (Tree)</option>
              <option value="grid">Lưới 2 chiều (Grid)</option>
              <option value="dag">Đồ thị có hướng phi chu trình (DAG)</option>
              <option value="negative_weight_dag">DAG có trọng số âm</option>
            </select>
          </label>

          <div className="row-2">
            <label className="field-label">
              Số đỉnh (n)
              <input
                type="number"
                min={2}
                max={100000}
                value={n}
                onChange={(e) => setN(e.target.value)}
              />
            </label>
            <label className="field-label">
              Seed ngẫu nhiên
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
            </label>
          </div>

          <div className="row-2">
            <label className={`toggle-chip ${directed ? 'is-checked' : ''}`}>
              <input
                type="checkbox"
                checked={directed}
                onChange={(e) => setDirected(e.target.checked)}
              />
              <span>Có hướng</span>
            </label>
            <label className={`toggle-chip ${weighted ? 'is-checked' : ''}`}>
              <input
                type="checkbox"
                checked={weighted}
                onChange={(e) => setWeighted(e.target.checked)}
              />
              <span>Có trọng số</span>
            </label>
          </div>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="row-2" style={{ marginTop: 4 }}>
            <button type="button" className="primary" onClick={handleGenerateToCanvas}>
              Nạp lên Canvas
            </button>
            <button type="button" onClick={handleDownloadTxt}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Tải file .txt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
