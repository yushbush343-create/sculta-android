// Reuse the graph runtime cache across ordinary preview / bake jobs. Cancelling
// a busy worker terminates it (also interrupts synchronous geometry kernels);
// replacing a worker drops its cache by design, and stale messages are ignored.
export function createPgWorkerClient({
 WorkerClass=globalThis.Worker,workerUrl=new URL('./pg-worker.mjs',import.meta.url)
}={}){
 let worker=null,active=null,serial=0,stats=null,disposed=false;
 const cancelled=()=>new DOMException('Cancelled procedural job','AbortError');
 function destroy(){
  const w=worker;worker=null;stats=null;
  if(w){w.onmessage=null;w.onerror=null;w.onmessageerror=null;w.terminate();}
 }
 function finish(job,error,value,{terminate=false}={}){
  if(active!==job)return;
  active=null;job.signal?.removeEventListener('abort',job.abort);
  if(terminate)destroy();
  if(error)job.reject(error);else job.resolve(value);
 }
 function spawn(){
  if(typeof WorkerClass!=='function')throw Error('Procedural worker unavailable.');
  const w=new WorkerClass(workerUrl,{type:'module'});worker=w;
  w.onmessage=({data})=>{
   if(worker!==w||!active||data?.id!==active.id)return;
   const job=active;
   if(data.stats)stats={...data.stats};
   if(data.error)finish(job,Error(data.error));
   else if(Object.hasOwn(data,'result'))finish(job,null,data.result);
   else if(data.progress!==undefined){
    try{job.onProgress(data.progress);}catch(e){finish(job,e,null,{terminate:true});}
   }
  };
  const failed=e=>{if(worker!==w)return;const error=Error(e?.message||'Procedural worker failed.');if(active)finish(active,error,null,{terminate:true});else destroy();};
  w.onerror=failed;w.onmessageerror=failed;
  return w;
 }
 function evaluate(graph,{signal,onProgress=()=>{},budget,seed,quality,mode}={}){
  return new Promise((resolve,reject)=>{
   if(disposed){reject(Error('Procedural worker is disposed.'));return;}
   if(signal?.aborted){reject(cancelled());return;}
   if(active)finish(active,cancelled(),null,{terminate:true});
   let w;try{w=worker??spawn();}catch(error){destroy();reject(error);return;}
   const job={id:++serial,signal,onProgress,resolve,reject};
   job.abort=()=>finish(job,cancelled(),null,{terminate:true});active=job;
   signal?.addEventListener('abort',job.abort,{once:true});
   if(signal?.aborted){job.abort();return;}
   try{w.postMessage({id:job.id,graph,budget,seed,quality,mode});}catch(error){finish(job,error,null,{terminate:true});}
  });
 }
 return {evaluate,dispose(){disposed=true;if(active)finish(active,cancelled(),null,{terminate:true});else destroy();},
  get stats(){return stats&&{...stats};}};
}
let singleton;
export function evaluateInWorker(graph,options){return (singleton??=createPgWorkerClient()).evaluate(graph,options);}
export function disposePgWorker(){singleton?.dispose();singleton=null;}
export function pgWorkerStats(){return singleton?.stats??null;}
