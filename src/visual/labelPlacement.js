export function getLabelMetrics(text) {
 return {width:Math.max(16,String(text).length*8.5+5),height:18};
}

// Every candidate stays beside its own edge, including curved edges.
export function createEdgeLabelCandidates(pointAt,text,normal) {
 const {width,height}=getLabelMetrics(text),candidates=[];
 for(const t of [0.5,0.4,0.6,0.3,0.7,0.2,0.8]){
  const p=pointAt(t),length=Math.hypot(p.dx,p.dy)||1;
  let nx=-p.dy/length,ny=p.dx/length;
  if(nx*normal.x+ny*normal.y<0){nx=-nx;ny=-ny;}
  const gap=Math.abs(nx)*width/2+Math.abs(ny)*height/2+3;
  for(const side of [1,-1])candidates.push({x:p.x+nx*gap*side,y:p.y+ny*gap*side});
 }
 return candidates;
}

/** Greedy placement in world coordinates; deterministic, no vertex movement. */
export function placeLabel(preferred,text,positions,occupied,edgeCandidates){
 const {width,height}=getLabelMetrics(text);
 const candidates=edgeCandidates||[preferred];
 if(!edgeCandidates)for(const radius of [20,40,60,80])for(const [x,y]of [[0,1],[0,-1],[1,0],[-1,0],[1,1],[-1,-1]])candidates.push({x:preferred.x+x*radius,y:preferred.y+y*radius});
 const score=p=>{
  let penalty=0;
  for(const n of Object.values(positions))if(Math.abs(p.x-n.x)<width/2+26&&Math.abs(p.y-n.y)<height/2+26)penalty+=100000;
  for(const box of occupied)if(Math.abs(p.x-box.x)<(width+box.width)/2+4&&Math.abs(p.y-box.y)<(height+box.height)/2+4)penalty+=10000;
  return penalty+Math.hypot(p.x-preferred.x,p.y-preferred.y);
 };
 let best=candidates[0],cost=score(best);
 for(const p of candidates){const next=score(p);if(next<cost){best=p;cost=next;}}
 occupied.push({...best,width,height});return best;
}
