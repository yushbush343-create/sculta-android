import {finishSparseField} from './sparse-mesh-field.mjs';

const MAX_BLOCKS=192,MAX_TRIANGLES=2048,DEFAULT_MIN_WINDING=750000;
const blockKey=block=>block.origin.join(':');

function sendShard(port,blocks,triangles){
 const ids=new Set(blocks.map(blockKey));
 let rejectTask;
 const promise=new Promise((resolve,reject)=>{
  rejectTask=reject;
  port.addEventListener('message',({data})=>{
   if(data?.error){reject(Error(data.error));return;}
   const remaining=new Set(ids);
   if(!Array.isArray(data?.blocks)||data.blocks.length!==remaining.size||
     data.blocks.some(block=>!Array.isArray(block?.origin)||!remaining.delete(blockKey(block))||
       !Number.isSafeInteger(block.windingEvaluations)||block.windingEvaluations<0)){
    reject(Error('Sparse sign worker returned the wrong blocks.'));return;
   }
   resolve(data.blocks);
  },{once:true});
  port.addEventListener('error',()=>reject(Error('Sparse sign worker failed.')),{once:true});
  port.addEventListener('messageerror',()=>reject(Error('Sparse sign worker data could not be read.')),{once:true});
  try{port.postMessage({triangles,blocks},blocks.map(b=>b.values.buffer));}
  catch(error){reject(error);}
 });
 const timer=setTimeout(()=>rejectTask(Error('Sparse sign worker timed out.')),4000);
 let closed=false;
 return {promise,close(){
  if(closed)return;
  closed=true;clearTimeout(timer);port.terminate();rejectTask(Error('Sparse sign worker closed.'));
 }};
}

export async function signSparseField(plan,{hardwareConcurrency=globalThis.navigator?.hardwareConcurrency??0,
 minWinding=DEFAULT_MIN_WINDING,onProgress,runShard,createWorker=null}={}){
 const {field,signTriangles,...meta}=plan,{chunks,samples}=field.stats,triangles=signTriangles.length/9;
 const serial=(parallelFallback=false)=>({...finishSparseField(plan,{onProgress}),signingWorkers:1,parallelFallback});
 if(meta.signMode==='scanline'||(!createWorker&&!runShard)||hardwareConcurrency<4||chunks<2||chunks>MAX_BLOCKS||triangles>MAX_TRIANGLES||samples*triangles<minWinding)
  return serial();
 const shards=[[],[]],weights=[0,0],tasks=[];
 for(const block of field.chunks()){
  const i=weights[0]<=weights[1]?0:1;
  weights[i]+=block.count;shards[i].push(block);
 }
 const close=()=>{for(const task of tasks){task.promise.catch(()=>{});task.close();}};
 let completed=0;
 const progress=()=>onProgress?.({stage:'sign',completed,total:chunks});
 progress();
 try{
  for(const blocks of shards)tasks.push(runShard?runShard(blocks,signTriangles):sendShard(createWorker(),blocks,signTriangles));
  const results=await Promise.all(tasks.map((task,i)=>task.promise.then(blocks=>{
   const expected=new Set(shards[i].map(blockKey));
   if(!Array.isArray(blocks)||blocks.length!==expected.size||blocks.some(block=>!Array.isArray(block?.origin)||
     !expected.delete(blockKey(block))||!Number.isSafeInteger(block.windingEvaluations)||block.windingEvaluations<0))
    throw Error('Sparse sign worker returned the wrong blocks.');
   completed+=blocks.length;progress();return blocks;
  })));
  let windingEvaluations=0;
  for(const blocks of results)for(const block of blocks){
   field.applyBlockSigns(block);
   windingEvaluations+=block.windingEvaluations;
  }
  if(windingEvaluations>samples*triangles)throw Error('Invalid sparse sign worker evaluation count.');
  return {field,...meta,windingEvaluations,signingWorkers:2,parallelFallback:false};
 }catch(error){
  // A failed attempt can only have changed signs. Serial signing can safely
  // recompute every block from the retained unsigned magnitudes.
  close();
  return {...serial(true),parallelFallbackReason:error.message};
 }finally{close();}
}
