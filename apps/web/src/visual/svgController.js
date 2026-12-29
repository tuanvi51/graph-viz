import {constrainDraggedPosition} from './dragConstraints.js';
import {computeFitTransform} from './geometry.js';
import {getLabelMetrics,placeLabel} from './labelPlacement.js';

import { LIMITS } from '../config/limits.js';
import {
  computePairGroupGeometry,
  computeSelfLoopGeometry,
  groupEdgesForGeometry,
} from './geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SEMANTIC_STATES = [
  'default',
  'active',
  'visited',
  'selected',
  'cycle',
  'negative_cycle',
  'rejected',
];

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Controller SVG viết bằng JavaScript thuần, gắn vào thẻ <svg> thông qua useRef.
 * Đảm bảo kéo thả đỉnh, pan/zoom và Live Force cập nhật trực tiếp DOM (không qua React re-render).
 * Có hàm destroy() dọn dẹp triệt để simulation, rAF và listeners để tương thích React Strict Mode.
 */
export class GraphSvgController {
  constructor(svgElement, callbacks = {}) {
    this.svg = svgElement;
    this.callbacks = callbacks;
    this.destroyed = false;

    this.graph = null;
    this.positions = {};
    this.pinned = new Set();
    this.selected = null; // { type: 'node' | 'edge', id: number | string }
    this.semantic = {
      persistentVertices: {},
      persistentEdges: {},
      activeVertices: [],
      activeEdges: [],
      dimOthers: false,
    };


    this.frozen = false;
    this.transform = { x: 0, y: 0, k: 1 };

    // Cache DOM elements để cập nhật cục bộ khi kéo đỉnh
    this.edgeEls = new Map(); // edgeId -> { group, hitPath, visiblePath, labelGroup, labelBg, labelText }
    this.nodeEls = new Map(); // vertexId -> { group, circle, label, pinIcon, badge }
    this.edgeGroupMap = new Map(); // pairKey -> Edge[]
    this.selfLoopMap = new Map(); // vertex -> Edge[]
    this.vertexPairsMap = new Map(); // vertex -> Set<pairKey>


    this.rafId = null;
    this.pendingDragPos = null;

    this.interaction = null; // drag-node hoặc pan
    this.boundListeners = [];

    this._initSvgStructure();
    this._bindEvents();
  }

  _initSvgStructure() {
    this.svg.innerHTML = '';
    const defs = svgEl('defs');
    for (const st of SEMANTIC_STATES) {
      const marker = svgEl('marker', {
        id: `arrow-${st}`,
        viewBox: '0 0 10 10',
        refX: '8.5',
        refY: '5',
        markerWidth: '11',
        markerHeight: '11',
        orient: 'auto-start-reverse',
        markerUnits: 'userSpaceOnUse',
      });
      marker.appendChild(svgEl('path', {
        d: 'M 0 1.2 L 9 5 L 0 8.8 z',
        class: `arrow-head state-${st}`,
      }));
      defs.appendChild(marker);
    }

    this.viewport = svgEl('g', { class: 'graph-viewport' });
    this.edgesLayer = svgEl('g', { class: 'edges-layer' });
    this.labelsLayer = svgEl('g', { class: 'labels-layer' });
    this.nodesLayer = svgEl('g', { class: 'nodes-layer' });

    this.viewport.appendChild(this.edgesLayer);
    this.viewport.appendChild(this.labelsLayer);
    this.viewport.appendChild(this.nodesLayer);

    this.svg.appendChild(defs);
    this.svg.appendChild(this.viewport);
    this._applyTransform();
  }

  _addListener(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.boundListeners.push({ target, type, handler, options });
  }

  _screenToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.transform.x) / this.transform.k,
      y: (sy - this.transform.y) / this.transform.k,
      sx,
      sy,
    };
  }

  _applyTransform() {
    if (!this.viewport) return;
    this.viewport.setAttribute(
      'transform',
      `translate(${this.transform.x.toFixed(2)}, ${this.transform.y.toFixed(2)}) scale(${this.transform.k.toFixed(4)})`
    );
  }

  _bindEvents() {
    const onPointerDown = (ev) => {
      if (this.destroyed || !this.graph) return;
      if (ev.button !== 0) return;

      const nodeTarget = ev.target.closest?.('[data-node-id]');
      if (nodeTarget) {
        if(this.dragDisabled)return;
        const v = Number(nodeTarget.getAttribute('data-node-id'));
        const world = this._screenToWorld(ev.clientX, ev.clientY);
        const curPos = this.positions[v] || { x: 0, y: 0 };

        this.selected = { type: 'node', id: v };
        this._refreshSemanticClasses();
        this.callbacks.onSelect?.({ type: 'node', id: v, pinned: this.pinned.has(v) });

        this.interaction = {
          mode: 'drag-node',
          vertex: v,
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          offsetX: curPos.x - world.x,
          offsetY: curPos.y - world.y,
          moved: false,
        };

        ev.preventDefault();
        return;
      }

      const edgeTarget = ev.target.closest?.('[data-edge-id]');
      if (edgeTarget) {
        const edgeId = edgeTarget.getAttribute('data-edge-id');
        this.selected = { type: 'edge', id: edgeId };
        this._refreshSemanticClasses();
        const edgeObj = this.graph.edges.find((e) => e.id === edgeId);
        this.callbacks.onSelect?.({ type: 'edge', id: edgeId, edge: edgeObj });
        return;
      }

      // Kéo nền để pan
      this.selected = null;
      this._refreshSemanticClasses();
      this.callbacks.onSelect?.(null);
      this.interaction = {
        mode: 'pan',
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        startTx: this.transform.x,
        startTy: this.transform.y,
      };
      this.svg.classList.add('is-panning');
    };

    const onPointerMove = (ev) => {
      if (this.destroyed || !this.graph) return;

      if (!this.interaction) {
        this._handleHover(ev);
        return;
      }

      if (this.interaction.mode === 'pan') {
        const dx = ev.clientX - this.interaction.startClientX;
        const dy = ev.clientY - this.interaction.startClientY;
        this.transform.x = this.interaction.startTx + dx;
        this.transform.y = this.interaction.startTy + dy;
        this._applyTransform();
        return;
      }

      if (this.interaction.mode === 'drag-node') {
        const world = this._screenToWorld(ev.clientX, ev.clientY);
        const nx = world.x + this.interaction.offsetX;
        const ny = world.y + this.interaction.offsetY;
        if (Math.hypot(ev.clientX - this.interaction.startClientX, ev.clientY - this.interaction.startClientY) > 2) {
          this.interaction.moved = true;
        }
        this.pendingDragPos = { vertex: this.interaction.vertex, x: nx, y: ny };
        if (this.rafId === null) {
          this.rafId = window.requestAnimationFrame(() => {
            this.rafId = null;
            if (this.destroyed || !this.pendingDragPos) return;
            const { vertex, x, y } = this.pendingDragPos;
            this.pendingDragPos = null;
            const valid=constrainDraggedPosition(vertex,{x,y},this.positions);
            if(valid){
              this.positions[vertex]={x,y};
              for(const e of this.graph.edges)if(e.u===vertex||e.v===vertex)delete this.routes?.[e.id];
              this._updateVertexAndIncidentEdges(vertex);
            }

          });
        }
      }
    };

    const onPointerUp = () => {
      if (this.destroyed) return;
      if (this.interaction?.mode === 'pan') {
        this.svg.classList.remove('is-panning');
      }
      if (this.interaction?.mode === 'drag-node') {
        const v = this.interaction.vertex;
        if(this.pendingDragPos){
          const {vertex,x,y}=this.pendingDragPos;
          if(constrainDraggedPosition(vertex,{x,y},this.positions)){
            this.positions[vertex]={x,y};
            for(const e of this.graph.edges)if(e.u===vertex||e.v===vertex)delete this.routes?.[e.id];
            this._updateVertexAndIncidentEdges(vertex);
          }
          this.pendingDragPos=null;
        }
        if (this.interaction.moved) {
          this.callbacks.onPositionsChange?.({ ...this.positions });
        }
      }
      this.interaction = null;
    };

    const onWheel = (ev) => {
      if (this.destroyed) return;
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoomAroundClientPoint(factor, ev.clientX, ev.clientY);
    };

    const onPointerLeave = () => {
      this.callbacks.onHover?.(null);
    };

    this._addListener(this.svg, 'pointerdown', onPointerDown);
    this._addListener(window, 'pointermove', onPointerMove);
    this._addListener(window, 'pointerup', onPointerUp);
    this._addListener(window, 'pointercancel', onPointerUp);
    this._addListener(this.svg, 'wheel', onWheel, { passive: false });
    this._addListener(this.svg, 'pointerleave', onPointerLeave);
  }

  _handleHover(ev) {
    const nodeTarget = ev.target.closest?.('[data-node-id]');
    if (nodeTarget) {
      const v = Number(nodeTarget.getAttribute('data-node-id'));
      this.callbacks.onHover?.({
        type: 'node',
        id: v,
        pinned: this.pinned.has(v),
      });
      return;
    }
    const edgeTarget = ev.target.closest?.('[data-edge-id]');
    if (edgeTarget) {
      const id = edgeTarget.getAttribute('data-edge-id');
      const edge = this.graph?.edges.find((e) => e.id === id);
      if (edge) {
        this.callbacks.onHover?.({ type: 'edge', edge });
        return;
      }
    }
    this.callbacks.onHover?.(null);
  }

  _stopLiveForce() {}
  clear() {
    this._stopLiveForce();
    this.graph = null;
    this.routes = {};
    this.positions = {};
    this.pinned = new Set();
    this.selected = null;
    this._rebuildDom();
  }
  setGraph(graph, positions, pinnedIterable = []) {
    this._stopLiveForce();
    this.graph = graph;
    this.routes={};
    this.positions = {};
    for (let v = 1; v <= graph.n; v++) {
      this.positions[v] = positions[v] ? { ...positions[v] } : { x: 0, y: 0 };
    }
    this.pinned = new Set(pinnedIterable);
    this.selected = null;

    this._rebuildDom();
    this._refreshSemanticClasses();
  }

  setPositions(positions) {
    this._stopLiveForce();
    for (const [k, p] of Object.entries(positions)) {
      this.positions[Number(k)] = { x: p.x, y: p.y };
    }
    this._updateAllGeometry();
  }

  setSemanticState(semantic) {
    this.semantic = semantic || {
      persistentVertices: {},
      persistentEdges: {},
      activeVertices: [],
      activeEdges: [],
      dimOthers: false,
    };
    this._refreshSemanticClasses();
  }

  setSelectedNode(vertexId) {
    const id = Number(vertexId);
    if (
      vertexId === null ||
      vertexId === undefined ||
      vertexId === '' ||
      !Number.isInteger(id) ||
      !this.graph ||
      id < 1 ||
      id > this.graph.n
    ) {
      if (this.selected?.type === 'node') {
        this.selected = null;
      }
    } else {
      this.selected = { type: 'node', id };
    }
    this._refreshSemanticClasses();
  }

  zoomAroundClientPoint(factor, clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const sx = clientX ?? rect.left + rect.width / 2;
    const sy = clientY ?? rect.top + rect.height / 2;
    const localX = sx - rect.left;
    const localY = sy - rect.top;

    const nextK = Math.min(LIMITS.MAX_ZOOM, Math.max(this.minFitZoom ?? LIMITS.MIN_ZOOM, this.transform.k * factor));
    const ratio = nextK / this.transform.k;
    this.transform.x = localX - (localX - this.transform.x) * ratio;
    this.transform.y = localY - (localY - this.transform.y) * ratio;
    this.transform.k = nextK;
    this._applyTransform();
  }

  zoomBy(factor) {
    const rect = this.svg.getBoundingClientRect();
    this.zoomAroundClientPoint(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  fitToView(padding = 54) {
    if (!this.graph || this.graph.n === 0) return;
    const rect = this.svg.getBoundingClientRect();
    const viewW = rect.width || 800;
    const viewH = rect.height || 520;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const r=LIMITS.NODE_RADIUS+26;
    const include=(x,y,pad=0)=>{minX=Math.min(minX,x-pad);maxX=Math.max(maxX,x+pad);minY=Math.min(minY,y-pad);maxY=Math.max(maxY,y+pad);};
    for(const p of Object.values(this.positions))include(p.x,p.y,r);
    for(const dom of this.edgeEls.values()){
      for(const el of [dom.visiblePath,dom.labelGroup])if(el){
        try {const b=el.getBBox();const t=el.transform?.baseVal?.consolidate()?.matrix;include(b.x+(t?.e||0),b.y+(t?.f||0),6);include(b.x+b.width+(t?.e||0),b.y+b.height+(t?.f||0),6);}catch{}
      }
    }

    this.transform=computeFitTransform({minX,minY,maxX,maxY},{width:viewW,height:viewH},padding);
    this.minFitZoom=Math.min(LIMITS.MIN_ZOOM,this.transform.k);
    this._applyTransform();
  }

  _rebuildDom() {
    this.edgesLayer.innerHTML = '';
    this.labelsLayer.innerHTML = '';
    this.nodesLayer.innerHTML = '';
    this.edgeEls.clear();
    this.nodeEls.clear();

    if (!this.graph) return;

    const { pairGroups, selfLoops } = groupEdgesForGeometry(this.graph.edges);
    this.edgeGroupMap = pairGroups;
    this.selfLoopMap = selfLoops;
    this.vertexPairsMap = new Map();
    for (let v = 1; v <= this.graph.n; v++) {
      this.vertexPairsMap.set(v, new Set());
    }
    for (const [key, list] of pairGroups.entries()) {
      this.vertexPairsMap.get(list[0].u).add(key);
      this.vertexPairsMap.get(list[0].v).add(key);
    }

    // Dựng phần tử SVG cho từng cạnh + nhãn
    for (const edge of this.graph.edges) {
      const gEdge = svgEl('g', {
        class: 'graph-edge state-default',
        'data-edge-id': edge.id,
      });
      const hitPath = svgEl('path', {
        class: 'edge-hit',
        'data-edge-id': edge.id,
      });
      const visiblePath = svgEl('path', {
        class: 'edge-line',
        'data-edge-id': edge.id,
      });
      if (this.graph.directed) {
        visiblePath.setAttribute('marker-end', 'url(#arrow-default)');
      }
      gEdge.appendChild(hitPath);
      gEdge.appendChild(visiblePath);
      this.edgesLayer.appendChild(gEdge);

      let labelGroup = null;
      let labelBg = null;
      let labelText = null;
      if (this.graph.weighted) {
        labelGroup = svgEl('g', {
          class: 'edge-label-group',
          'data-edge-id': edge.id,
        });
        const textVal = String(edge.weightLabel);
        const {width:bgW,height:bgH} = getLabelMetrics(textVal);
        labelBg = svgEl('rect', {
          class: 'edge-label-bg',
          x: -bgW / 2,
          y: -bgH / 2,
          width: bgW,
          height: bgH,
          rx: 5,
        });
        labelText = svgEl('text', {
          class: 'edge-label-text',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
        });
        labelText.textContent = textVal;
        labelGroup.appendChild(labelBg);
        labelGroup.appendChild(labelText);
        this.labelsLayer.appendChild(labelGroup);
      }

      this.edgeEls.set(edge.id, {
        group: gEdge,
        hitPath,
        visiblePath,
        labelGroup,
        labelBg,
        labelText,
      });
    }

    // Dựng phần tử SVG cho từng đỉnh
    for (let v = 1; v <= this.graph.n; v++) {
      const gNode = svgEl('g', {
        class: `graph-node state-default`,
        'data-node-id': v,
      });
      const circle = svgEl('circle', {
        class: 'node-circle',
        r: LIMITS.NODE_RADIUS,
        cx: 0,
        cy: 0,
      });
      const fullLabel = String(this.graph.displayLabels?.[v] ?? v);
      const shortLabel = fullLabel.length > 7 ? `${fullLabel.slice(0, 6)}…` : fullLabel;
      const labelAttrs = {
        class: 'node-label',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      };
      if (fullLabel.length >= 6) {
        labelAttrs.style = 'font-size: 9.5px';
      } else if (fullLabel.length >= 4) {
        labelAttrs.style = 'font-size: 10.5px';
      }
      const label = svgEl('text', labelAttrs);
      label.textContent = shortLabel;

      const titleEl = svgEl('title');
      titleEl.textContent = fullLabel;

      // Ký hiệu cảnh báo (!) cho trạng thái chu trình âm / xung đột (không dùng màu làm dấu hiệu duy nhất)
      const warnBadge = svgEl('text', {
        class: 'node-warn-badge',
        x: -LIMITS.NODE_RADIUS * 0.72,
        y: -LIMITS.NODE_RADIUS * 0.68,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      warnBadge.textContent = '!';

      gNode.appendChild(titleEl);
      gNode.appendChild(circle);
      gNode.appendChild(label);

      gNode.appendChild(warnBadge);
      this.nodesLayer.appendChild(gNode);

      this.nodeEls.set(v, { group: gNode, circle, label, warnBadge });
    }

    this._updateAllGeometry();
  }

  _applyEdgeGeometryItem(item) {
    const cached=this.routes?.[item.edge.id];
    if(cached?.points?.length>=2 && !cached.useLocalGeometry){
      const pts=cached.points.map(p=>({...p}));
      const a=this.positions[item.edge.u],b=this.positions[item.edge.v];
      const first=pts[1],last=pts[pts.length-2];
      const da=Math.hypot(first.x-a.x,first.y-a.y)||1,db=Math.hypot(last.x-b.x,last.y-b.y)||1;
      pts[0]={x:a.x+(first.x-a.x)*24/da,y:a.y+(first.y-a.y)*24/da};
      pts[pts.length-1]={x:b.x+(last.x-b.x)*23/db,y:b.y+(last.y-b.y)*23/db};
      item={...item,path:(cached.spline && (pts.length-1)%3===0 ? `M ${pts[0].x} ${pts[0].y} `+Array.from({length:(pts.length-1)/3},(_,i)=>{const [a,b,c]=pts.slice(i*3+1,i*3+4);return `C ${a.x} ${a.y} ${b.x} ${b.y} ${c.x} ${c.y}`;}).join(' ') : pts.map((p,i)=>`${i?'L':'M'} ${p.x} ${p.y}`).join(' ')),labelX:cached.label?.x??item.labelX,labelY:cached.label?.y??item.labelY};
    }
    if(this.graph.weighted){
      const point=placeLabel({x:item.labelX,y:item.labelY},item.edge.weightLabel,this.positions,this.occupiedLabels||(this.occupiedLabels=[]),item.labelCandidates);
      item={...item,labelX:point.x,labelY:point.y};
    }
    const dom = this.edgeEls.get(item.edge.id);
    if (!dom) return;
    dom.hitPath.setAttribute('d', item.path);
    dom.visiblePath.setAttribute('d', item.path);
    if (dom.labelGroup) {
      dom.labelGroup.setAttribute('transform', `translate(${item.labelX.toFixed(2)}, ${item.labelY.toFixed(2)})`);
    }
  }

  _updateAllGeometry() {
    if (!this.graph) return;
    this.occupiedLabels=[];
    for (let v = 1; v <= this.graph.n; v++) {
      const dom = this.nodeEls.get(v);
      const pos = this.positions[v];
      if (dom && pos) {
        dom.group.setAttribute('transform', `translate(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`);
      }
    }
    for (const list of this.edgeGroupMap.values()) {
      const positions=list.every(e=>this.routes?.[e.id] && !this.routes[e.id].useLocalGeometry) ? Object.fromEntries([...new Set(list.flatMap(e=>[e.u,e.v]))].map(id=>[id,this.positions[id]])) : this.positions;
      const items = computePairGroupGeometry(list, positions, this.graph.directed);
      for (const it of items) this._applyEdgeGeometryItem(it);
    }
    for (const [v, list] of this.selfLoopMap.entries()) {
      const items = computeSelfLoopGeometry(list, this.positions[v], this.graph.directed);
      for (const it of items) this._applyEdgeGeometryItem(it);
    }
  }

  _updateVertexAndIncidentEdges(vertex) {
    const p=this.positions[vertex];
    for(const [id,route] of Object.entries(this.routes||{})){
      const points=route.points||[];
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
        const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
        if(Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)<28){delete this.routes[id];break;}
      }
    }
    this._updateAllGeometry();
  }

  _refreshSemanticClasses() {
    if (!this.graph) return;
    const {
      persistentVertices = {},
      persistentEdges = {},
      activeVertices = [],
      activeEdges = [],
      dimOthers = false,
    } = this.semantic;

    const activeVSet = new Set(activeVertices);
    const activeESet = new Set(activeEdges);

    for (const [v, dom] of this.nodeEls.entries()) {
      const state = activeVSet.has(v)
        ? (persistentVertices[v] === 'negative_cycle' ? 'negative_cycle' : 'active')
        : (persistentVertices[v] || 'default');
      const isSelected = this.selected?.type === 'node' && this.selected.id === v;
      const isDimmed = dimOthers && state === 'default';

      dom.group.setAttribute(
        'class',
        `graph-node state-${state}${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`
      );
    }

    for (const [edgeId, dom] of this.edgeEls.entries()) {
      const state = activeESet.has(edgeId)
        ? (persistentEdges[edgeId] === 'negative_cycle' ? 'negative_cycle' : 'active')
        : (persistentEdges[edgeId] || 'default');
      const isSelected = this.selected?.type === 'edge' && this.selected.id === edgeId;
      const isDimmed = dimOthers && state === 'default';

      dom.group.setAttribute(
        'class',
        `graph-edge state-${state}${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`
      );
      if (this.graph.directed) {
        dom.visiblePath.setAttribute('marker-end', `url(#arrow-${state})`);
      }
      if (dom.labelGroup) {
        dom.labelGroup.setAttribute(
          'class',
          `edge-label-group state-${state}${isDimmed ? ' is-dimmed' : ''}`
        );
      }
    }
  }

  /**
   * Dọn dẹp toàn bộ tài nguyên (simulation, rAF, event listeners) khi unmount.
   */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this._stopLiveForce();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const { target, type, handler, options } of this.boundListeners) {
      target.removeEventListener(type, handler, options);
    }
    this.boundListeners = [];
    this.edgeEls.clear();
    this.nodeEls.clear();
    if (this.svg) {
      this.svg.innerHTML = '';
    }
  }
}
