import React, { useEffect, useRef, useState } from 'react';
import { generateSampleGraph } from '@prj/graph-core/generator';
import { LIMITS } from '../config/limits.js';
import { useModalDialog } from '../utils/useModalDialog.js';

const MAX_SERVER_VERTICES = 100_000;
const MAX_SERVER_EDGES = 500_000;

export function getMaxGeneratorVertices(type) {
  if (type === 'random_dense') {
    return 62_000;
  }
  return MAX_SERVER_VERTICES;
}

export function getMaxGeneratorEdges(n, directed = false) {
  const numN = Number(n);
  if (!Number.isInteger(numN) || numN < 2) return 0;
  const maxSimple = directed ? numN * (numN - 1) : Math.floor((numN * (numN - 1)) / 2);
  return Math.min(MAX_SERVER_EDGES, maxSimple);
}

function suggestDefaultEdges(numN, directed) {
  const maxM = getMaxGeneratorEdges(numN, directed);
  if (maxM <= 0) return 0;
  return Math.min(maxM, Math.max(numN - 1, Math.round(numN * 1.5)));
}

export default function GraphGeneratorModal({
  isOpen,
  onClose,
  onApplyGenerated,
  directed = false,
  weighted = true,
  user = null,
  onRequireAuth,
}) {
  const [n, setN] = useState(8);
  const [m, setM] = useState(() => suggestDefaultEdges(8, directed));
  const [mManuallyEdited, setMManuallyEdited] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const nInputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setError('');
      setM((prevM) => {
        const curN = Number(n);
        if (!Number.isInteger(curN) || curN < 2) return prevM;
        const maxM = getMaxGeneratorEdges(curN, directed);
        if (!mManuallyEdited) return suggestDefaultEdges(curN, directed);
        return Math.min(maxM, Math.max(0, Number(prevM) || 0));
      });
    }
  }, [isOpen, directed]);

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    initialFocusRef: nInputRef,
    closeDisabled: applying,
  });

  if (!isOpen) return null;

  const numN = Number(n);
  const validN = Number.isInteger(numN) && numN >= 2 && numN <= MAX_SERVER_VERTICES;
  const maxAllowedM = validN ? getMaxGeneratorEdges(numN, directed) : MAX_SERVER_EDGES;

  const handleChangeN = (rawVal) => {
    setN(rawVal);
    setError('');
    const nextN = Number(rawVal);
    if (Number.isInteger(nextN) && nextN >= 2 && nextN <= MAX_SERVER_VERTICES) {
      const nextMaxM = getMaxGeneratorEdges(nextN, directed);
      if (!mManuallyEdited) {
        setM(suggestDefaultEdges(nextN, directed));
      } else if (Number(m) > nextMaxM) {
        setM(nextMaxM);
      }
    }
  };

  const handleChangeM = (rawVal) => {
    setM(rawVal);
    setMManuallyEdited(true);
    setError('');
  };

  const validateBounds = () => {
    if (!validN) {
      setError(`Số đỉnh n phải là số nguyên từ 2 đến ${MAX_SERVER_VERTICES.toLocaleString('vi-VN')}.`);
      return null;
    }
    const rawM = String(m).trim();
    const numM = rawM === '' ? NaN : Number(rawM);
    if (!Number.isInteger(numM) || numM < 0 || numM > maxAllowedM) {
      setError(
        `Với ${numN.toLocaleString('vi-VN')} đỉnh (${directed ? 'có hướng' : 'vô hướng'}), số cạnh m phải là số nguyên từ 0 đến ${maxAllowedM.toLocaleString('vi-VN')}.`
      );
      return null;
    }
    return { numN, numM };
  };

  const nextRandomSeed = () => ((Date.now() & 0x7fffffff) ^ Math.floor(Math.random() * 0x7fffffff)) || 42;

  const handleGenerateToApp = async () => {
    setError('');
    const checked = validateBounds();
    if (!checked) return;
    const { numN: targetN, numM: targetM } = checked;

    const exceedsCanvas = targetN > LIMITS.MAX_VERTICES || targetM > LIMITS.MAX_EDGES;
    if (exceedsCanvas && !user) {
      onClose();
      onRequireAuth?.(
        `Đồ thị mẫu (${targetN.toLocaleString('vi-VN')} đỉnh • ${targetM.toLocaleString('vi-VN')} cạnh) vượt ngưỡng 200 đỉnh • 1.000 cạnh của chế độ Khách. Vui lòng đăng nhập để nạp trực tiếp đồ thị lớn.`
      );
      return;
    }

    setApplying(true);
    try {
      const generated = generateSampleGraph({
        n: targetN,
        m: targetM,
        directed,
        weighted,
        seed: nextRandomSeed(),
      });

      const ok = await onApplyGenerated({
        ...generated,
        type: `n${targetN}-m${generated.m}`,
      });
      if (!ok) {
        setError('Không thể nạp đồ thị mẫu vào ứng dụng.');
        return;
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'Không thể khởi tạo đồ thị mẫu.');
    } finally {
      setApplying(false);
    }
  };

  const handleDownloadTxt = () => {
    setError('');
    const checked = validateBounds();
    if (!checked) return;
    const { numN: targetN, numM: targetM } = checked;

    const generated = generateSampleGraph({
      n: targetN,
      m: targetM,
      directed,
      weighted,
      seed: nextRandomSeed(),
    });
    const blob = new Blob([generated.rawInput], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `graph-${targetN}v-${generated.m}e.txt`;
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
        if (e.target === e.currentTarget && !applying) onClose();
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
              Sinh đồ thị mẫu
            </h2>
            <div className="saved-item-chips" style={{ marginTop: 4 }}>
              <span className="mini-tag">{directed ? 'Có hướng' : 'Vô hướng'}</span>
              <span className="mini-tag">{weighted ? 'Có trọng số' : 'Không trọng số'}</span>
            </div>
          </div>
          <button type="button" className="icon-btn" disabled={applying} onClick={onClose} aria-label="Đóng">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="field-group" style={{ gap: 12 }}>
          <div className="row-2">
            <label className="field-label">
              Số đỉnh (n ≤ {MAX_SERVER_VERTICES.toLocaleString('vi-VN')})
              <input
                ref={nInputRef}
                type="number"
                min={2}
                max={MAX_SERVER_VERTICES}
                disabled={applying}
                value={n}
                onChange={(e) => handleChangeN(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleGenerateToApp();
                  }
                }}
              />
            </label>
            <label className="field-label">
              Số cạnh (m ≤ {maxAllowedM.toLocaleString('vi-VN')})
              <input
                type="number"
                min={0}
                max={maxAllowedM}
                disabled={applying}
                value={m}
                onChange={(e) => handleChangeM(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleGenerateToApp();
                  }
                }}
              />
            </label>
          </div>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="row-2" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="primary"
              disabled={applying}
              onClick={handleGenerateToApp}
            >
              {applying ? 'Đang nạp đồ thị...' : 'Nạp đồ thị'}
            </button>
            <button type="button" disabled={applying} onClick={handleDownloadTxt}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Tải mẫu .txt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
