import React from 'react';
import { VI, formatMessage } from '../config/vi.js';
import FloydMatrix from './FloydMatrix.jsx';

export default function ResultPanel({
  status,
  result,
  simState,
  isSimulating,
  floydPairInfo,
  onSelectFloydPair,
  historyTruncated,
  reduceMotion,
  onToggleReduceMotion,
  className = '',
}) {
  const narration = simState ? formatMessage(simState.textKey, simState.textParams) : '';
  const summaryText = result?.summaryKey
    ? formatMessage(result.summaryKey, result.summaryParams)
    : null;
  const suggestionText = result?.suggestionKey
    ? formatMessage(result.suggestionKey, result.summaryParams)
    : null;

  const hasDist = simState?.dist && Object.keys(simState.dist).length > 0;
  const hasPrev = simState?.prev && Object.keys(simState.prev).length > 0;
  const hasDsu = simState?.dsu && Object.keys(simState.dsu).length > 0;
  const isFloyd =
    result?.algorithmId === 'floyd_warshall' ||
    (simState != null && (simState.floydPivot != null || Boolean(simState.floydUpdates)));
  const floydN = result?.matrix?.n || simState?.n || 0;

  return (
    <section className={`panel-card result-panel ${className}`}>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h2 className="section-title" style={{ margin: 0 }}>
          Kết quả &amp; Diễn giải mô phỏng
        </h2>
        <label className="inline-toggle" style={{ fontSize: '0.8rem' }}>
          <input
            type="checkbox"
            checked={reduceMotion}
            onChange={(e) => onToggleReduceMotion(e.target.checked)}
          />
          Giảm chuyển động
        </label>
      </div>

      <div className={`result-summary status-${result?.status || status}`}>
        {result?.algorithmId && VI.algorithms[result.algorithmId] && (
          <div><strong>Thuật toán:</strong> {VI.algorithms[result.algorithmId]}</div>
        )}
        <div>
          <strong>Trạng thái:</strong> {VI.statusLabels[result?.status || status] || status}
          {result?.complexity ? ` • Độ phức tạp: ${result.complexity}` : ''}
          {result?.edgeCountAfterDedup !== undefined
            ? ` • Số cạnh sau chuẩn hóa: ${result.edgeCountAfterDedup}`
            : ''}
        </div>
        {summaryText && <div style={{ marginTop: 6 }}>{summaryText}</div>}
        {suggestionText && (
          <div className="muted-note" style={{ marginTop: 4 }}>
            Gợi ý: {suggestionText}
          </div>
        )}
        {result?.pathVertices && result.pathVertices.length > 0 && (
          <div style={{ marginTop: 6, fontSize: '0.86rem' }}>
            <strong>Đường đi:</strong> {result.pathVertices.join(' → ')}
            {result.totalWeightLabel !== undefined ? ` • Chi phí: ${result.totalWeightLabel}` : ''}
          </div>
        )}
        {result?.treeEdgeIds && (
          <div style={{ marginTop: 6, fontSize: '0.86rem' }}>
            <strong>Cây/Rừng khung:</strong> {result.treeEdgeIds.length} cạnh ({result.treeCount} cây) • Tổng trọng số: {result.totalWeightLabel}
          </div>
        )}
        {floydPairInfo && (
          <div style={{ marginTop: 6, fontSize: '0.86rem' }}>
            <strong>Đường đi ngắn nhất {floydPairInfo.u} → {floydPairInfo.v}:</strong>{' '}
            {floydPairInfo.ok
              ? `${floydPairInfo.pathVertices.join(' → ')} (chi phí = ${floydPairInfo.costLabel})`
              : floydPairInfo.status === 'NEGATIVE_CYCLE'
                ? 'Không có chi phí hữu hạn (bị ảnh hưởng bởi chu trình âm).'
                : 'Không có đường đi.'}
          </div>
        )}
      </div>

      {historyTruncated && (
        <div className="alert-box alert-warn">
          Lịch sử mô phỏng đã đạt giới hạn bộ nhớ nên đã dừng ghi thêm bước trung gian; kết quả cuối cùng phía trên vẫn được tính đầy đủ và chính xác.
        </div>
      )}

      {simState && (
        <div className="step-narration" aria-live="polite" aria-atomic="true">
          <strong>Diễn giải bước hiện tại:</strong> {narration}
        </div>
      )}

      {simState &&
        (simState.queue ||
          simState.stack ||
          hasDist ||
          hasPrev ||
          hasDsu ||
          simState.totalCostLabel != null ||
          simState.round != null) && (
        <div className="state-table-wrap">
          {simState.round != null && (
            <div style={{ marginBottom: 6, fontSize: '0.85rem' }}>
              <strong>Lượt hiện tại:</strong> {simState.round}
            </div>
          )}
          {simState.totalCostLabel != null && (
            <div style={{ marginBottom: 6, fontSize: '0.85rem' }}>
              <strong>Tổng trọng số đang chọn:</strong> {simState.totalCostLabel}
            </div>
          )}
          {simState.queue && (
            <div style={{ marginBottom: 6, fontSize: '0.85rem' }}>
              <strong>Hàng đợi (Queue):</strong> [{simState.queue.join(', ')}]
            </div>
          )}
          {simState.stack && (
            <div style={{ marginBottom: 6, fontSize: '0.85rem' }}>
              <strong>Ngăn xếp (Stack):</strong> [{simState.stack.join(' → ')}]
            </div>
          )}
          {(hasDist || hasPrev || hasDsu) && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Đỉnh</th>
                  {Object.keys(simState.dist || simState.prev || simState.dsu).map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {hasDist && (
                  <tr>
                    <th>dist</th>
                    {Object.keys(simState.dist).map((v) => (
                      <td key={v}>{simState.dist[v]}</td>
                    ))}
                  </tr>
                )}
                {hasPrev && (
                  <tr>
                    <th>prev</th>
                    {Object.keys(simState.dist || simState.prev).map((v) => (
                      <td key={v}>{simState.prev?.[v] ?? '-'}</td>
                    ))}
                  </tr>
                )}
                {hasDsu && (
                  <tr>
                    <th>nhóm DSU</th>
                    {Object.keys(simState.dsu).map((v) => (
                      <td key={v}>{simState.dsu[v]}</td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {isFloyd && floydN > 0 && (
        <FloydMatrix
          n={floydN}
          result={result}
          simState={simState}
          isSimulating={isSimulating}
          selectedPair={floydPairInfo}
          onSelectPair={onSelectFloydPair}
        />
      )}
    </section>
  );
}
