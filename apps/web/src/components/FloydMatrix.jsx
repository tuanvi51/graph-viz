import React, { useEffect, useMemo, useState } from 'react';
import { LIMITS } from '../config/limits.js';
import { formatWeightUnits } from '@prj/graph-core/fixedPoint';
import { formatVertexLabel, resolveVertexInput } from '../utils/vertexLabels.js';

export default function FloydMatrix({
  n,
  displayLabels = null,
  result,
  simState,
  isSimulating,
  selectedPair,
  onSelectPair,
}) {
  const pageSize = LIMITS.FLOYD_MATRIX_PAGE_SIZE;
  const isPaginated = n > LIMITS.FLOYD_MATRIX_FULL_MAX_N;

  const [rowPage, setRowPage] = useState(0);
  const [colPage, setColPage] = useState(0);
  const [directU, setDirectU] = useState(() => formatVertexLabel(1, displayLabels));
  const [directV, setDirectV] = useState(() => formatVertexLabel(Math.min(2, n), displayLabels));
  const [pairError, setPairError] = useState('');

  useEffect(() => {
    setDirectU(formatVertexLabel(1, displayLabels));
    setDirectV(formatVertexLabel(Math.min(2, n), displayLabels));
    setPairError('');
  }, [n, displayLabels]);

  const totalPages = Math.max(1, Math.ceil(n / pageSize));
  const safeRowPage = Math.min(rowPage, totalPages - 1);
  const safeColPage = Math.min(colPage, totalPages - 1);

  const rowRange = useMemo(() => {
    const start = isPaginated ? safeRowPage * pageSize + 1 : 1;
    const end = isPaginated ? Math.min(n, start + pageSize - 1) : n;
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [isPaginated, safeRowPage, pageSize, n]);

  const colRange = useMemo(() => {
    const start = isPaginated ? safeColPage * pageSize + 1 : 1;
    const end = isPaginated ? Math.min(n, start + pageSize - 1) : n;
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [isPaginated, safeColPage, pageSize, n]);

  const finalMatrix = result?.matrix;
  const pivot = simState?.floydPivot;
  const hl = simState?.floydHighlight;
  const updates = simState?.floydUpdates;

  const getCellDisplay = (i, j) => {
    if (finalMatrix && !isSimulating) {
      const st = finalMatrix.cellStatus[i][j];
      if (st === 'NEGATIVE_CYCLE') return { text: '-∞', isNeg: true };
      if (st === 'UNREACHABLE') return { text: '∞', isNeg: false };
      return { text: formatWeightUnits(finalMatrix.distUnits[i][j]), isNeg: false };
    }
    const key = `${i},${j}`;
    if (updates && key in updates) {
      return { text: updates[key], isNeg: updates[key].startsWith('-') };
    }
    if (i === j) return { text: '0', isNeg: false };
    return { text: '·', isNeg: false };
  };

  const handleSelectDirectPair = () => {
    const resU = resolveVertexInput(directU, n, displayLabels);
    if (!resU.ok) {
      setPairError(`Đỉnh u không hợp lệ: ${resU.reason}`);
      return;
    }
    const resV = resolveVertexInput(directV, n, displayLabels);
    if (!resV.ok) {
      setPairError(`Đỉnh v không hợp lệ: ${resV.reason}`);
      return;
    }
    setPairError('');
    onSelectPair?.(resU.id, resV.id);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="floyd-toolbar">
        <div style={{ fontSize: '0.84rem' }}>
          <strong>Ma trận Floyd–Warshall ({n}×{n})</strong>
          {pivot ? (
            <span className="meta-chip" style={{ marginLeft: 8 }}>
              Đỉnh trung gian k = <strong>{formatVertexLabel(pivot, displayLabels)}</strong>
            </span>
          ) : null}
          {finalMatrix && !isSimulating && (
            <span className="muted-note" style={{ display: 'block', marginTop: 2 }}>
              Nhấn vào ô (u, v) bất kỳ để tô xanh đường đi ngắn nhất trên đồ thị.
            </span>
          )}
        </div>

        {finalMatrix && !isSimulating && (
          <div className="row-wrap" style={{ fontSize: '0.82rem' }}>
            <span style={{ fontWeight: 600 }}>Tra cặp:</span>
            <input
              type="text"
              value={directU}
              onChange={(e) => {
                setDirectU(e.target.value);
                setPairError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSelectDirectPair();
                }
              }}
              style={{ width: 68, padding: '5px 8px' }}
              aria-label="Đỉnh u trong ma trận Floyd"
            />
            <span>→</span>
            <input
              type="text"
              value={directV}
              onChange={(e) => {
                setDirectV(e.target.value);
                setPairError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSelectDirectPair();
                }
              }}
              style={{ width: 68, padding: '5px 8px' }}
              aria-label="Đỉnh v trong ma trận Floyd"
            />
            <button type="button" className="btn-sm secondary-soft" onClick={handleSelectDirectPair}>
              Xem đường đi
            </button>
          </div>
        )}
      </div>

      {pairError && (
        <div className="alert-box alert-error" role="alert" style={{ fontSize: '0.82rem' }}>
          {pairError}
        </div>
      )}

      {isPaginated && (
        <div className="row-wrap alert-box alert-info" style={{ justifyContent: 'space-between' }}>
          <span>
            Ma trận lớn ({n}×{n}): đang hiển thị hàng {rowRange[0]}–{rowRange[rowRange.length - 1]},
            cột {colRange[0]}–{colRange[colRange.length - 1]}.
          </span>
          <div className="row-wrap">
            <label className="row-wrap" style={{ fontSize: '0.8rem', gap: 4 }}>
              <span>Trang hàng:</span>
              <select
                value={safeRowPage}
                onChange={(e) => setRowPage(Number(e.target.value))}
                style={{ width: 'auto', padding: '4px 8px' }}
              >
                {Array.from({ length: totalPages }, (_, p) => (
                  <option key={p} value={p}>
                    {p * pageSize + 1}–{Math.min(n, (p + 1) * pageSize)}
                  </option>
                ))}
              </select>
            </label>
            <label className="row-wrap" style={{ fontSize: '0.8rem', gap: 4 }}>
              <span>Trang cột:</span>
              <select
                value={safeColPage}
                onChange={(e) => setColPage(Number(e.target.value))}
                style={{ width: 'auto', padding: '4px 8px' }}
              >
                {Array.from({ length: totalPages }, (_, p) => (
                  <option key={p} value={p}>
                    {p * pageSize + 1}–{Math.min(n, (p + 1) * pageSize)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      <div className="table-card">
        <table className="data-table">
          <thead>
            <tr>
              <th>u \ v</th>
              {colRange.map((j) => (
                <th key={j} style={j === pivot ? { background: '#ffedd5' } : undefined}>
                  {formatVertexLabel(j, displayLabels)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowRange.map((i) => (
              <tr key={i}>
                <th style={i === pivot ? { background: '#ffedd5' } : undefined}>
                  {formatVertexLabel(i, displayLabels)}
                </th>
                {colRange.map((j) => {
                  const cell = getCellDisplay(i, j);
                  const isPivotCell =
                    isSimulating && hl && ((hl.i === i && hl.j === j) || i === pivot || j === pivot);
                  const isPairSelected =
                    selectedPair && selectedPair.u === i && selectedPair.v === j;
                  return (
                    <td
                      key={j}
                      className={`floyd-cell${isPivotCell ? ' is-pivot' : ''}${isPairSelected ? ' is-selected-pair' : ''}${cell.isNeg ? ' is-neg' : ''}`}
                      onClick={() => {
                        if (finalMatrix && !isSimulating) {
                          setPairError('');
                          onSelectPair?.(i, j);
                        }
                      }}
                      title={
                        finalMatrix
                          ? `Nhấn để xem đường đi ngắn nhất ${formatVertexLabel(i, displayLabels)} → ${formatVertexLabel(j, displayLabels)}`
                          : undefined
                      }
                    >
                      {cell.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
