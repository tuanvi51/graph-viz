import {it,expect} from 'vitest';
import {computeGraphLayout} from '../src/visual/elkLayoutEngine.js';
import {parseGraphInput} from '@prj/graph-core/graphParser';
it('lays out disconnected graphs without mutating edges',async()=>{
 const g=parseGraphInput('6 3\n1 2 3\n2 3 -1\n4 5 2',{weighted:true}).graph;
 const before=JSON.stringify(g);
 const r=await computeGraphLayout(g);
 expect(Object.keys(r.positions)).toHaveLength(6);
 expect(Object.keys(r.edgeRoutes)).toHaveLength(3);
 expect(JSON.stringify(g)).toBe(before);
 for(const p of Object.values(r.positions)) expect(Number.isFinite(p.x+p.y)).toBe(true);
});
it('draws the example DAG with straight single edges',async()=>{
 const graph=parseGraphInput('5 5\n1 2\n1 3\n2 4\n3 4\n4 5',{directed:true}).graph;
 const layout=await computeGraphLayout(graph);
 for(const edge of graph.edges){
   const route=layout.edgeRoutes[edge.id];
   expect(route.points).toEqual([layout.positions[edge.u],layout.positions[edge.v]]);
   expect(route.spline).toBe(false);
   expect(route.useLocalGeometry).toBe(false);
 }
});
it('keeps parallel and opposite edges separated',async()=>{
 const graph=parseGraphInput('2 3\n1 2 4\n1 2 7\n2 1 2',{directed:true,weighted:true}).graph;
 const layout=await computeGraphLayout(graph);
 expect(Object.values(layout.edgeRoutes).every(route=>route.useLocalGeometry)).toBe(true);
});
it.each([false,true])('keeps vertex placement when weights are shown (directed=%s)',async directed=>{
 const unweighted=parseGraphInput('5 5\n1 2\n1 3\n2 4\n3 4\n4 5',{directed}).graph;
 const weighted=parseGraphInput('5 5\n1 2 4\n1 3 2\n2 4 3\n3 4 6\n4 5 1',{directed,weighted:true}).graph;
 expect((await computeGraphLayout(weighted)).positions).toEqual((await computeGraphLayout(unweighted)).positions);
});
