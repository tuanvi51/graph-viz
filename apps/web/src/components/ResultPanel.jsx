import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatWeightUnits } from '@prj/graph-core/fixedPoint';
import { VI, formatMessage } from '../config/vi.js';
import {
  formatDisplayMessageParams,
  formatMessageParams,
  formatVertexLabel,
} from '../utils/vertexLabels.js';
import FloydMatrix from './FloydMatrix.jsx';

const MAX_INLINE_ORDER_CHIPS = 32;

const SERVER_STAGE_LABELS = {
  PENDING: 'Đang xếp hàng đợi',
  RUNNING: 'Đang thực thi',
  PARSING: 'Đang đọc & chuẩn hóa đồ thị',
  COMPUTING: 'Đang tính toán thuật toán',
  WRITING_OUTPUT: 'Đang ghi file kết quả',
  COMPLETED: 'Hoàn thành',
  FAILED: 'Thất bại',
  TIMEOUT: 'Quá thời gian',
  CANCELLED: 'Đã hủy',
};

export function cleanComplexityLabel(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/\s*\[[^\]]*\]\s*$/u, '').trim();
}

export function buildFinalSingleSourceRows(result, n = 0) {
  if (!result || (Array.isArray(result.pathVertices) && result.pathVertices.length > 0)) {
    return [];
  }
  const hasExplicitTarget =
    result.params?.target !== undefined &&
    result.params?.target !== null &&
    result.params?.target !== '';
  if (hasExplicitTarget) {
    return [];
  }
  const hasDistUnits = Array.isArray(result.distUnits) && result.distUnits.length > 1;
  const hasBfsLevels = Array.isArray(result?.parentTree?.level) && result.parentTree.level.length > 1;
  if (!hasDistUnits && !hasBfsLevels) return [];

  const totalN =
    Number(n) ||
    Number(result?.parentTree?.n) ||
    (hasDistUnits ? result.distUnits.length - 1 : result.parentTree.level.length - 1);
  if (!Number.isInteger(totalN) || totalN < 1) return [];

  const affectedSet = new Set(
    Array.isArray(result.affectedVertices) ? result.affectedVertices.map(Number) : []
  );
  const parentArr = result?.parentTree?.parentVertex || [];
  const rows = [];

  for (let v = 1; v <= totalN; v++) {
    let distText = '∞';
    let isNegativeCycle = false;

    if (affectedSet.has(v)) {
      distText = '-∞';
      isNegativeCycle = true;
    } else if (hasDistUnits) {
      const rawDist = result.distUnits[v];
      distText = rawDist === null || rawDist === undefined ? '∞' : formatWeightUnits(rawDist);
    } else if (hasBfsLevels) {
      const lv = result.parentTree.level[v];
      distText = lv === null || lv === undefined || lv < 0 ? '∞' : String(lv);
    }

    const rawPrev = parentArr[v];
    const prevId = Number.isInteger(rawPrev) && rawPrev >= 1 ? rawPrev : null;
    rows.push({ vertexId: v, distText, prevId, isNegativeCycle });
  }

  return rows;
}

export default function ResultPanel({
  status,
  graph = null,
  result,
  simState,
  isSimulating,
  floydPairInfo,
  onSelectFloydPair,
  serverJobState = null,
  onCancelServerJob,
  onDownloadResult,
  onQueryServerFloydPair,
  historyTruncated,
  className = '',
}) {
  const [serverPairU, setServerPairU] = useState('1');
  const [serverPairV, setServerPairV] = useState('2');
  const tableScrollRef = useRef(null);

  const displayLabels = graph?.displayLabels ?? null;
  const serverJob = serverJobState?.job ?? null;
  const serverSummary = serverJob?.summaryJson ?? null;
  const isServerActive =
    Boolean(serverJobState?.submitting) ||
    serverJob?.status === 'PENDING' ||
    serverJob?.status === 'RUNNING';

  const narration = simState
    ? formatMessage(simState.textKey, formatMessageParams(simState.textParams, displayLabels))
    : '';

  const activeResult = result || serverSummary;
  const summaryText = result?.summaryKey
    ? formatMessage(
        result.summaryKey,
        formatDisplayMessageParams(result.summaryParams, displayLabels)
      )
    : serverSummary?.summaryKey
      ? formatMessage(
          serverSummary.summaryKey,
          formatDisplayMessageParams(serverSummary.summaryParams, null)
        )
      : null;

  const suggestionText =
    result?.suggestionKey && result.suggestionKey !== result.summaryKey
      ? formatMessage(
          result.suggestionKey,
          formatMessageParams(result.summaryParams, displayLabels)
        )
      : null;

  const hasDist = Boolean(simState?.dist && Object.keys(simState.dist).length > 0);
  const hasPrev = Boolean(simState?.prev && Object.keys(simState.prev).length > 0);
  const hasDsu = Boolean(simState?.dsu && Object.keys(simState.dsu).length > 0);

  const tableVertices =
    hasDist || hasPrev || hasDsu
      ? Object.keys(simState.dist || simState.prev || simState.dsu)
      : [];

  const activeVertexSet = useMemo(
    () => new Set(Array.isArray(simState?.activeVertices) ? simState.activeVertices.map(Number) : []),
    [simState?.activeVertices]
  );

  useEffect(() => {
    const container = tableScrollRef.current;
    const firstActive = simState?.activeVertices?.[0];
    if (!container || firstActive === undefined || firstActive === null) return;
    const rowEl = container.querySelector(`tr[data-vertex-row="${firstActive}"]`);
    if (!rowEl) return;
    const headerH = container.querySelector('thead')?.offsetHeight ?? 30;
    const rowTop = rowEl.offsetTop;
    const rowBottom = rowTop + rowEl.offsetHeight;
    const viewTop = container.scrollTop + headerH;
    const viewBottom = container.scrollTop + container.clientHeight;
    if (rowTop < viewTop) {
      container.scrollTop = Math.max(0, rowTop - headerH - 4);
    } else if (rowBottom > viewBottom) {
      container.scrollTop = rowBottom - container.clientHeight + 4;
    }
  }, [simState]);

  const isLocalFloyd =
    result?.algorithmId === 'floyd_warshall' ||
    (simState != null && (simState.floydPivot != null || Boolean(simState.floydUpdates)));
  const floydN = result?.matrix?.n || simState?.n || 0;

  const isServerFloydCompleted =
    !result &&
    serverJob?.status === 'COMPLETED' &&
    serverJob?.resolvedAlgorithmId === 'floyd_warshall' &&
    Boolean(serverJob?.artifactAvailable);

  const effectiveStatus = isServerActive
    ? 'RUNNING'
    : result?.status ||
      serverSummary?.status ||
      (serverJob?.status === 'FAILED' || serverJob?.status === 'TIMEOUT'
        ? 'ERROR'
        : serverJob?.status === 'CANCELLED'
          ? 'CANCELLED'
          : status);

  const resolvedAlgoId =
    result?.algorithmId ||
    serverSummary?.algorithmId ||
    serverJob?.resolvedAlgorithmId ||
    serverJob?.requestedAlgorithmId ||
    null;

  const canDownload =
    Boolean(onDownloadResult) &&
    ((Boolean(result) && !isSimulating && result.status !== 'NOT_APPLICABLE') ||
      (serverJob?.status === 'COMPLETED' && Boolean(serverJob?.artifactAvailable)));

  const downloadingFormat = serverJobState?.downloadingFormat ?? null;

  const finalSingleSourceRows = useMemo(
    () => (!simState && result ? buildFinalSingleSourceRows(result, graph?.n) : []),
    [simState, result, graph?.n]
  );

  const isIdleCompact =
    effectiveStatus === 'IDLE' &&
    !isServerActive &&
    !activeResult &&
    !simState &&
    !serverJobState?.error &&
    !serverJob?.errorMessage &&
    !floydPairInfo;

  if (isIdleCompact) {
    return (
      <section className={`panel-card result-panel is-idle ${className}`}>
        <div className="result-header">
          <div className="cp-heading">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
            </svg>
            <h2 className="section-title">Kết quả &amp; Diễn giải</h2>
          </div>
          <span className="meta-chip status-chip-IDLE">{VI.statusLabels.IDLE}</span>
        </div>
      </section>
    );
  }

  const cleanedComplexity = cleanComplexityLabel(activeResult?.complexity);
  const isMstAlgo =
    Boolean(result?.treeEdgeIds) || resolvedAlgoId === 'kruskal' || resolvedAlgoId === 'prim';

  const edgeMetricCount =
    activeResult?.hops !== undefined
      ? activeResult.hops
      : Array.isArray(result?.treeEdgeIds)
        ? result.treeEdgeIds.length
        : Array.isArray(result?.pathVertices) && result.pathVertices.length > 0
          ? result.pathVertices.length - 1
          : null;

  const hasVisualPath = Boolean(result?.pathVertices && result.pathVertices.length > 0);
  const hasVisualCycle = Boolean(
    !hasVisualPath &&
      effectiveStatus !== 'UNREACHABLE' &&
      result?.cycleVertices &&
      result.cycleVertices.length > 0
  );
  const isNegCycleDisplay =
    effectiveStatus === 'NEGATIVE_CYCLE' || Boolean(result?.hasNegativeCycle);
  const hasVisualOrder = Boolean(
    !hasVisualPath &&
      !hasVisualCycle &&
      Array.isArray(result?.order) &&
      result.order.length > 0 &&
      (resolvedAlgoId === 'bfs' || resolvedAlgoId === 'dfs')
  );

  const hasCompleteVisualSolution =
    hasVisualPath || hasVisualCycle || hasVisualOrder || Boolean(result?.treeEdgeIds);

  const hasTraceSimContent = Boolean(simState);
  const hasRightPane = hasTraceSimContent || finalSingleSourceRows.length > 0;

  return (
    <section className={`panel-card result-panel ${className}`}>
      <div className="result-header">
        <div className="cp-heading">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
          </svg>
          <h2 className="section-title">Kết quả &amp; Diễn giải</h2>
        </div>

        {canDownload && (
          <div className="row-wrap" style={{ gap: 6 }}>
            {(['json', 'txt', 'csv']).map((fmt) => {
              const label = fmt.toUpperCase();
              return (
                <button
                  key={fmt}
                  type="button"
                  className="btn-sm export-btn"
                  title={`Tải ${label}`}
                  disabled={Boolean(downloadingFormat)}
                  onClick={() => onDownloadResult(fmt)}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  {downloadingFormat === fmt ? '...' : label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {isServerActive && (
        <div className="alert-box alert-info" role="status">
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span className="row-wrap" style={{ gap: 7, fontWeight: 600 }}>
              <svg className="spin-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
              <span>
                {serverJobState?.submitting
                  ? 'Đang gửi dữ liệu & khởi tạo tác vụ...'
                  : SERVER_STAGE_LABELS[serverJobState?.stage] ||
                    SERVER_STAGE_LABELS[serverJob?.status] ||
                    'Đang xử lý...'}
              </span>
            </span>
            {serverJob?.id && onCancelServerJob && (
              <button
                type="button"
                className="btn-sm danger-outline"
                disabled={Boolean(serverJobState?.cancelling)}
                onClick={() => onCancelServerJob(serverJob.id)}
              >
                {serverJobState?.cancelling ? 'Đang hủy...' : 'Hủy tính toán'}
              </button>
            )}
          </div>
        </div>
      )}

      {serverJobState?.error && (
        <div className="alert-box alert-error" role="alert">
          {serverJobState.error}
        </div>
      )}

      {serverJob?.errorMessage && !serverJobState?.error && (
        <div className="alert-box alert-error" role="alert">
          {serverJob.errorMessage}
        </div>
      )}

      {historyTruncated && (
        <div className="alert-box alert-warn">
          Lịch sử mô phỏng đã đạt giới hạn bộ nhớ nên đã dừng ghi thêm bước trung gian; kết quả cuối cùng vẫn được tính đầy đủ và chính xác.
        </div>
      )}

      <div className={`result-body-grid ${hasRightPane ? 'is-split' : ''}`}>
        <div className="result-verdict-pane">
          <div className={`result-summary status-${effectiveStatus}`}>
            <div className="result-chips-row">
              <span className={`meta-chip status-chip-${effectiveStatus}`}>
                {VI.statusLabels[effectiveStatus] || effectiveStatus}
              </span>
              {resolvedAlgoId && VI.algorithms[resolvedAlgoId] && (
                <span className="meta-chip">
                  <strong>{VI.algorithms[resolvedAlgoId]}</strong>
                </span>
              )}
              {activeResult?.totalWeightLabel !== undefined && (
                <span className="meta-chip">
                  {isMstAlgo ? 'Tổng trọng số:' : 'Chi phí:'}{' '}
                  <strong>{activeResult.totalWeightLabel}</strong>
                </span>
              )}
              {edgeMetricCount !== null && (
                <span className="meta-chip">
                  Số cạnh: <strong>{edgeMetricCount}</strong>
                </span>
              )}
              {activeResult?.treeCount > 1 && (
                <span className="meta-chip">
                  Rừng khung: <strong>{activeResult.treeCount} cây</strong>
                </span>
              )}
              {cleanedComplexity && (
                <span className="meta-chip">
                  <strong>{cleanedComplexity}</strong>
                </span>
              )}
              {serverJob?.cacheHit && (
                <span className="job-pill job-pill-CACHE">Cache Hit</span>
              )}
            </div>

            {hasVisualPath && (
              <div className="path-strip">
                <strong style={{ marginRight: 4 }}>Đường đi:</strong>
                {result.pathVertices.slice(0, MAX_INLINE_ORDER_CHIPS).map((v, idx) => (
                  <React.Fragment key={`path-${idx}-${v}`}>
                    {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                    <span className="vertex-chip is-green">{formatVertexLabel(v, displayLabels)}</span>
                  </React.Fragment>
                ))}
                {result.pathVertices.length > MAX_INLINE_ORDER_CHIPS && (
                  <span className="meta-chip">
                    +{result.pathVertices.length - MAX_INLINE_ORDER_CHIPS} đỉnh
                  </span>
                )}
              </div>
            )}

            {hasVisualCycle && (
              <div className="path-strip">
                <strong style={{ marginRight: 4 }}>
                  {isNegCycleDisplay ? 'Chu trình âm:' : 'Chu trình:'}
                </strong>
                {result.cycleVertices.slice(0, MAX_INLINE_ORDER_CHIPS).map((v, idx) => (
                  <React.Fragment key={`cyc-${idx}-${v}`}>
                    {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                    <span className={`vertex-chip ${isNegCycleDisplay ? 'is-red' : 'is-purple'}`}>
                      {formatVertexLabel(v, displayLabels)}
                    </span>
                  </React.Fragment>
                ))}
                {result.cycleVertices.length > MAX_INLINE_ORDER_CHIPS && (
                  <span className="meta-chip">
                    +{result.cycleVertices.length - MAX_INLINE_ORDER_CHIPS} đỉnh
                  </span>
                )}
              </div>
            )}

            {hasVisualOrder && (
              <div className="path-strip">
                <strong style={{ marginRight: 4 }}>Thứ tự duyệt:</strong>
                {result.order.slice(0, MAX_INLINE_ORDER_CHIPS).map((v, idx) => (
                  <React.Fragment key={`ord-${idx}-${v}`}>
                    {idx > 0 && <span style={{ color: '#94a3b8', fontWeight: 600 }}>→</span>}
                    <span className="vertex-chip is-blue">{formatVertexLabel(v, displayLabels)}</span>
                  </React.Fragment>
                ))}
                {result.order.length > MAX_INLINE_ORDER_CHIPS && (
                  <span className="meta-chip">
                    +{result.order.length - MAX_INLINE_ORDER_CHIPS} đỉnh
                  </span>
                )}
              </div>
            )}

            {!hasCompleteVisualSolution && summaryText && (
              <div style={{ fontSize: '0.88rem', color: '#1e293b' }}>{summaryText}</div>
            )}

            {hasVisualPath && result?.hasNegativeCycle && effectiveStatus === 'FOUND' && (
              <div className="muted-note" style={{ color: '#92400e' }}>
                Lưu ý: đồ thị có chu trình âm nhưng không dẫn tới đích.
              </div>
            )}

            {suggestionText && (
              <div className="muted-note">
                Gợi ý: {suggestionText}
              </div>
            )}

            {floydPairInfo && (
              <div className="path-strip">
                <strong>
                  Cặp {floydPairInfo.uLabel ?? formatVertexLabel(floydPairInfo.u, displayLabels)} →{' '}
                  {floydPairInfo.vLabel ?? formatVertexLabel(floydPairInfo.v, displayLabels)}:
                </strong>{' '}
                {floydPairInfo.ok ? (
                  <>
                    {(floydPairInfo.pathVerticesLabeled || floydPairInfo.pathVertices || []).map(
                      (v, idx) => (
                        <React.Fragment key={`fw-${idx}-${v}`}>
                          {idx > 0 && <span style={{ color: '#64748b', fontWeight: 700 }}>→</span>}
                          <span className="vertex-chip is-green">
                            {floydPairInfo.pathVerticesLabeled ? v : formatVertexLabel(v, displayLabels)}
                          </span>
                        </React.Fragment>
                      )
                    )}
                    <span className="meta-chip" style={{ marginLeft: 4 }}>
                      Chi phí = <strong>{floydPairInfo.costLabel}</strong>
                    </span>
                  </>
                ) : floydPairInfo.status === 'NEGATIVE_CYCLE' ? (
                  <span style={{ color: '#b91c1c' }}>
                    Không có chi phí hữu hạn (bị ảnh hưởng bởi chu trình âm).
                  </span>
                ) : floydPairInfo.status === 'INVALID' ? (
                  <span style={{ color: '#b91c1c' }}>Đỉnh u hoặc v không hợp lệ.</span>
                ) : (
                  <span>Không có đường đi.</span>
                )}
              </div>
            )}
          </div>

          {isServerFloydCompleted && onQueryServerFloydPair && (
            <div className="account-save-box" style={{ marginTop: 10 }}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Tra cặp đỉnh (u → v):</span>
                <input
                  type="text"
                  value={serverPairU}
                  onChange={(e) => setServerPairU(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onQueryServerFloydPair(serverPairU, serverPairV);
                    }
                  }}
                  style={{ width: 84, padding: '5px 8px' }}
                  placeholder="Đỉnh u"
                  aria-label="Đỉnh u truy vấn Floyd"
                />
                <span>→</span>
                <input
                  type="text"
                  value={serverPairV}
                  onChange={(e) => setServerPairV(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onQueryServerFloydPair(serverPairU, serverPairV);
                    }
                  }}
                  style={{ width: 84, padding: '5px 8px' }}
                  placeholder="Đỉnh v"
                  aria-label="Đỉnh v truy vấn Floyd"
                />
                <button
                  type="button"
                  className="btn-sm secondary-soft"
                  disabled={Boolean(serverJobState?.pairQuerying)}
                  onClick={() => onQueryServerFloydPair(serverPairU, serverPairV)}
                >
                  {serverJobState?.pairQuerying ? 'Đang tra...' : 'Truy vấn'}
                </button>
              </div>
            </div>
          )}
        </div>

        {hasRightPane && (
          <div className="result-trace-pane">
            {simState && (
              <>
                <div className="step-narration" aria-live="polite" aria-atomic="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                  <div>
                    <strong>Bước hiện tại:</strong> {narration}
                  </div>
                </div>

                {(simState.round != null ||
                  simState.totalCostLabel != null ||
                  simState.queue ||
                  simState.stack) && (
                  <div className="sim-structures-bar">
                    {simState.round != null && (
                      <div className="sim-struct-box">
                        <strong>Lượt:</strong>
                        <span className="vertex-chip">{simState.round}</span>
                      </div>
                    )}
                    {simState.totalCostLabel != null && (
                      <div className="sim-struct-box">
                        <strong>Tổng đang chọn:</strong>
                        <span className="vertex-chip">{simState.totalCostLabel}</span>
                      </div>
                    )}
                    {simState.queue && (
                      <div className="sim-struct-box">
                        <strong>Queue:</strong>
                        {simState.queue.length === 0 ? (
                          <span className="muted-note">Trống</span>
                        ) : (
                          simState.queue.map((v, idx) => (
                            <span key={`q-${idx}-${v}`} className="vertex-chip is-blue">
                              {formatVertexLabel(v, displayLabels)}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                    {simState.stack && (
                      <div className="sim-struct-box">
                        <strong>Stack:</strong>
                        {simState.stack.length === 0 ? (
                          <span className="muted-note">Trống</span>
                        ) : (
                          simState.stack.map((v, idx) => (
                            <React.Fragment key={`st-${idx}-${v}`}>
                              {idx > 0 && <span style={{ color: '#94a3b8' }}>→</span>}
                              <span className="vertex-chip">{formatVertexLabel(v, displayLabels)}</span>
                            </React.Fragment>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {tableVertices.length > 0 && (
                  <div ref={tableScrollRef} className="table-card table-card-vertical">
                    <table className="data-table data-table-vertical">
                      <thead>
                        <tr>
                          <th>Đỉnh</th>
                          {hasDist && <th>dist</th>}
                          {hasPrev && <th>prev</th>}
                          {hasDsu && <th>Nhóm DSU</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {tableVertices.map((v) => {
                          const isRowActive = activeVertexSet.has(Number(v));
                          return (
                            <tr
                              key={`row-${v}`}
                              data-vertex-row={v}
                              className={isRowActive ? 'is-active-row' : undefined}
                            >
                              <th>{formatVertexLabel(v, displayLabels)}</th>
                              {hasDist && <td>{simState.dist?.[v] ?? '–'}</td>}
                              {hasPrev && (
                                <td>
                                  {simState.prev?.[v] != null
                                    ? formatVertexLabel(simState.prev[v], displayLabels)
                                    : '–'}
                                </td>
                              )}
                              {hasDsu && (
                                <td>
                                  {simState.dsu?.[v] != null
                                    ? formatVertexLabel(simState.dsu[v], displayLabels)
                                    : '–'}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {!simState && finalSingleSourceRows.length > 0 && (
              <div className="final-dist-box">
                <div className="final-dist-title">
                  <span>Bảng khoảng cách từ nguồn</span>
                  <span className="muted-note">{finalSingleSourceRows.length} đỉnh</span>
                </div>
                <div className="table-card table-card-vertical">
                  <table className="data-table data-table-vertical">
                    <thead>
                      <tr>
                        <th>Đỉnh</th>
                        <th>dist</th>
                        <th>prev</th>
                      </tr>
                    </thead>
                    <tbody>
                      {finalSingleSourceRows.map((row) => (
                        <tr
                          key={`final-${row.vertexId}`}
                          className={row.isNegativeCycle ? 'is-neg-row' : undefined}
                        >
                          <th>{formatVertexLabel(row.vertexId, displayLabels)}</th>
                          <td style={row.isNegativeCycle ? { color: '#dc2626', fontWeight: 700 } : undefined}>
                            {row.distText}
                          </td>
                          <td>
                            {row.prevId != null ? formatVertexLabel(row.prevId, displayLabels) : '–'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {isLocalFloyd && floydN > 0 && (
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
