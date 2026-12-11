import { LIMITS } from '../config/limits.js';
import { createEdgeLabelCandidates } from './labelPlacement.js';

export function computeFitTransform(bounds, viewport, padding=54) {
 const width=Math.max(1,viewport.width),height=Math.max(1,viewport.height);
 const k=Math.min(1.35,Math.max(1,width-padding*2)/Math.max(120,bounds.maxX-bounds.minX),Math.max(1,height-padding*2)/Math.max(120,bounds.maxY-bounds.minY));
 return {k,x:width/2-(bounds.minX+bounds.maxX)*k/2,y:height/2-(bounds.minY+bounds.maxY)*k/2};
}

/**
 * Nhóm các cạnh theo cặp đỉnh không phân biệt thứ tự (cho song song/ngược chiều)
 * và nhóm riêng cạnh khuyên theo đỉnh.
 * Giữ thứ tự ổn định theo mảng edges đầu vào để độ cong không bị nhảy khi kéo đỉnh.
 * @param {Array} edges
 */
export function groupEdgesForGeometry(edges) {
  const pairGroups = new Map();
  const selfLoops = new Map();

  for (const edge of edges) {
    if (edge.u === edge.v) {
      if (!selfLoops.has(edge.u)) selfLoops.set(edge.u, []);
      selfLoops.get(edge.u).push(edge);
    } else {
      const a = Math.min(edge.u, edge.v);
      const b = Math.max(edge.u, edge.v);
      const key = `${a}-${b}`;
      if (!pairGroups.has(key)) pairGroups.set(key, []);
      pairGroups.get(key).push(edge);
    }
  }

  return { pairGroups, selfLoops };
}

/**
 * Tính thông số đường vẽ SVG và vị trí nhãn cho một nhóm cạnh giữa cùng cặp đỉnh {a, b}.
 */
export function computePairGroupGeometry(groupEdges, positions, directed, radius = LIMITS.NODE_RADIUS) {
  const results = [];
  const count = groupEdges.length;
  if (count === 0) return results;

  const minU = Math.min(groupEdges[0].u, groupEdges[0].v);
  const maxV = Math.max(groupEdges[0].u, groupEdges[0].v);
  const pMin = positions[minU];
  const pMax = positions[maxV];
  if (!pMin || !pMax) return results;

  const dx = pMax.x - pMin.x;
  const dy = pMax.y - pMin.y;
  const dist = Math.hypot(dx, dy) || 1;
  // Pháp tuyến chuẩn tắc theo hướng minU -> maxV để 2 chiều ngược nhau tách sang 2 phía đối xứng
  const nx = -dy / dist;
  const ny = dx / dist;

  // Nếu có từ 2 cạnh trở lên trong cùng cặp (song song hoặc ngược chiều), uốn đối xứng
  // Chú ý: với cạnh có hướng ngược chiều (minU->maxV và maxV->minU), đặt lệch phía theo chiều!
  let forwardSlots = [];
  let backwardSlots = [];
  if (directed && count > 1) {
    const fwd = groupEdges.filter((e) => e.u === minU);
    const bwd = groupEdges.filter((e) => e.u === maxV);
    if (fwd.length > 0 && bwd.length > 0) {
      // Tách hẳn 2 phía dương / âm cho hai chiều ngược nhau
      forwardSlots = fwd.map((_, idx) => idx + 1);
      backwardSlots = bwd.map((_, idx) => -(idx + 1));
    }
  }

  let fIdx = 0;
  let bIdx = 0;

  for (let i = 0; i < count; i++) {
    const edge = groupEdges[i];
    const pu = positions[edge.u];
    const pv = positions[edge.v];

    let offsetLevel = 0;
    if (count > 1) {
      if (forwardSlots.length > 0 && backwardSlots.length > 0) {
        offsetLevel = edge.u === minU ? forwardSlots[fIdx++] : backwardSlots[bIdx++];
      } else {
        offsetLevel = i - (count - 1) / 2;
      }
    }

    const curveStep = 38;
    let offset = offsetLevel * curveStep;
    const obstacles=Object.entries(positions).filter(([id])=>Number(id)!==edge.u&&Number(id)!==edge.v).map(([,p])=>p);
    const collisions=value=>{
      const cx=(pu.x+pv.x)/2+nx*value*1.45,cy=(pu.y+pv.y)/2+ny*value*1.45;
      let hits=0;
      for(const p of obstacles)for(let j=1;j<24;j++){
        const t=j/24,x=(1-t)**2*pu.x+2*(1-t)*t*cx+t*t*pv.x,y=(1-t)**2*pu.y+2*(1-t)*t*cy+t*t*pv.y;
        if(Math.hypot(x-p.x,y-p.y)<radius+6){hits++;break;}
      }
      return hits;
    };
    let score=collisions(offset);
    if(score)for(const candidate of [offset+40,offset-40,offset+80,offset-80,offset+120,offset-120]){
      const next=collisions(candidate);if(next<score){offset=candidate;score=next;}if(!score)break;
    }

    if (Math.abs(offset) < 0.5) {
      // Cạnh thẳng đơn
      const ux = (pv.x - pu.x) / dist;
      const uy = (pv.y - pu.y) / dist;
      const startGap = radius + 2;
      const endGap = radius + (directed ? 1 : 2);
      const x1 = pu.x + ux * startGap;
      const y1 = pu.y + uy * startGap;
      const x2 = pv.x - ux * endGap;
      const y2 = pv.y - uy * endGap;
      const path = dist <= startGap + endGap
        ? `M ${pu.x.toFixed(2)} ${pu.y.toFixed(2)} L ${pv.x.toFixed(2)} ${pv.y.toFixed(2)}`
        : `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`;

      const labelCandidates=createEdgeLabelCandidates(t=>({
        x:x1+(x2-x1)*t,y:y1+(y2-y1)*t,dx:x2-x1,dy:y2-y1,
      }),edge.weightLabel??'',{x:nx,y:ny});
      results.push({
        edge,
        path,
        labelX: labelCandidates[0].x,
        labelY: labelCandidates[0].y,
        labelCandidates,
      });
      continue;
    }

    // Bézier bậc hai cong sang phía pháp tuyến
    const mx = (pu.x + pv.x) / 2;
    const my = (pu.y + pv.y) / 2;
    const cx = mx + nx * offset * 1.45;
    const cy = my + ny * offset * 1.45;

    // Cắt 2 đầu mút đúng viền tròn theo tiếp tuyến tới điểm điều khiển (cx, cy)
    const d1 = Math.hypot(cx - pu.x, cy - pu.y) || 1;
    const d2 = Math.hypot(pv.x - cx, pv.y - cy) || 1;
    const startGap = radius + 2;
    const endGap = radius + (directed ? 1 : 2);

    const x1 = pu.x + ((cx - pu.x) / d1) * startGap;
    const y1 = pu.y + ((cy - pu.y) / d1) * startGap;
    const x2 = pv.x - ((pv.x - cx) / d2) * endGap;
    const y2 = pv.y - ((pv.y - cy) / d2) * endGap;

    const side=Math.sign(offset);
    const labelCandidates=createEdgeLabelCandidates(t=>({
      x:(1-t)**2*x1+2*(1-t)*t*cx+t*t*x2,
      y:(1-t)**2*y1+2*(1-t)*t*cy+t*t*y2,
      dx:2*(1-t)*(cx-x1)+2*t*(x2-cx),
      dy:2*(1-t)*(cy-y1)+2*t*(y2-cy),
    }),edge.weightLabel??'',{x:nx*side,y:ny*side});

    results.push({
      edge,
      path: `M ${x1.toFixed(2)} ${y1.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      labelX:labelCandidates[0].x,
      labelY:labelCandidates[0].y,
      labelCandidates,
    });
  }

  return results;
}

/**
 * Tính đường cong Bézier bậc 3 cho các cạnh khuyên tại cùng 1 đỉnh.
 */
export function computeSelfLoopGeometry(loopEdges, centerPos, directed, radius = LIMITS.NODE_RADIUS) {
  const results = [];
  if (!centerPos || loopEdges.length === 0) return results;

  for (let i = 0; i < loopEdges.length; i++) {
    const edge = loopEdges[i];
    const baseAngle = -Math.PI / 2 + i * 0.85;
    const spread = 0.42;
    const a1 = baseAngle - spread;
    const a2 = baseAngle + spread;

    const startGap = radius + 1.5;
    const endGap = radius + (directed ? 7.5 : 1.5);

    const x1 = centerPos.x + Math.cos(a1) * startGap;
    const y1 = centerPos.y + Math.sin(a1) * startGap;
    const x2 = centerPos.x + Math.cos(a2) * endGap;
    const y2 = centerPos.y + Math.sin(a2) * endGap;

    const reach = radius + 44 + i * 16;
    const c1x = centerPos.x + Math.cos(a1 - 0.28) * reach;
    const c1y = centerPos.y + Math.sin(a1 - 0.28) * reach;
    const c2x = centerPos.x + Math.cos(a2 + 0.28) * reach;
    const c2y = centerPos.y + Math.sin(a2 + 0.28) * reach;

    // Điểm đỉnh khuyên tại t = 0.5 của Bézier bậc 3: 0.125*P0 + 0.375*C1 + 0.375*C2 + 0.125*P3
    const labelX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
    const labelY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;

    results.push({
      edge,
      path: `M ${x1.toFixed(2)} ${y1.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      labelX,
      labelY,
    });
  }

  return results;
}
