import React, { useEffect, useState } from 'react';
import { generateSampleGraph } from '@prj/graph-core/generator';
import { LIMITS } from '../config/limits.js';

export default function GraphGeneratorModal({ isOpen, onClose, onApplyGenerated }) {
  const [type, setType] = useState('random_sparse');
  const [n, setN] = useState(12);
  const [directed, setDirected] = useState(false);
  const [weighted, setWeighted] = useState(true);
  const [seed, setSeed] = useState(42);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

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
    if (!await onApplyGenerated(generated)) {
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
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="gen-modal-title">
        <div className="modal-header">
          <h2 id="gen-modal-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            Sinh đồ thị mẫu / Benchmark
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <div className="field-group">
          <label style={{ fontSize: '0.84rem' }}>
            Loại đồ thị
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="random_sparse">Ngẫu nhiên thưa (~2n cạnh)</option>
              <option value="random_dense">Ngẫu nhiên dày (~8n cạnh)</option>
              <option value="tree">Cây (Tree)</option>
              <option value="grid">Lưới (Grid)</option>
              <option value="dag">DAG có hướng</option>
              <option value="negative_weight_dag">DAG có cạnh âm</option>
            </select>
          </label>

          <div className="row-2">
            <label style={{ fontSize: '0.84rem' }}>
              Số đỉnh (n)
              <input
                type="number"
                min={2}
                max={100000}
                value={n}
                onChange={(e) => setN(e.target.value)}
              />
            </label>
            <label style={{ fontSize: '0.84rem' }}>
              Seed ngẫu nhiên
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
            </label>
          </div>

          <div className="row-2">
            <label className="inline-toggle" style={{ fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={directed}
                onChange={(e) => setDirected(e.target.checked)}
              />
              Có hướng
            </label>
            <label className="inline-toggle" style={{ fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={weighted}
                onChange={(e) => setWeighted(e.target.checked)}
              />
              Có trọng số
            </label>
          </div>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="row-2">
            <button type="button" className="primary" onClick={handleGenerateToCanvas}>
              Nạp lên Canvas
            </button>
            <button type="button" onClick={handleDownloadTxt}>
              Tải file .txt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
