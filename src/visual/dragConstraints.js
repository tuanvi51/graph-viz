export function constrainDraggedPosition(vertexId, proposed, positions, minDistance=56) {
 if(!Number.isFinite(proposed.x+proposed.y))return null;
 return Object.entries(positions).every(([id,p])=>Number(id)===vertexId||Math.hypot(p.x-proposed.x,p.y-proposed.y)>=minDistance)?proposed:null;
}
