import React from 'react';
import { VI, formatMessage } from '../config/vi.js';
import { formatMessageParams, formatVertexLabel } from '../utils/vertexLabels.js';
import FloydMatrix from './FloydMatrix.jsx';

export default function ResultPanel({
  status,
  graph = null,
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
  const displayLabels = graph?.displayLabels ?? null;
  const narration = simState
    ? formatMessage(simState.textKey, formatMessageParams(simState.textParams, displayLabels))
    : '';
  const summaryText = result?.summaryKey
    ? formatMessage(result.summaryKey, formatMessageParams(result.summaryParams, displayLabels))
    : null;
  const suggestionText =
    result?.suggestionKey && result.suggestionKey !== result.summaryKey
      ? formatMessage(
          result.suggestionKey,
          formatMessageParams(result.summaryParams, displayLabels)
        )
      : null;

  const hasDist = simState?.dist && Object.keys(simState.dist).length > 0;
  const hasPrev = simState?.prev && Object.keys(simState.prev).length > 0;
  const hasDsu = simState?.dsu && Object.keys(simState.dsu).length > 0;
  const isFloyd =
    result?.algorithmId === 'floyd_warshall' ||
    (simState != null && (simState.floydPivot != null || Boolean(simState.floydUpdates)));
  const floydN = result?.matrix?.n || simState?.n || 0;
  const effectiveStatus = result?.status || status;

  return (
    <section className={`panel-card result-panel ${className}`}>
      <div className="result-header">
        <div className="cp-heading">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
          </svg>
          <h2 className="section-title">Kết quả &amp; Diễn giải mô phỏng</h2>
        </div>
        <label className="inline-toggle" style={{ fontSize: '0.8rem' }}>
          <input
            type="checkbox"
            checked={reduceMotion}
            onChange={(e) => onToggleReduceMotion(e.target.checked)}
          />
          Giảm chuyển động
        </label>
      </div>

      <div className={`result-summary status-${effectiveStatus}`}>
        <div className="result-chips-row">
          <span className={`meta-chip status-chip-${effectiveStatus}`}>
            {VI.statusLabels[effectiveStatus] || status}
          </span>
          {result?.algorithmId && VI.algorithms[result.algorithmId] && (
            <span className="meta-chip">
              Thuật toán: <strong>{VI.algorithms[result.algorithmId]}</strong>
            </span>
          )}
          {result?.complexity && (
            <span className="meta-chip">
              Độ phức tạp: <strong>{result.complexity}</strong>
            </span>
          )}
          {result?.edgeCountAfterDedup !== undefined && (
            <span className="meta-chip">
              Cạnh chuẩn hóa: <strong>{result.edgeCountAfterDedup}</strong>
            </span>
          )}
          {result?.totalWeightLabel !== undefined && (
            <span className="meta-chip">
              Tổng chi phí: <strong>{result.totalWeightLabel}</strong>
            </span>
          )}
        </div>

        {summaryText && <div style={{ fontSize: '0.9rem', color: '#1e293b' }}>{summaryText}</div>}

        {suggestionText && (
          <div className="muted-note">
            Gợi ý: {suggestionText}
          </div>
        )}

        {result?.pathVertices && result.pathVertices.length > 0 && (
          <div className="path-strip">
            <strong style={{ marginRight: 4 }}>Đường đi:</strong>
            {result.pathVertices.map((v, idx) => (
              <React.Fragment key={`${v}-${idx}`}>
                {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                <span className="vertex-chip is-green">{formatVertexLabel(v, displayLabels)}</span>
              </React.Fragment>
            ))}
          </div>
        )}

        {result?.treeEdgeIds && (
          <div className="path-strip">
            <strong>Cây / Rừng khung:</strong>
            <span>
              <strong>{result.treeEdgeIds.length}</strong> cạnh ({result.treeCount} cây) • Tổng trọng số:{' '}
              <strong>{result.totalWeightLabel}</strong>
            </span>
          </div>
        )}

        {floydPairInfo && (
          <div className="path-strip">
            <strong>
              Cặp {formatVertexLabel(floydPairInfo.u, displayLabels)} →{' '}
              {formatVertexLabel(floydPairInfo.v, displayLabels)}:
            </strong>{' '}
            {floydPairInfo.ok ? (
              <>
                {floydPairInfo.pathVertices.map((v, idx) => (
                  <React.Fragment key={`${v}-${idx}`}>
                    {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                    <span className="vertex-chip is-green">{formatVertexLabel(v, displayLabels)}</span>
                  </React.Fragment>
                ))}
                <span className="meta-chip" style={{ marginLeft: 4 }}>
                  Chi phí = <strong>{floydPairInfo.costLabel}</strong>
                </span>
              </>
            ) : floydPairInfo.status === 'NEGATIVE_CYCLE' ? (
              <span style={{ color: '#b91c1c' }}>Không có chi phí hữu hạn (bị ảnh hưởng bởi chu trình âm).</span>
            ) : floydPairInfo.status === 'INVALID' ? (
              <span style={{ color: '#b91c1c' }}>Đỉnh u hoặc v không hợp lệ.</span>
            ) : (
              <span>Không có đường đi.</span>
            )}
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
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          <div>
            <strong>Bước hiện tại:</strong> {narration}
          </div>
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
          {(simState.round != null ||
            simState.totalCostLabel != null ||
            simState.queue ||
            simState.stack) && (
            <div className="sim-structures-bar">
              {simState.round != null && (
                <div className="sim-struct-box">
                  <strong>Lượt hiện tại:</strong>
                  <span className="vertex-chip">{simState.round}</span>
                </div>
              )}
              {simState.totalCostLabel != null && (
                <div className="sim-struct-box">
                  <strong>Tổng trọng số đang chọn:</strong>
                  <span className="vertex-chip">{simState.totalCostLabel}</span>
                </div>
              )}
              {simState.queue && (
                <div className="sim-struct-box">
                  <strong>Hàng đợi (Queue):</strong>
                  {simState.queue.length === 0 ? (
                    <span className="muted-note">Trống</span>
                  ) : (
                    simState.queue.map((v, idx) => (
                      <span key={`${v}-${idx}`} className="vertex-chip">
                        {formatVertexLabel(v, displayLabels)}
                      </span>
                    ))
                  )}
                </div>
              )}
              {simState.stack && (
                <div className="sim-struct-box">
                  <strong>Ngăn xếp (Stack):</strong>
                  {simState.stack.length === 0 ? (
                    <span className="muted-note">Trống</span>
                  ) : (
                    simState.stack.map((v, idx) => (
                      <React.Fragment key={`${v}-${idx}`}>
                        {idx > 0 && <span style={{ color: '#94a3b8' }}>→</span>}
                        <span className="vertex-chip">{formatVertexLabel(v, displayLabels)}</span>
                      </React.Fragment>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {(hasDist || hasPrev || hasDsu) && (
            <div className="table-card">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Đỉnh</th>
                    {Object.keys(simState.dist || simState.prev || simState.dsu).map((v) => (
                      <th key={v}>{formatVertexLabel(v, displayLabels)}</th>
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
                        <td key={v}>
                          {simState.prev?.[v] != null
                            ? formatVertexLabel(simState.prev[v], displayLabels)
                            : '–'}
                        </td>
                      ))}
                    </tr>
                  )}
                  {hasDsu && (
                    <tr>
                      <th>nhóm DSU</th>
                      {Object.keys(simState.dsu).map((v) => (
                        <td key={v}>{formatVertexLabel(simState.dsu[v], displayLabels)}</td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {isFloyd && floydN > 0 && (
        <FloydMatrix
          n={floydN}
          displayLabels={displayLabels}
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
