import React from 'react';
import { formatNormalizationNotice, VI } from '../config/vi.js';
import { resolveAlgorithmId } from '@prj/graph-core/algorithms';
import { formatVertexLabel } from '../utils/vertexLabels.js';

export default function ControlPanel({
  rawInput,
  onRawInputChange,
  directed,
  onDirectedChange,
  weighted,
  onWeightedChange,
  parseError,
  graph,
  displayLabels = null,
  onUseExample,
  onOpenGenerator,
  onOpenCompare,
  onOpenLargeUpload,
  onApplyInput,
  algorithmId,
  onAlgorithmChange,
  params,
  onParamsChange,
  onRunSimulation,
  onRunFast,
  onRunServer,
  serverJob,
  privateCache,
  onPrivateCacheChange,
  onCancelServerJob,
  onDownloadServerJob,
  onOpenJobHistory,
  isRunning,
  user,
  onSaveGraphToAccount,
  saveGraphState,
  onOpenSavedGraphs,
  className = '',
}) {
  const [graphTitle, setGraphTitle] = React.useState('');

  const needsSource = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'prim', 'hamilton', 'auto_sp'].includes(
    algorithmId
  );
  const needsTarget = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'auto_sp'].includes(algorithmId);
  const showDfsMode = algorithmId === 'dfs';

  const report = graph?.normalizationReport;
  const activeLabels = displayLabels ?? graph?.displayLabels ?? null;
  const hasDisplayLabels = Boolean(activeLabels && graph?.n > 0);
  const vertexIds = hasDisplayLabels
    ? Array.from({ length: graph.n }, (_, idx) => idx + 1)
    : [];
  const isDirty =
    Boolean(graph) &&
    (rawInput !== graph.rawInput || directed !== graph.directed || weighted !== graph.weighted);
  const normalizationText = formatNormalizationNotice(report);

  return (
    <aside className={`panel-card control-panel ${className}`}>
      {/* 1. Cấu hình đồ thị */}
      <div className="cp-section">
        <div className="cp-section-header">
          <div className="cp-heading">
            <span className="cp-step-num" aria-hidden="true">1</span>
            <h2 className="section-title">Cấu hình Đồ thị</h2>
          </div>
        </div>
        <div className="row-2">
          <label className={`toggle-chip ${directed ? 'is-checked' : ''}`}>
            <input
              type="checkbox"
              checked={directed}
              onChange={(e) => onDirectedChange(e.target.checked)}
            />
            <span>{VI.graphTypes.directed}</span>
          </label>
          <label className={`toggle-chip ${weighted ? 'is-checked' : ''}`}>
            <input
              type="checkbox"
              checked={weighted}
              onChange={(e) => onWeightedChange(e.target.checked)}
            />
            <span>{VI.graphTypes.weighted}</span>
          </label>
        </div>
      </div>

      {/* 2. Nhập dữ liệu */}
      <div className="cp-section">
        <div className="cp-section-header">
          <div className="cp-heading">
            <span className="cp-step-num" aria-hidden="true">2</span>
            <h2 className="section-title">Nhập dữ liệu</h2>
          </div>
          <div className="row-wrap" style={{ gap: 5, flexWrap: 'nowrap', flexShrink: 0 }}>
            <button
              type="button"
              className="btn-sm"
              onClick={onUseExample}
              title="Dùng ví dụ theo loại đồ thị đã chọn"
            >
              Ví dụ
            </button>
            <button
              type="button"
              className="btn-sm secondary-soft"
              onClick={onOpenGenerator}
              title="Sinh đồ thị mẫu hoặc benchmark"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v3m0 12v3M3 12h3m12 0h3m-2.6-6.4-2.1 2.1M8.7 15.3l-2.1 2.1m0-11.8 2.1 2.1m6.6 6.6 2.1 2.1" />
              </svg>
              Sinh mẫu
            </button>
          </div>
        </div>

        <div className="editor-meta-bar">
          <span className="muted-note">Tối đa 200 đỉnh • 1.000 cạnh</span>
          {isDirty && <span className="dirty-pill">Chưa nạp thay đổi</span>}
        </div>

        <textarea
          className="graph-input"
          aria-label="Danh sách đỉnh và cạnh"
          value={rawInput}
          onChange={(e) => onRawInputChange(e.target.value)}
          placeholder={weighted ? '4 4\n1 2 4\n2 3 -2' : '4 4\n1 2\n2 3'}
        />

        <button type="button" className="primary" onClick={onApplyInput}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          Nạp &amp; Vẽ đồ thị
        </button>

        {parseError && (
          <div className="alert-box alert-error" role="alert">
            <strong>Lỗi tại dòng {parseError.line ?? '?'}:</strong> {parseError.reason}
            <div className="muted-note" style={{ color: '#7f1d1d', marginTop: 4 }}>
              Cách sửa: {parseError.suggestion}
            </div>
          </div>
        )}

        {normalizationText && (
          <div className="alert-box alert-info" role="status">
            {normalizationText}
          </div>
        )}

        {user ? (
          <div className="account-save-box">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className="subcard-title">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                  <polyline points="17 21 17 13 7 13 7 21" />
                  <polyline points="7 3 7 8 15 8" />
                </svg>
                Lưu lên tài khoản
              </span>
              <button type="button" className="link-btn" onClick={onOpenSavedGraphs}>
                Mở đồ thị đã lưu →
              </button>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <input
                type="text"
                placeholder="Tên đồ thị (vd: Bài tập Dijkstra)"
                value={graphTitle}
                onChange={(e) => setGraphTitle(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (saveGraphState?.saving || !rawInput.trim()) return;
                    const ok = await onSaveGraphToAccount?.(
                      graphTitle.trim() || `Đồ thị ${new Date().toLocaleTimeString('vi-VN')}`
                    );
                    if (ok) setGraphTitle('');
                  }
                }}
                aria-label="Tên đồ thị để lưu"
                style={{ flex: 1, minWidth: 0 }}
              />
              <button
                type="button"
                disabled={saveGraphState?.saving || !rawInput.trim()}
                onClick={async () => {
                  const ok = await onSaveGraphToAccount?.(
                    graphTitle.trim() || `Đồ thị ${new Date().toLocaleTimeString('vi-VN')}`
                  );
                  if (ok) setGraphTitle('');
                }}
              >
                {saveGraphState?.saving ? 'Đang lưu...' : 'Lưu'}
              </button>
            </div>
            {saveGraphState?.message && (
              <div
                className={saveGraphState.isError ? 'alert-box alert-error' : 'alert-box alert-info'}
                role="status"
              >
                {saveGraphState.message}
              </div>
            )}
          </div>
        ) : (
          <div className="muted-note">
            Chế độ Khách: chạy trực tiếp trên trình duyệt (đăng nhập để lưu và mở lại đồ thị).
          </div>
        )}
      </div>

      {/* 3. Thuật toán & Tham số */}
      <div className="cp-section">
        <div className="cp-section-header">
          <div className="cp-heading">
            <span className="cp-step-num" aria-hidden="true">3</span>
            <h2 className="section-title">Thuật toán &amp; Tham số</h2>
          </div>
        </div>

        <select
          aria-label="Chọn thuật toán"
          value={algorithmId}
          onChange={(e) => onAlgorithmChange(e.target.value)}
        >
          <option value="auto_sp">{VI.algorithms.auto_sp}</option>
          <option value="bfs">{VI.algorithms.bfs}</option>
          <option value="dfs">{VI.algorithms.dfs}</option>
          <option value="dijkstra">{VI.algorithms.dijkstra}</option>
          <option value="bellman_ford">{VI.algorithms.bellman_ford}</option>
          <option value="floyd_warshall">{VI.algorithms.floyd_warshall}</option>
          <option value="kruskal">{VI.algorithms.kruskal}</option>
          <option value="prim">{VI.algorithms.prim}</option>
          <option value="hamilton">{VI.algorithms.hamilton}</option>
        </select>

        {algorithmId === 'auto_sp' && graph && (
          <div className="auto-algo-badge" role="status" aria-live="polite">
            <span>Tự động chọn:</span>
            <strong>{VI.algorithms[resolveAlgorithmId('auto_sp', graph)]}</strong>
          </div>
        )}

        {showDfsMode && (
          <label className="field-label">
            Chế độ DFS
            <select
              value={params.dfsMode || 'cycle'}
              onChange={(e) => onParamsChange({ ...params, dfsMode: e.target.value })}
            >
              <option value="cycle">Tìm chu trình</option>
              <option value="path">Tìm 1 đường đi a → b</option>
              <option value="traversal">Duyệt DFS từ nguồn</option>
            </select>
          </label>
        )}

        {((needsSource && !(showDfsMode && params.dfsMode === 'cycle')) ||
          (needsTarget && !(showDfsMode && params.dfsMode !== 'path'))) && (
          <div className="row-2">
            {needsSource && !(showDfsMode && params.dfsMode === 'cycle') && (
              <label className="field-label">
                Đỉnh nguồn (s)
                {hasDisplayLabels ? (
                  <select
                    aria-label="Đỉnh nguồn (s)"
                    value={String(params.source ?? 1)}
                    onChange={(e) => onParamsChange({ ...params, source: Number(e.target.value) })}
                  >
                    {vertexIds.map((id) => (
                      <option key={id} value={String(id)}>
                        {formatVertexLabel(id, activeLabels)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="number"
                    min={1}
                    max={graph?.n || 200}
                    value={params.source ?? 1}
                    onChange={(e) => onParamsChange({ ...params, source: e.target.value })}
                  />
                )}
              </label>
            )}
            {needsTarget && !(showDfsMode && params.dfsMode !== 'path') && (
              <label className="field-label">
                Đỉnh đích (t, tùy chọn)
                {hasDisplayLabels ? (
                  <select
                    aria-label="Đỉnh đích (t, tùy chọn)"
                    value={
                      params.target === undefined || params.target === null || params.target === ''
                        ? ''
                        : String(params.target)
                    }
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        target: e.target.value === '' ? '' : Number(e.target.value),
                      })
                    }
                  >
                    <option value="">Trống = duyệt</option>
                    {vertexIds.map((id) => (
                      <option key={id} value={String(id)}>
                        {formatVertexLabel(id, activeLabels)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="number"
                    min={1}
                    max={graph?.n || 200}
                    placeholder="Trống = duyệt"
                    value={params.target ?? ''}
                    onChange={(e) => onParamsChange({ ...params, target: e.target.value })}
                  />
                )}
              </label>
            )}
          </div>
        )}

        <div className="row-2">
          <button
            type="button"
            className="primary"
            disabled={isRunning || !graph}
            onClick={onRunSimulation}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <polygon points="6 4 20 12 6 20 6 4" />
            </svg>
            Chạy mô phỏng
          </button>
          <button type="button" disabled={isRunning || !graph} onClick={onRunFast}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
            Chạy nhanh
          </button>
        </div>

        <button type="button" disabled={isRunning || !graph} onClick={onOpenCompare}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="18" rx="1" />
            <rect x="14" y="3" width="7" height="18" rx="1" />
          </svg>
          So sánh 2 thuật toán
        </button>

        {user && (
          <div className="account-save-box">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className="subcard-title">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="2" width="20" height="8" rx="2" ry="2" />
                  <rect x="2" y="14" width="20" height="8" rx="2" ry="2" />
                  <line x1="6" y1="6" x2="6.01" y2="6" />
                  <line x1="6" y1="18" x2="6.01" y2="18" />
                </svg>
                Thực thi trên Máy chủ
              </span>
              <button type="button" className="link-btn" onClick={onOpenJobHistory}>
                Lịch sử chạy →
              </button>
            </div>

            <div className="row-2">
              <button
                type="button"
                className="secondary-soft"
                disabled={isRunning || !rawInput.trim() || serverJob?.submitting}
                onClick={onRunServer}
              >
                {serverJob?.submitting ? 'Đang gửi...' : 'Chạy Server'}
              </button>
              <button type="button" onClick={onOpenLargeUpload}>
                Tải file lớn
              </button>
            </div>

            <label className="inline-toggle" style={{ fontSize: '0.78rem' }}>
              <input
                type="checkbox"
                checked={Boolean(privateCache)}
                onChange={(e) => onPrivateCacheChange?.(e.target.checked)}
              />
              Cache riêng tư (chỉ tài khoản này)
            </label>

            {serverJob?.error && (
              <div className="alert-box alert-error" role="alert">
                {serverJob.error}
              </div>
            )}

            {serverJob?.job && (
              <div className="server-job-status">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span className="row-wrap" style={{ gap: 5, fontSize: '0.8rem', fontWeight: 600 }}>
                    <span>Server:</span>
                    <span className={`job-pill job-pill-${serverJob.job.status}`}>
                      {serverJob.job.status}
                    </span>
                    {serverJob.job.cacheHit && (
                      <span className="job-pill job-pill-CACHE">Cache Hit</span>
                    )}
                  </span>
                  {(serverJob.job.status === 'PENDING' || serverJob.job.status === 'RUNNING') && (
                    <button
                      type="button"
                      className="btn-sm danger-outline"
                      disabled={Boolean(serverJob.actionBusy)}
                      onClick={() => onCancelServerJob?.(serverJob.job.id)}
                    >
                      Hủy
                    </button>
                  )}
                  {serverJob.job.status === 'COMPLETED' && serverJob.job.artifactAvailable && (
                    <button
                      type="button"
                      className="btn-sm primary"
                      disabled={Boolean(serverJob.actionBusy)}
                      onClick={() => onDownloadServerJob?.(serverJob.job.id)}
                    >
                      Tải JSON
                    </button>
                  )}
                </div>
                {serverJob.job.errorMessage && (
                  <div className="muted-note" style={{ color: '#b91c1c' }}>
                    {serverJob.job.errorMessage}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
