import React, { useEffect, useRef, useState } from 'react';
import { VI } from '../config/vi.js';
import { GraphSvgController } from '../visual/svgController.js';

const SWATCH_COLORS = {
  default: '#475569',
  active: '#ea580c',
  visited: '#0284c7',
  selected: '#16a34a',
  cycle: '#7c3aed',
  negative_cycle: '#dc2626',
  rejected: '#94a3b8',
};

const SWATCH_FILLS = {
  default: '#ffffff',
  active: '#ffedd5',
  visited: '#e0f2fe',
  selected: '#dcfce7',
  cycle: '#ede9fe',
  negative_cycle: '#fee2e2',
  rejected: '#f1f5f9',
};

/**
 * Trích giá trị đỉnh để gán vào ô Nguồn / Đích khi người dùng click đỉnh trên Canvas:
 * - Nếu đang xem lát cắt previewSubgraph của đồ thị lớn: trả về nhãn đỉnh gốc (displayLabels[nodeId])
 *   để khớp đúng đỉnh của đồ thị lớn gốc trên Server.
 * - Nếu đang ở đồ thị trực quan thông thường: trả về ID nội bộ 1..n.
 */
export function resolvePickedCanvasVertex(nodeId, graph, isPreviewSubgraph = false) {
  if (isPreviewSubgraph && graph?.displayLabels?.[nodeId] != null) {
    return String(graph.displayLabels[nodeId]);
  }
  return nodeId;
}

export function resolveSyncedCanvasSourceId(currentSource, graph) {
  if (!graph || currentSource === undefined || currentSource === null) return null;
  const trimmed = String(currentSource).trim();
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return null;
  const id = Number(trimmed);
  if (!Number.isInteger(id) || id < 1 || id > graph.n) return null;
  return id;
}

export function getCanvasSourceButtonLabel({ sourceOptional = false, isCurrentSource = false } = {}) {
  if (sourceOptional) {
    return isCurrentSource ? '✓ Đỉnh bắt đầu' : 'Đặt làm Đỉnh bắt đầu';
  }
  return isCurrentSource ? '✓ Nguồn' : 'Đặt làm Nguồn';
}

export default function GraphCanvas({
  graph,
  positions,
  layout,
  layoutPending,
  onRelayout,
  semanticOverlay,
  isSimulating,
  isPresentation,
  onTogglePresentation,
  onPositionsChange,
  controllerRef,
  isPreviewSubgraph = false,
  largeGraphMeta = null,
  canPickSource = false,
  canPickTarget = false,
  sourceOptional = false,
  currentSource,
  currentTarget,
  onPickSource,
  onPickTarget,
  className = '',
}) {
  const svgRef = useRef(null);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [selectedInfo, setSelectedInfo] = useState(null);
  const [showLegend, setShowLegend] = useState(false);
  const prevSourceRef = useRef(currentSource);

  const callbacksRef = useRef({ onPositionsChange });
  callbacksRef.current = { onPositionsChange };

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return undefined;

    const ctrl = new GraphSvgController(svgEl, {
      onPositionsChange: (pos) => callbacksRef.current.onPositionsChange?.(pos),
      onHover: (info) => setHoverInfo(info),
      onSelect: (sel) => setSelectedInfo(sel),
    });

    if (controllerRef) controllerRef.current = ctrl;

    return () => {
      ctrl.destroy();
      if (controllerRef) controllerRef.current = null;
    };
  }, [controllerRef]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl) return;
    if (!graph || !layout) {
      ctrl.clear?.();
      setHoverInfo(null);
      setSelectedInfo(null);
      return;
    }
    ctrl.setGraph(graph, layout.positions, []);
    setHoverInfo(null);
    setSelectedInfo(null);
    prevSourceRef.current = currentSource;
    ctrl.routes = structuredClone(layout.edgeRoutes);
    ctrl._updateAllGeometry();
    ctrl.fitToView();
    ctrl.setSemanticState(semanticOverlay);
  }, [controllerRef, graph, layout]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl || !positions || !graph) return;
    ctrl.setPositions(positions);
  }, [controllerRef, positions, graph]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl) return;
    ctrl.dragDisabled = layoutPending;
  }, [controllerRef, layoutPending]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl || !graph) return;
    ctrl.setSemanticState(semanticOverlay);
  }, [controllerRef, semanticOverlay, graph]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    let prevW = 0;
    let prevH = 0;
    const observer = new ResizeObserver(() => {
      const rect = svg.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (
        width > 0 &&
        height > 0 &&
        (prevW === 0 || Math.abs(width - prevW) >= 8 || Math.abs(height - prevH) >= 8)
      ) {
        controllerRef?.current?.fitToView();
      }
      prevW = width;
      prevH = height;
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [controllerRef]);

  useEffect(() => {
    controllerRef?.current?.fitToView();
  }, [isPresentation]);

  useEffect(() => {
    if (prevSourceRef.current === currentSource) return;
    prevSourceRef.current = currentSource;
    if (!graph || isPreviewSubgraph || !canPickSource) return;

    const nextNodeId = resolveSyncedCanvasSourceId(currentSource, graph);
    if (nextNodeId === null) {
      setSelectedInfo((prev) => (prev?.type === 'node' ? null : prev));
      controllerRef?.current?.setSelectedNode?.(null);
      return;
    }

    setSelectedInfo({ type: 'node', id: nextNodeId });
    controllerRef?.current?.setSelectedNode?.(nextNodeId);
  }, [currentSource, canPickSource, graph, isPreviewSubgraph, controllerRef]);

  const activeTip = hoverInfo || selectedInfo;
  const selectedNodeId = selectedInfo?.type === 'node' ? selectedInfo.id : null;
  const pickedVertexValue =
    selectedNodeId != null ? resolvePickedCanvasVertex(selectedNodeId, graph, isPreviewSubgraph) : null;

  const isCurrentSource =
    pickedVertexValue != null &&
    currentSource !== undefined &&
    currentSource !== null &&
    String(currentSource) === String(pickedVertexValue);

  const isCurrentTarget =
    pickedVertexValue != null &&
    currentTarget !== undefined &&
    currentTarget !== null &&
    currentTarget !== '' &&
    String(currentTarget) === String(pickedVertexValue);

  return (
    <div className={`panel-card canvas-wrapper ${className}`}>
      <div className="canvas-toolbar">
        <div className="toolbar-dock">
          <button
            type="button"
            disabled={layoutPending || !graph}
            onClick={onRelayout}
            title="Tự động dàn lại bố cục đồ thị"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
            {layoutPending ? 'Đang sắp xếp…' : 'Sắp xếp lại'}
          </button>
          <span className="toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            disabled={!graph}
            onClick={() => controllerRef?.current?.zoomBy(1.2)}
            title="Phóng to"
            aria-label="Phóng to"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button
            type="button"
            disabled={!graph}
            onClick={() => controllerRef?.current?.zoomBy(1 / 1.2)}
            title="Thu nhỏ"
            aria-label="Thu nhỏ"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button
            type="button"
            disabled={!graph}
            onClick={() => controllerRef?.current?.fitToView()}
            title="Căn vừa khung nhìn"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
            </svg>
            Vừa khung
          </button>
        </div>

        <div className="toolbar-dock">
          <button
            type="button"
            className={showLegend ? 'active-pill' : ''}
            aria-pressed={showLegend}
            onClick={() => setShowLegend((v) => !v)}
            title="Xem bảng chú giải màu sắc"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
            Chú giải
          </button>
          <button
            type="button"
            className={isPresentation ? 'active-pill' : ''}
            aria-pressed={isPresentation}
            onClick={onTogglePresentation}
            title="Phóng rộng vùng đồ thị để thuyết trình"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            {isPresentation ? 'Thoát trình chiếu' : 'Trình chiếu'}
          </button>
        </div>
      </div>

      {isPreviewSubgraph && graph && (
        <div className="canvas-preview-banner" role="status">
          Đang hiển thị lát cắt kết quả (<strong>{graph.n}</strong> đỉnh •{' '}
          <strong>{graph.edges.length}</strong> cạnh)
          {largeGraphMeta
            ? ` trích xuất từ đồ thị lớn ${largeGraphMeta.vertexCount.toLocaleString('vi-VN')} đỉnh`
            : ''}
          .
        </div>
      )}

      {showLegend && (
        <aside className="legend-popover" aria-label="Chú giải màu sắc đồ thị">
          <div className="legend-title">
            <span>Chú giải trạng thái</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={() => setShowLegend(false)}
              aria-label="Đóng chú giải"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
          {VI.semanticLegend.map((item) => (
            <div className="legend-item" key={item.key}>
              <span
                className="legend-swatch"
                style={{
                  color: SWATCH_COLORS[item.key] || '#475569',
                  background: SWATCH_FILLS[item.key] || '#ffffff',
                }}
              />
              <span>{item.label}</span>
            </div>
          ))}
          <div className="muted-note" style={{ marginTop: 10 }}>
            Click đỉnh để chọn nhanh Nguồn/Đích. Kéo đỉnh để ghim vị trí, cuộn chuột để thu phóng.
          </div>
        </aside>
      )}

      {!graph && largeGraphMeta && (
        <div className="large-canvas-placeholder" role="status">
          <div className="large-canvas-card">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="6" cy="6" r="3" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="12" cy="18" r="3" />
              <line x1="8.7" y1="7.5" x2="10.7" y2="15.3" />
              <line x1="15.3" y1="7.5" x2="13.3" y2="15.3" />
              <line x1="9" y1="6" x2="15" y2="6" />
            </svg>
            <strong>{largeGraphMeta.title}</strong>
            <span>
              <strong>{largeGraphMeta.vertexCount.toLocaleString('vi-VN')}</strong> đỉnh •{' '}
              <strong>{largeGraphMeta.edgeCount.toLocaleString('vi-VN')}</strong> cạnh
            </span>
            <p className="muted-note" style={{ maxWidth: 420 }}>
              Đồ thị vượt ngưỡng vẽ trực tiếp 200 đỉnh • 1.000 cạnh. Hãy chọn thuật toán ở cột trái và bấm{' '}
              <strong>Chạy thuật toán</strong> để tính toán tốc độ cao và tự động vẽ lát cắt kết quả lên đây.
            </p>
          </div>
        </div>
      )}

      <svg
        ref={svgRef}
        className="graph-svg"
        style={!graph && largeGraphMeta ? { display: 'none' } : undefined}
        aria-label="Khung vẽ đồ thị tương tác"
      />

      <div className="canvas-hud">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="6" cy="6" r="3" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="12" cy="18" r="3" />
          <line x1="8.5" y1="7.5" x2="10.8" y2="15.4" />
          <line x1="15.5" y1="7.5" x2="13.2" y2="15.4" />
        </svg>
        {activeTip?.type === 'node' ? (
          <span className="hud-node-bar">
            <span>
              Đỉnh <strong>{graph?.displayLabels?.[activeTip.id] ?? activeTip.id}</strong>
            </span>
            {selectedNodeId === activeTip.id && !isSimulating && (canPickSource || canPickTarget) && (
              <span
                className="hud-pick-actions"
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {canPickSource && onPickSource && (
                  <button
                    type="button"
                    className={`hud-pick-btn ${isCurrentSource ? 'is-active' : ''}`}
                    aria-pressed={isCurrentSource}
                    title={
                      sourceOptional && isCurrentSource
                        ? 'Bấm lại để bỏ chọn đỉnh bắt đầu (về Toàn đồ thị)'
                        : undefined
                    }
                    onClick={() =>
                      onPickSource(sourceOptional && isCurrentSource ? '' : pickedVertexValue)
                    }
                  >
                    {getCanvasSourceButtonLabel({ sourceOptional, isCurrentSource })}
                  </button>
                )}
                {canPickTarget && onPickTarget && (
                  <button
                    type="button"
                    className={`hud-pick-btn ${isCurrentTarget ? 'is-active' : ''}`}
                    aria-pressed={isCurrentTarget}
                    title={isCurrentTarget ? 'Bấm lại để bỏ chọn đỉnh đích' : undefined}
                    onClick={() => onPickTarget(isCurrentTarget ? '' : pickedVertexValue)}
                  >
                    {isCurrentTarget ? '✓ Đích' : 'Đặt làm Đích'}
                  </button>
                )}
              </span>
            )}
          </span>
        ) : activeTip?.type === 'edge' && activeTip.edge ? (
          <span>
            Cạnh <strong>{graph?.displayLabels?.[activeTip.edge.u] ?? activeTip.edge.u}</strong>{' '}
            {graph?.directed ? '→' : '—'}{' '}
            <strong>{graph?.displayLabels?.[activeTip.edge.v] ?? activeTip.edge.v}</strong>
            {graph?.weighted ? ` • trọng số: ${activeTip.edge.weightLabel}` : ''}
            {activeTip.edge.sourceLine ? ` (dòng ${activeTip.edge.sourceLine})` : ''}
          </span>
        ) : (
          <span>
            {graph ? (
              <>
                <strong>{graph.n}</strong> đỉnh • <strong>{graph.edges.length}</strong> cạnh ({graph.directed ? 'Có hướng' : 'Vô hướng'},{' '}
                {graph.weighted ? 'Có trọng số' : 'Không trọng số'})
              </>
            ) : largeGraphMeta ? (
              <>
                Đồ thị lớn: <strong>{largeGraphMeta.vertexCount.toLocaleString('vi-VN')}</strong> đỉnh •{' '}
                <strong>{largeGraphMeta.edgeCount.toLocaleString('vi-VN')}</strong> cạnh
              </>
            ) : (
              'Chưa có đồ thị'
            )}
          </span>
        )}
      </div>
    </div>
  );
}
