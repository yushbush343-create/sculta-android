import { checkTopologyWorkerInputs } from './sculpt-topology-worker.mjs';

export class SculptTopologyWorker {
 #create; #timeoutMs; #worker=null; #job=null; #next=0; #disposed=false;
 constructor(create=()=>new Worker(new URL('./sculpt-topology-worker.mjs',import.meta.url),{type:'module'}),{timeoutMs=12000}={}){
  this.#create=create;
  this.#timeoutMs=timeoutMs;
 }
 #connect(){
  const port=this.#create();
  port.addEventListener('message',({data})=>{
   const job=this.#job;
   if(port!==this.#worker||!job||data?.id!==job.id)return;
   this.#job=null;clearTimeout(job.timer);
   if(typeof data.error==='string')job.reject(new Error(data.error));
   else if(data.result?.mesh)job.resolve(data.result);
   else job.reject(new Error('Topology worker returned no mesh.'));
  });
  const broken=()=>{
   if(port===this.#worker)this.#stop(new Error('Topology worker could not finish.'));
  };
  port.addEventListener('error',broken);port.addEventListener('messageerror',broken);
  return port;
 }
 prewarm(){
  if(this.#disposed)return false;
  try{this.#worker??=this.#connect();return true;}
  catch{return false;}
 }
 async run(mesh,options){
  if(this.#disposed)throw new Error('Topology worker is disposed.');
  if(this.#job)throw new Error('A topology job is already running.');
  checkTopologyWorkerInputs(mesh,options);
  const copy={positions:mesh.positions.slice(),indices:mesh.indices.slice()};
  if(mesh.mask)copy.mask=mesh.mask.slice();
  if(mesh.colors)copy.colors=mesh.colors.slice();
  if(mesh.uv)copy.uv=mesh.uv.slice();
  if(mesh.uv1)copy.uv1=mesh.uv1.slice();
  if(mesh.uv2)copy.uv2=mesh.uv2.slice();
  if(mesh.uv3)copy.uv3=mesh.uv3.slice();
  if(mesh.faceIds)copy.faceIds=mesh.faceIds.slice();
  if(mesh.materialIds)copy.materialIds=mesh.materialIds.slice();
  const transfer=Object.values(copy).map(a=>a.buffer), id=++this.#next;
  const port=this.#worker??(this.#worker=this.#connect());
  return new Promise((resolve,reject)=>{
   const job={id,resolve,reject,timer:setTimeout(()=>{
    if(this.#job===job)this.#stop(new Error('Topology worker timed out. Try refining again.'));
   },this.#timeoutMs)};
   this.#job=job;
   try{port.postMessage({id,mesh:copy,options},transfer);}
   catch(error){this.#stop(error);}
  });
 }
 #stop(error){
  const job=this.#job, port=this.#worker;
  this.#job=null;this.#worker=null;
  clearTimeout(job?.timer);port?.terminate();job?.reject(error);
 }
 cancel(){this.#stop(new DOMException('Topology job cancelled.','AbortError'));}
 dispose(){this.#disposed=true;this.cancel();}
}
