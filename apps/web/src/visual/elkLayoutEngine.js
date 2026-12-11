import ELK from 'elkjs/lib/elk.bundled.js';
import {computePairGroupGeometry, groupEdgesForGeometry} from './geometry.js';
const engine = new ELK();
export async function computeGraphLayout(graph, options = {}) {
  const model = {id:'root', layoutOptions:{
    'elk.algorithm':'layered', 'elk.direction':'DOWN', 'elk.edgeRouting':'POLYLINE',
    'elk.spacing.nodeNode':'36','elk.layered.spacing.nodeNodeBetweenLayers':'80',
    'elk.spacing.componentComponent':'80','elk.randomSeed':'42',
    'elk.aspectRatio':String((options.width || 800)/(options.height || 520)),
  }, children:Array.from({length:graph.n},(_,i)=>({id:String(i+1),width:44,height:44})),
  edges:graph.edges.map(e=>({id:e.id,sources:[String(graph.directed?e.u:Math.min(e.u,e.v))],targets:[String(graph.directed?e.v:Math.max(e.u,e.v))]}))};
  const result=await engine.layout(model);
  const positions={},edgeRoutes={};
  for(const n of result.children) positions[Number(n.id)]={x:n.x+22,y:n.y+22};
  // ELK places vertices; simple edges connect their centres directly.
  // Reuse the same geometry on initial draw and after dragging so curves
  // are reserved for parallel/opposite edges or avoiding another vertex.
  const {pairGroups}=groupEdgesForGeometry(graph.edges);
  for(const group of pairGroups.values()){
    for(const item of computePairGroupGeometry(group,positions,graph.directed)){
      edgeRoutes[item.edge.id]={
        points:[positions[item.edge.u],positions[item.edge.v]],
        spline:false,
        useLocalGeometry:group.length>1 || item.path.includes(' Q '),
        label:graph.weighted?{x:item.labelX,y:item.labelY}:null,
      };
    }
  }
  if(Object.values(positions).some(p=>!Number.isFinite(p.x+p.y))) throw new Error('Bá»‘ cá»¥c khÃ´ng há»£p lá»‡.');
  return {positions,edgeRoutes};
}
