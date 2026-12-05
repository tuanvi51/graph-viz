import {it,expect} from 'vitest';
import {computeFitTransform} from '../src/visual/geometry.js';
it('fits a tall graph below the normal zoom minimum',()=>{
 const t=computeFitTransform({minX:0,minY:0,maxX:100,maxY:3692},{width:800,height:520},54);
 expect(t.k*3692).toBeLessThanOrEqual(412);
});
