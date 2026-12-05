export class LayoutClient {
 constructor(factory=()=>new Worker(new URL('./layout.worker.js',import.meta.url),{type:'module'})){this.factory=factory;this.id=0;}
 cancel(){this.id++; clearTimeout(this.timer);this.worker?.terminate();this.worker=null;if(this.reject){const e=new Error('Đã hủy bố trí');e.name='LayoutCancelledError';this.reject(e);this.reject=null;}}
 requestLayout(graph,viewport={}){
  this.cancel();const id=this.id;
  return new Promise((resolve,reject)=>{
   this.reject=reject;const worker=this.worker=this.factory();
   const finish=(error,result)=>{if(id!==this.id)return;clearTimeout(this.timer);worker.terminate();this.worker=null;this.reject=null;error?reject(error):resolve(result);};
   worker.onmessage=({data})=>{if(data.id===id)finish(data.error?new Error(data.error):null,data.layout);};
   worker.onerror=e=>finish(new Error(e.message||'Lỗi bố trí đồ thị.'));
   this.timer=setTimeout(()=>finish(new Error('Bố trí quá thời gian cho phép. Hãy thử lại.')),10000);
   worker.postMessage({id,graph,viewport});
  });
 }
 destroy(){this.cancel();}
}
