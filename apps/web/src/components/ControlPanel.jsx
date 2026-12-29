import React, { useMemo, useRef, useState } from 'react';
import { formatNormalizationNotice, VI } from '../config/vi.js';
import {
  ALGORITHM_CATEGORIES,
  getAlgorithmInputRequirements,
  getCategoryConfig,
  getSelectionForAlgorithmInCategory,
  getSelectionForCategory,
  getTaskCategory,
  hasTargetValue,
} from '../config/algorithmCatalog.js';
import { formatVertexLabel } from '../utils/vertexLabels.js';
import VertexCombobox from './VertexCombobox.jsx';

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
  onSearchLargeVertices = null,
  displayLabels = null,
  onOpenGenerator,
  onOpenCompare,
  onApplyInput,
  algorithmId,
  onAlgorithmChange,
  onAlgorithmSelectionChange,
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

  const taskCategory = getTaskCategory(algorithmId, params);
  const activeCategory = getCategoryConfig(taskCategory);
  const selectedAlgorithmId = activeCategory.algorithms.some((item) => item.id === algorithmId)
    ? algorithmId
    : activeCategory.defaultAlgorithmId;
  const { needsSource, needsTarget } = getAlgorithmInputRequirements(selectedAlgorithmId, params);
  const isCycleSourceOptional = taskCategory === 'cycle' && selectedAlgorithmId === 'dfs';
  const sourceLabel = isCycleSourceOptional ? 'Đỉnh bắt đầu (tùy chọn)' : 'Đỉnh nguồn (s)';
  const sourceOptionalPlaceholder = 'Trống = Toàn đồ thị';
  const targetLabel = 'Đỉnh đích (t, tùy chọn)';
  const targetPlaceholder = 'Trống = duyệt';

  const applySelection = (nextAlgorithmId, nextParams) => {
    if (onAlgorithmSelectionChange) {
      onAlgorithmSelectionChange(nextAlgorithmId, nextParams);
      return;
    }
    onAlgorithmChange?.(nextAlgorithmId);
    onParamsChange?.(nextParams);
  };

  const handleParamsUpdate = (nextParams) => {
    if (taskCategory === 'path' && selectedAlgorithmId === 'dfs') {
      onParamsChange?.({
        ...nextParams,
        dfsMode: hasTargetValue(nextParams.target) ? 'path' : 'traversal',
      });
      return;
    }
    onParamsChange?.(nextParams);
  };

  const isLargeMode = Boolean(largeGraph);
  const isConfigLocked = Boolean(largeGraph && !largeGraph.hasLocalFile);

  const report = graph?.normalizationReport;
  const activeLabels = displayLabels ?? graph?.displayLabels ?? null;
  const vertexOptions = useMemo(() => {
    if (isLargeMode || !graph?.n || graph.n < 1) return [];
    return Array.from({ length: graph.n }, (_, idx) => {
      const id = idx + 1;
      return {
        value: id,
        label: formatVertexLabel(id, activeLabels),
      };
    });
  }, [isLargeMode, graph?.n, activeLabels]);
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
          <div
            className={`alert-box ${
              report?.defaultedWeightCount || report?.ignoredWeightCount ? 'alert-warn' : 'alert-info'
            }`}
            role="status"
          >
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

        <label className="field-label">
          Bài toán
          <select
            aria-label="Chọn bài toán"
            value={taskCategory}
            onChange={(e) => {
              const next = getSelectionForCategory(e.target.value, params, {
                defaultSource: isLargeMode ? (largeGraph?.firstVertexLabel || '1') : 1,
              });
              applySelection(next.algorithmId, next.params);
            }}
          >
            {ALGORITHM_CATEGORIES.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field-label">
          Thuật toán
          <select
            aria-label="Chọn thuật toán"
            value={selectedAlgorithmId}
            onChange={(e) => {
              const next = getSelectionForAlgorithmInCategory(
                taskCategory,
                e.target.value,
                params
              );
              applySelection(next.algorithmId, next.params);
            }}
          >
            {activeCategory.algorithms.map((algo) => (
              <option key={algo.id} value={algo.id}>
                {algo.label}
              </option>
            ))}
          </select>
        </label>

        {(needsSource || needsTarget) && (
          <div className={needsSource && needsTarget ? 'row-2' : undefined}>
            {needsSource && (
              <VertexCombobox
                label={sourceLabel}
                value={isCycleSourceOptional ? (params.source ?? '') : (params.source ?? (isLargeMode ? '1' : 1))}
                onChange={(nextSource) => handleParamsUpdate({ ...params, source: nextSource })}
                options={isLargeMode ? null : vertexOptions}
                emptyOption={
                  isCycleSourceOptional ? { value: '', label: 'Toàn đồ thị' } : null
                }
                placeholder={
                  isCycleSourceOptional ? sourceOptionalPlaceholder : 'Chọn hoặc tìm đỉnh'
                }
                remoteKey={isLargeMode ? largeGraph?.id : null}
                onFetchSuggestions={isLargeMode ? onSearchLargeVertices : null}
                disabled={uploadingFile}
              />
            )}
            {needsTarget && (
              <VertexCombobox
                label={targetLabel}
                value={params.target ?? ''}
                onChange={(nextTarget) => handleParamsUpdate({ ...params, target: nextTarget })}
                options={isLargeMode ? null : vertexOptions}
                emptyOption={{ value: '', label: targetPlaceholder }}
                placeholder={targetPlaceholder}
                remoteKey={isLargeMode ? largeGraph?.id : null}
                onFetchSuggestions={isLargeMode ? onSearchLargeVertices : null}
                disabled={uploadingFile}
              />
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
