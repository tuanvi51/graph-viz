import React, { useEffect, useRef, useState } from 'react';
import { VI } from '../config/vi.js';
import { GraphSvgController } from '../visual/svgController.js';

const SWATCH_COLORS = {
  default: '#64748b',
  active: '#ea580c',
  visited: '#0284c7',
  selected: '#16a34a',
  cycle: '#7c3aed',
  negative_cycle: '#dc2626',
  rejected: '#94a3b8',
};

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
  className = '',
}) {
  const svgRef = useRef(null);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [selectedInfo, setSelectedInfo] = useState(null);
  const [showLegend, setShowLegend] = useState(false);

  const callbacksRef = useRef({ onPositionsChange });
  callbacksRef.current = { onPositionsChange };

  // Khởi tạo controller 1 lần trên thẻ SVG và dọn dẹp triệt để khi unmount (tương thích React Strict Mode)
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

  // Cập nhật đồ thị mới
  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl || !graph) return;
    if(!layout)return;
    ctrl.setGraph(graph, layout.positions, []);
    setHoverInfo(null);
    setSelectedInfo(null);
    ctrl.routes=structuredClone(layout.edgeRoutes);
    ctrl._updateAllGeometry();
    ctrl.fitToView();
    ctrl.setSemanticState(semanticOverlay);
  }, [controllerRef, graph, layout]); // chỉ re-build DOM & fit khi graph đổi

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl || !positions) return;
    ctrl.setPositions(positions);
  }, [controllerRef, positions]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl) return;
    ctrl.dragDisabled=layoutPending;
  }, [controllerRef, layoutPending]);

  useEffect(() => {
    const ctrl = controllerRef?.current;
    if (!ctrl) return;
    ctrl.setSemanticState(semanticOverlay);
  }, [controllerRef, semanticOverlay]);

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
  useEffect(()=>{controllerRef?.current?.fitToView();},[isPresentation]);
  const activeTip = hoverInfo || selectedInfo;

  return (
    <div className={`panel-card canvas-wrapper ${className}`}>
      <div className="canvas-toolbar">
        <button type="button" disabled={layoutPending} onClick={onRelayout}>{layoutPending ? "Đang sắp xếp…" : "Sắp xếp lại"}</button>
        <button type="button" onClick={() => controllerRef?.current?.zoomBy(1.2)} title="Phóng to">
          +
        </button>
        <button type="button" onClick={() => controllerRef?.current?.zoomBy(1 / 1.2)} title="Thu nhỏ">
          −
        </button>
        <button type="button" onClick={() => controllerRef?.current?.fitToView()} title="Vừa khung nhìn">
          Vừa khung
        </button>
        <button
          type="button"
          className={showLegend ? 'active-pill' : ''}
          onClick={() => setShowLegend((s) => !s)}
        >
          Chú giải
        </button>
        <button
          type="button"
          className={isPresentation ? 'active-pill' : ''}
          onClick={onTogglePresentation}
        >
          {isPresentation ? 'Thoát trình chiếu' : 'Trình chiếu'}
        </button>
      </div>

      {showLegend && (
        <div className="legend-popover" role="dialog" aria-label="Chú giải màu sắc đồ thị">
          <strong>Chú giải trạng thái</strong>
          {VI.semanticLegend.map((item) => (
            <div className="legend-item" key={item.key}>
              <span
                className="legend-swatch"
                style={{ background: SWATCH_COLORS[item.key] || '#64748b' }}
              />
              <span>{item.label}</span>
            </div>
          ))}
          <div className="muted-note" style={{ marginTop: 8 }}>
            Kéo đỉnh để chỉnh vị trí. Kéo nền để di chuyển khung nhìn.
          </div>
        </div>
      )}

      <svg ref={svgRef} className="graph-svg" aria-label="Khung vẽ đồ thị tương tác" />

      <div className="canvas-hud">
        {activeTip?.type === 'node' ? (
          <span>
            Đỉnh <strong>{graph?.displayLabels?.[activeTip.id] ?? activeTip.id}</strong>{' '}

          </span>
        ) : activeTip?.type === 'edge' && activeTip.edge ? (
          <span>
            Cạnh {graph?.displayLabels?.[activeTip.edge.u] ?? activeTip.edge.u}{' '}
            {graph?.directed ? '→' : '—'} {graph?.displayLabels?.[activeTip.edge.v] ?? activeTip.edge.v}
            {graph?.weighted ? ` • trọng số: ${activeTip.edge.weightLabel}` : ''}
            {activeTip.edge.sourceLine ? ` (dòng ${activeTip.edge.sourceLine})` : ''}
          </span>
        ) : (
          <span>
            {graph
              ? `${graph.n} đỉnh • ${graph.edges.length} cạnh (${graph.directed ? 'Có hướng' : 'Vô hướng'}, ${graph.weighted ? 'Có trọng số' : 'Không trọng số'})`
              : 'Chưa có đồ thị'}
          </span>
        )}
      </div>
    </div>
  );
}
