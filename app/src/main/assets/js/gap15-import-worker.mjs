// Dedicated, one-request worker. Cancellation terminates the worker from the host.
import {validateImport} from './gap15-interchange.mjs';
self.onmessage=event=>{
  const {id,bytes,name}=event.data??{};
  try{
    const report=validateImport(bytes,name,{onProgress:(progress,stage)=>self.postMessage({id,progress,stage})});
    self.postMessage({id,report});
  }catch(error){self.postMessage({id,error:String(error?.message??error).slice(0,512)});}
};
