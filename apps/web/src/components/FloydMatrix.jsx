import React, { useMemo, useState } from 'react';
import { LIMITS } from '../config/limits.js';
import { formatWeightUnits } from '@prj/graph-core/fixedPoint';

export default function FloydMatrix({
  n,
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
  const [directU, setDirectU] = useState(1);
  const [directV, setDirectV] = useState(Math.min(2, n));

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div style={{ fontSize: '0.85rem' }}>
          <strong>Ma trận Floyd–Warshall ({n}×{n})</strong>
          {pivot ? ` • Đang xét đỉnh trung gian k = ${pivot}` : ''}
          {finalMatrix && !isSimulating
            ? ' • Nhấn vào ô (u, v) bất kỳ để tô xanh đường đi ngắn nhất trên đồ thị.'
            : ''}
        </div>

        {finalMatrix && !isSimulating && (
          <div className="row-wrap" style={{ fontSize: '0.82rem' }}>
            <span>Xem cặp:</span>
            <input
              type="number"
              min={1}
              max={n}
              value={directU}
              onChange={(e) => setDirectU(Number(e.target.value))}
              style={{ width: 64, padding: '3px 6px' }}
              aria-label="Đỉnh u trong ma trận Floyd"
            />
            <span>→</span>
            <input
              type="number"
              min={1}
              max={n}
              value={directV}
              onChange={(e) => setDirectV(Number(e.target.value))}
              style={{ width: 64, padding: '3px 6px' }}
              aria-label="Đỉnh v trong ma trận Floyd"
            />
            <button
              type="button"
              style={{ padding: '4px 9px' }}
              onClick={() => onSelectPair?.(directU, directV)}
            >
              Xem đường đi
            </button>
          </div>
        )}
      </div>

      {isPaginated && (
        <div className="row-wrap alert-box alert-info" style={{ justifyContent: 'space-between' }}>
          <span>
            Ma trận lớn ({n}×{n}): đang hiển thị cửa sổ hàng {rowRange[0]}–{rowRange[rowRange.length - 1]},
            cột {colRange[0]}–{colRange[colRange.length - 1]}.
          </span>
          <div className="row-wrap">
            <label style={{ fontSize: '0.8rem' }}>
              Trang hàng:
              <select
                value={safeRowPage}
                onChange={(e) => setRowPage(Number(e.target.value))}
                style={{ width: 'auto', marginLeft: 4, padding: '2px 6px' }}
              >
                {Array.from({ length: totalPages }, (_, p) => (
                  <option key={p} value={p}>
                    {p * pageSize + 1}–{Math.min(n, (p + 1) * pageSize)}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: '0.8rem' }}>
              Trang cột:
              <select
                value={safeColPage}
                onChange={(e) => setColPage(Number(e.target.value))}
                style={{ width: 'auto', marginLeft: 4, padding: '2px 6px' }}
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

      <div className="state-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>u \ v</th>
              {colRange.map((j) => (
                <th key={j} style={j === pivot ? { background: '#ffedd5' } : undefined}>
                  {j}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowRange.map((i) => (
              <tr key={i}>
                <th style={i === pivot ? { background: '#ffedd5' } : undefined}>{i}</th>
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
                      onClick={() => finalMatrix && !isSimulating && onSelectPair?.(i, j)}
                      title={finalMatrix ? `Nhấn để xem đường đi ngắn nhất ${i} → ${j}` : undefined}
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
