import {it,expect} from 'vitest';
import {LayoutClient} from '../src/visual/layoutClient.js';
it('cancels old requests and ignores late results',async()=>{
 const workers=[];const client=new LayoutClient(()=>{const w={postMessage(m){this.message=m;},terminate(){this.stopped=true;}};workers.push(w);return w;});
 const a=client.requestLayout({});const rejected=expect(a).rejects.toHaveProperty('name','LayoutCancelledError');
 const b=client.requestLayout({});await rejected;
 workers[0].onmessage({data:{id:workers[0].message.id,layout:{old:true}}});
 workers[1].onmessage({data:{id:workers[1].message.id,layout:{current:true}}});
 await expect(b).resolves.toEqual({current:true});client.destroy();
});
