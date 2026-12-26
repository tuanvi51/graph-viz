import React, { useRef, useState } from 'react';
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
  largeGraph = null,
  uploadingFile = false,
  onClearLargeGraph,
  onSelectUploadFile,
  onRequestUploadClick,
  displayLabels = null,
  onOpenGenerator,
  onOpenCompare,
  onApplyInput,
  algorithmId,
  onAlgorithmChange,
  params,
  onParamsChange,
  onRunSimulation,
  onRunFast,
  isRunning,
  layoutPending = false,
  user,
  onSaveGraphToAccount,
  saveGraphState,
  onOpenSavedGraphs,
  className = '',
}) {
  const [graphTitle, setGraphTitle] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);

  const needsSource = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'prim', 'hamilton', 'auto_sp'].includes(
    algorithmId
  );
  const needsTarget = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'auto_sp'].includes(algorithmId);
  const showDfsMode = algorithmId === 'dfs';
  const targetRequired = showDfsMode && params.dfsMode === 'path';
  const targetLabel = targetRequired ? 'Đỉnh đích (t, bắt buộc)' : 'Đỉnh đích (t, tùy chọn)';
  const targetPlaceholder = targetRequired ? 'Chọn đỉnh đích' : 'Trống = duyệt';

  const isLargeMode = Boolean(largeGraph);
  const isConfigLocked = Boolean(largeGraph && !largeGraph.hasLocalFile);

  const report = graph?.normalizationReport;
  const activeLabels = displayLabels ?? graph?.displayLabels ?? null;
  const hasDisplayLabels = Boolean(!isLargeMode && activeLabels && graph?.n > 0);
  const vertexIds = hasDisplayLabels
    ? Array.from({ length: graph.n }, (_, idx) => idx + 1)
    : [];
  const isDirty =
    Boolean(!isLargeMode && !layoutPending && graph) && rawInput !== graph.rawInput;
  const normalizationText = !isLargeMode ? formatNormalizationNotice(report) : '';

  const handleTriggerFileBrowse = () => {
    if (onRequestUploadClick && onRequestUploadClick() === false) {
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = (e) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    onSelectUploadFile?.(picked);
  };

  const isFileDragEvent = (e) =>
    Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDragOver = (e) => {
    if (!isFileDragEvent(e) || uploadingFile) return;
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setDragActive(false);
  };

  const handleDrop = (e) => {
    if (!isFileDragEvent(e) || uploadingFile) return;
    e.preventDefault();
    setDragActive(false);
    if (onRequestUploadClick && onRequestUploadClick() === false) {
      return;
    }
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      onSelectUploadFile?.(dropped);
    }
  };

  const autoResolvedTarget =
    graph ||
    (largeGraph
      ? {
          weighted: largeGraph.weighted,
          hasNegativeEdge: Boolean(largeGraph.hasNegativeEdge),
          edges: [],
        }
      : null);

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
              disabled={isConfigLocked || uploadingFile}
              onChange={(e) => onDirectedChange(e.target.checked)}
            />
            <span>{VI.graphTypes.directed}</span>
          </label>
          <label className={`toggle-chip ${weighted ? 'is-checked' : ''}`}>
            <input
              type="checkbox"
              checked={weighted}
              disabled={isConfigLocked || uploadingFile}
              onChange={(e) => onWeightedChange(e.target.checked)}
            />
            <span>{VI.graphTypes.weighted}</span>
          </label>
        </div>
        {isConfigLocked && (
          <div className="muted-note">
            Thuộc tính cố định theo đồ thị lớn đã lưu. Bấm &quot;Nhập tay mới&quot; hoặc &quot;Tải file&quot; để thay đổi.
          </div>
        )}
      </div>

      {/* 2. Nhập dữ liệu */}
      <div
        className={`cp-section ${dragActive ? 'dropzone-active' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="cp-section-header">
          <div className="cp-heading">
            <span className="cp-step-num" aria-hidden="true">2</span>
            <h2 className="section-title">Nhập dữ liệu</h2>
          </div>
          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn-sm secondary-soft"
              style={{ whiteSpace: 'nowrap' }}
              disabled={uploadingFile}
              onClick={onOpenGenerator}
              title="Sinh đồ thị ngẫu nhiên theo số đỉnh và số cạnh"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v3m0 12v3M3 12h3m12 0h3m-2.6-6.4-2.1 2.1M8.7 15.3l-2.1 2.1m0-11.8 2.1 2.1m6.6 6.6 2.1 2.1" />
              </svg>
              Sinh mẫu
            </button>
            <button
              type="button"
              className="btn-sm secondary-soft"
              style={{ whiteSpace: 'nowrap' }}
              disabled={uploadingFile}
              onClick={handleTriggerFileBrowse}
              title={
                user
                  ? 'Tải file đồ thị (.txt, .csv, .json — hỗ trợ tới 25 MB / 100.000 đỉnh)'
                  : 'Đăng nhập để mở khóa tải file dữ liệu (.txt, .csv, .json)'
              }
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              {uploadingFile ? 'Đang tải...' : 'Tải file'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.csv,.json"
              hidden
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
          </div>
        </div>

        {isLargeMode ? (
          <div className="large-input-card" role="status">
            <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#1e3a8a' }}>
              {largeGraph.title}
            </div>
            <div className="saved-item-chips">
              <span className="mini-tag">
                {largeGraph.vertexCount.toLocaleString('vi-VN')} đỉnh
              </span>
              <span className="mini-tag">
                {largeGraph.edgeCount.toLocaleString('vi-VN')} cạnh
              </span>
              <span className="mini-tag">
                {directed ? 'Có hướng' : 'Vô hướng'}
              </span>
              <span className="mini-tag">
                {weighted ? 'Có trọng số' : 'Không trọng số'}
              </span>
            </div>
            <button
              type="button"
              className="btn-sm"
              disabled={isRunning || uploadingFile}
              onClick={onClearLargeGraph}
            >
              Nhập tay mới
            </button>
          </div>
        ) : (
          <>
            {isDirty && (
              <div className="editor-meta-bar" style={{ justifyContent: 'flex-end' }}>
                <span className="dirty-pill">Chưa nạp thay đổi</span>
              </div>
            )}

            <textarea
              className="graph-input"
              aria-label="Danh sách đỉnh và cạnh"
              value={rawInput}
              onChange={(e) => onRawInputChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  onApplyInput?.();
                }
              }}
              placeholder={
                weighted
                  ? 'A B 4\nB C -2\nA C 7\n(hoặc nhập n m, CSV, JSON)'
                  : 'A B\nB C\nC D\n(hoặc nhập n m, CSV, JSON)'
              }
            />

            <button type="button" className="primary" disabled={uploadingFile} onClick={onApplyInput}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              Nạp &amp; Vẽ đồ thị
            </button>
          </>
        )}

        {parseError && (
          <div className="alert-box alert-error" role="alert">
            <strong>{parseError.line ? `Lỗi tại dòng ${parseError.line}:` : 'Thông báo:'}</strong>{' '}
            {parseError.reason}
            {parseError.suggestion && (
              <div className="muted-note" style={{ color: '#7f1d1d', marginTop: 4 }}>
                Cách sửa: {parseError.suggestion}
              </div>
            )}
          </div>
        )}

        {!isLargeMode && !layoutPending && !isDirty && !parseError && report?.headerFallbackLine != null && (
          <div className="alert-box alert-warn" role="status">
            Dòng {report.headerFallbackLine} được đọc như một cạnh. Nếu đó là tiêu đề <code>n m</code>,
            hãy kiểm tra số đỉnh, số dòng cạnh và chỉ số các đỉnh. Dùng CSV nếu muốn ghi rõ danh sách cạnh.
          </div>
        )}

        {normalizationText && (
          <div className="alert-box alert-info" role="status">
            {normalizationText}
          </div>
        )}

        {user && !isLargeMode && (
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
                placeholder="Tên đồ thị"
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

        {algorithmId === 'auto_sp' && autoResolvedTarget && (
          <div className="auto-algo-badge" role="status" aria-live="polite">
            <span>Tự động chọn:</span>
            <strong>{VI.algorithms[resolveAlgorithmId('auto_sp', autoResolvedTarget)]}</strong>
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
                {isLargeMode ? (
                  <input
                    type="text"
                    placeholder="VD: 1 hoặc tên đỉnh"
                    value={params.source ?? '1'}
                    onChange={(e) => onParamsChange({ ...params, source: e.target.value })}
                  />
                ) : hasDisplayLabels ? (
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
            {needsTarget && (!showDfsMode || targetRequired) && (
              <label className="field-label">
                {targetLabel}
                {isLargeMode ? (
                  <input
                    type="text"
                    required={targetRequired}
                    placeholder={targetRequired ? 'Nhập đỉnh đích' : targetPlaceholder}
                    value={params.target ?? ''}
                    onChange={(e) => onParamsChange({ ...params, target: e.target.value })}
                  />
                ) : hasDisplayLabels ? (
                  <select
                    aria-label={targetLabel}
                    required={targetRequired}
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
                    <option value="">{targetPlaceholder}</option>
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
                    required={targetRequired}
                    placeholder={targetRequired ? 'Nhập đỉnh đích' : targetPlaceholder}
                    value={params.target ?? ''}
                    onChange={(e) => onParamsChange({ ...params, target: e.target.value })}
                  />
                )}
              </label>
            )}
          </div>
        )}

        {isLargeMode ? (
          <div className="row-2">
            <button
              type="button"
              disabled
              title="Chỉ hỗ trợ diễn hoạt từng bước cho đồ thị ≤ 200 đỉnh • 1.000 cạnh"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
              Chạy mô phỏng
            </button>
            <button
              type="button"
              className="primary"
              disabled={isRunning || uploadingFile}
              onClick={onRunFast}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              {isRunning ? 'Đang xử lý...' : 'Chạy thuật toán'}
            </button>
          </div>
        ) : (
          <div className="row-2">
            <button
              type="button"
              className="primary"
              disabled={isRunning || uploadingFile || !graph}
              onClick={onRunSimulation}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
              Chạy mô phỏng
            </button>
            <button
              type="button"
              disabled={isRunning || uploadingFile || !graph}
              onClick={onRunFast}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              Chạy nhanh
            </button>
          </div>
        )}

        <button
          type="button"
          disabled={isRunning || uploadingFile || (!graph && !isLargeMode)}
          onClick={onOpenCompare}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="18" rx="1" />
            <rect x="14" y="3" width="7" height="18" rx="1" />
          </svg>
          So sánh 2 thuật toán
        </button>
      </div>
    </aside>
  );
}
