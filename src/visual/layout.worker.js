import {computeGraphLayout} from './elkLayoutEngine.js';
self.onmessage=async({data})=>{
 try {self.postMessage({id:data.id,layout:await computeGraphLayout(data.graph,data.viewport)});}
 catch(e){self.postMessage({id:data.id,error:e.message});}
};
