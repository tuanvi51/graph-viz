import {it,expect} from 'vitest';
import {placeLabel} from '../src/visual/labelPlacement.js';
import {computePairGroupGeometry} from '../src/visual/geometry.js';
it('moves a weight away from an unrelated vertex',()=>{
 const p=placeLabel({x:100,y:0},'100',{1:{x:0,y:0},2:{x:200,y:0},3:{x:100,y:0}},[]);
 expect(Math.hypot(p.x-100,p.y)).toBeGreaterThan(32);
});
it('slides a colliding weight along its edge instead of floating away',()=>{
 const positions={1:{x:0,y:0},2:{x:200,y:0}};
 const [item]=computePairGroupGeometry([{id:'a',u:1,v:2,weightLabel:'4'}],positions,false);
 const occupied=[{x:100,y:0,width:30,height:60}];
 const p=placeLabel({x:item.labelX,y:item.labelY},'4',positions,occupied,item.labelCandidates);
 expect(Math.abs(p.y)).toBeLessThanOrEqual(12);
 expect(Math.abs(p.x-100)).toBeGreaterThan(25);
});
it('leaves space for a long negative weight beside a vertical edge',()=>{
 const [item]=computePairGroupGeometry([{id:'a',u:1,v:2,weightLabel:'-123.45'}],{1:{x:0,y:0},2:{x:0,y:200}},true);
 expect(item.labelX).toBeLessThan(-30);
 expect(Math.abs(item.labelX)).toBeLessThan(40);
 expect(Math.abs(item.labelY-100)).toBeLessThan(2);
});
