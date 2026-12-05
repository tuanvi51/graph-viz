import {it,expect} from 'vitest';
import {constrainDraggedPosition} from '../src/visual/dragConstraints.js';
it('only accepts non-overlapping finite positions and preserves other vertices',()=>{
 const p={1:{x:0,y:0},2:{x:100,y:0}};
 expect(constrainDraggedPosition(1,{x:100,y:0},p)).toBe(null);
 expect(constrainDraggedPosition(1,{x:44,y:0},p)).toEqual({x:44,y:0});
 expect(constrainDraggedPosition(1,{x:NaN,y:0},p)).toBe(null);
 expect(p[2]).toEqual({x:100,y:0});
});
