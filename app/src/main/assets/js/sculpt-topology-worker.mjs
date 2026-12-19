import { tessellateSculptRegion } from './sculpt-dyntopo.mjs';

export function checkTopologyWorkerInputs(mesh,options){
 if(!mesh||Object.keys(mesh).some(k=>!['positions','indices','mask'].includes(k))||
   !(mesh.positions instanceof Float32Array)||!(mesh.indices instanceof Uint32Array)||
   mesh.mask!=null&&!(mesh.mask instanceof Float32Array))throw new TypeError('Unsupported topology worker buffers.');
 if(mesh.positions.length>60000||mesh.indices.length>120000||mesh.mask?.length>20000)
  throw new RangeError('Topology worker mesh limit is 20,000 vertices or 40,000 triangles.');
 const limit=options?.maxOperations??8;
 if(!Number.isInteger(limit)||limit<0||limit>8)throw new RangeError('Topology worker operation limit is 8.');
}
export function runTopologyJob({mesh,options}){
 checkTopologyWorkerInputs(mesh,options);
 return tessellateSculptRegion(mesh,options);
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
 globalThis.addEventListener('message',({data})=>{
  const id=data?.id;
  if(!Number.isSafeInteger(id)||id<1)return;
  try{
   const result=runTopologyJob(data),{positions,indices,mask}=result.mesh;
   const transfer=[positions.buffer,indices.buffer];
   if(mask)transfer.push(mask.buffer);
   globalThis.postMessage({id,result},transfer);
  }catch(error){globalThis.postMessage({id,error:error instanceof Error?error.message:'Topology job failed.'});}
 });
}
