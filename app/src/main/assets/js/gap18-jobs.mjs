import {prepareMeshRenderData} from './mesh-render-data.mjs';
import {simplifyPreview} from './gap18-lod.mjs';
import {computeGeometryNormals} from './gap18-gpu.mjs';
import {computeSculptDabGPU,validateSculptDabInput} from './gap18-sculpt-gpu.mjs';
const MAX_BYTES=64*1024*1024;
function checkedInput(operation,input){
  if(operation==='sculpt-dab-gpu')return validateSculptDabInput(input);
  const p=input?.positions,i=input?.indices;
  if(!(p instanceof Float32Array)||!p.length||p.length%3||p.byteLength>MAX_BYTES||!p.every(Number.isFinite))throw TypeError('Invalid position buffer.');
  if(operation==='normals'||operation==='normals-gpu'||operation==='lod'){
    if(!(i instanceof Uint16Array||i instanceof Uint32Array)||!i.length||i.length%3||p.byteLength+i.byteLength>MAX_BYTES||i.some(x=>x>=p.length/3))throw RangeError('Invalid geometry index buffer.');
  }else if(operation!=='bounds')throw Error('Unknown mesh job.');
  if(operation==='lod'){
    if(input.uv!==undefined&&(!(input.uv instanceof Float32Array)||input.uv.length!==p.length/3*2||!input.uv.every(Number.isFinite)))throw RangeError('Invalid LOD UV buffer.');
    return {positions:p,indices:i,uv:input.uv,ratio:input.ratio,maxError:input.maxError};
  }
  return {positions:p,...(['normals','normals-gpu'].includes(operation)?{indices:i}:{})};
}
export function runMeshJob(operation,input){
  const data=checkedInput(operation,input);
  if(operation==='normals')return prepareMeshRenderData(data);
  if(operation==='normals-gpu')return computeGeometryNormals(data);
  if(operation==='sculpt-dab-gpu')return computeSculptDabGPU(data);
  if(operation==='lod')return simplifyPreview(data);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<data.positions.length;i+=3)for(let j=0;j<3;j++){const v=data.positions[i+j];min[j]=Math.min(min[j],v);max[j]=Math.max(max[j],v);}
  return {min,max};
}
const abortError=()=>new DOMException('Mesh job aborted.','AbortError');
export class MeshJobPool {
  constructor({size=2,maxPending=8,maxBytes=64*1024*1024,workerFactory=typeof Worker==='function'?()=>new Worker(new URL('./gap18-mesh-worker.mjs',import.meta.url),{type:'module'}):null}={}){
    if(!Number.isSafeInteger(size)||size<1||size>4||!Number.isSafeInteger(maxPending)||maxPending<size||maxPending>64||!Number.isSafeInteger(maxBytes)||maxBytes<12||maxBytes>256*1024*1024)throw RangeError('Invalid job limits.');
    this.slots=Array.from({length:size},()=>({worker:null,task:null}));this.factory=workerFactory;this.maxPending=maxPending;this.maxBytes=maxBytes;
    this.queue=[];this.bytes=0;this.closed=false;this.sequence=0;
  }
  stats(){return {active:this.slots.filter(s=>s.task).length,queued:this.queue.length,bytes:this.bytes,workers:this.slots.filter(s=>s.worker).length};}
  submit(operation,input,{signal}={}){
    if(this.closed)return Promise.reject(Error('Job pool closed.'));
    if(signal?.aborted)return Promise.reject(abortError());
    let valid;try{valid=checkedInput(operation,input);}catch(e){return Promise.reject(e);}
    const bytes=Object.values(valid).reduce((n,v)=>n+(ArrayBuffer.isView(v)?v.byteLength:0),0);
    if(this.queue.length+this.slots.filter(s=>s.task).length>=this.maxPending||this.bytes+bytes>this.maxBytes)return Promise.reject(RangeError('Job queue budget exceeded.'));
    // Private copies prevent worker transfers from detaching live geometry and
    // allow one deterministic CPU retry after a worker transport failure.
    const data=Object.fromEntries(Object.entries(valid).map(([k,v])=>[k,ArrayBuffer.isView(v)?v.slice():v]));
    return new Promise((resolve,reject)=>{
      const task={id:++this.sequence,operation,data,bytes,signal,resolve,reject,done:false};
      task.abort=()=>{const slot=this.slots.find(s=>s.task===task);
        if(slot){slot.worker?.terminate();slot.worker=null;slot.task=null;}
        else this.queue=this.queue.filter(t=>t!==task);
        this.finish(task,abortError());this.pump();};
      signal?.addEventListener('abort',task.abort,{once:true});
      this.queue.push(task);this.bytes+=bytes;this.pump();
    });
  }
  finish(task,error,result){
    if(task.done)return;task.done=true;task.signal?.removeEventListener('abort',task.abort);this.bytes-=task.bytes;
    if(error || task.signal?.aborted)task.reject(error??abortError());else task.resolve(result);
  }
  pump(){
    if(this.closed)return;
    for(const slot of this.slots){
      if(slot.task||!this.queue.length)continue;
      const task=slot.task=this.queue.shift();
      const finish=(error,result)=>{
        if(slot.task!==task)return;slot.task=null;this.finish(task,error,result);this.pump();
      };
      const fallback=()=>setTimeout(async()=>{if(slot.task!==task)return;try{finish(null,await runMeshJob(task.operation,task.data));}catch(e){finish(e);}},0);
      try{
        if(!slot.worker&&this.factory)slot.worker=this.factory();
        if(!slot.worker){fallback();continue;}
        const worker=slot.worker;
        worker.onmessage=e=>{if(slot.task!==task||e.data?.id!==task.id)return;
          if(e.data.error)finish(Error(e.data.error));else finish(null,e.data.result);};
        worker.onerror=()=>{if(slot.task===task){worker.terminate();slot.worker=null;fallback();}};
        worker.onmessageerror=worker.onerror;
        const input=Object.fromEntries(Object.entries(task.data).map(([k,v])=>[k,ArrayBuffer.isView(v)?v.slice():v]));
        worker.postMessage({id:task.id,operation:task.operation,input},Object.values(input).filter(ArrayBuffer.isView).map(a=>a.buffer));
      }catch{slot.worker?.terminate();slot.worker=null;fallback();}
    }
  }
  dispose(){
    if(this.closed)return;this.closed=true;
    for(const task of this.queue)this.finish(task,Error('Job pool closed.'));this.queue=[];
    for(const slot of this.slots){slot.worker?.terminate();slot.worker=null;if(slot.task)this.finish(slot.task,Error('Job pool closed.'));slot.task=null;}
  }
}
