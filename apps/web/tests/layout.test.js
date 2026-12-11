import {it,expect} from 'vitest';
import {computePairGroupGeometry,groupEdgesForGeometry} from '../src/visual/geometry.js';
it('separates opposite directed edges',()=>{
 const edges=[{id:'a',u:1,v:2},{id:'b',u:2,v:1}];
 const groups=groupEdgesForGeometry(edges);
 const geometry=computePairGroupGeometry([...groups.pairGroups.values()][0],{1:{x:0,y:0},2:{x:200,y:0}},true);
 expect(geometry[0].labelY).not.toBe(geometry[1].labelY);
});
it('bends a manually moved edge away from a third vertex',()=>{
 const geometry=computePairGroupGeometry([{id:'a',u:1,v:2}],{1:{x:0,y:0},2:{x:200,y:0},3:{x:100,y:0}},true);
 expect(geometry[0].path).toContain('Q ');
});
it.each([{x:200,y:0},{x:0,y:200}])('places a single-digit weight close to an axis-aligned edge ($x, $y)', (end)=>{
 const [item]=computePairGroupGeometry([{id:'a',u:1,v:2,weightLabel:'4'}],{1:{x:0,y:0},2:end},true);
 const distance=end.y===0?Math.abs(item.labelY):Math.abs(item.labelX);
 expect(distance).toBeGreaterThanOrEqual(9);
 expect(distance).toBeLessThanOrEqual(12);
});
