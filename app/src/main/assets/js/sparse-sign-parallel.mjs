import {finishSparseField,compactSignedField} from './sparse-mesh-field.mjs';
import {estimateScanlineAxis} from './sparse-sign-core.mjs';

const MAX_BLOCKS=192,MAX_TRIANGLES=2048,DEFAULT_MIN_WINDING=750000,MIN_SCAN_SAMPLES=12000;
const blockKey=block=>block.origin.join(':');

function sendShard(port,blocks,triangles,settings){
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
  try{port.postMessage({triangles,blocks,settings},[triangles.buffer,...blocks.map(b=>b.values.buffer)]);}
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
 minWinding=DEFAULT_MIN_WINDING,minScanSamples=MIN_SCAN_SAMPLES,onProgress,runShard,createWorker=null,compactSignedBlocks=false}={}){
 const {field,signTriangles,...meta}=plan,{chunks,samples}=field.stats,triangles=signTriangles.length/9;
 const serial=(parallelFallback=false)=>({...finishSparseField(plan,{onProgress,compactSignedBlocks}),signingWorkers:1,parallelFallback});
 const scanline=meta.signMode==='scanline';
 if((!createWorker&&!runShard)||hardwareConcurrency<4||chunks<2||chunks>MAX_BLOCKS||triangles>MAX_TRIANGLES||
    (scanline?samples<minScanSamples:samples*triangles<minWinding))return serial();
 const shards=[[],[]],weights=[0,0],tasks=[];
 const scanAxis=scanline?(meta.scanAxis==='auto'?estimateScanlineAxis(signTriangles):meta.scanAxis):undefined;
 const settings={signMode:meta.signMode,scanAxis,scanAlternate:meta.scanAlternate,maxWindingEvaluations:meta.maxWindingEvaluations};
 let groups;
 if(scanline){
  // Keep the full primary ray in one shard, regardless of how many
  // chunks it crosses. Its crossing list is never recomputed by its peer.
  const axis='xyz'.indexOf(scanAxis),tiles=new Map();
  if(!field.hasMultipleRayTiles(axis))return serial();
  for(const block of field.signJobs()){
   const p=block.origin,key=p[(axis+1)%3]+':'+p[(axis+2)%3];
   if(!tiles.has(key))tiles.set(key,{blocks:[],count:0});
   const tile=tiles.get(key);tile.blocks.push(block);tile.count+=block.count;
  }
  groups=[...tiles.values()];
 }else groups=Array.from(field.signJobs(),block=>({blocks:[block],count:block.count}));
 if(groups.length<2)return serial();
 // Start with the largest indivisible jobs to leave fewer stragglers.
 groups.sort((a,b)=>b.count-a.count);
 for(const group of groups){
  const i=weights[0]<=weights[1]?0:1;
  if(group.blocks.length>32)return serial();
  weights[i]+=group.count;
  const lane=shards[i];
  if(!lane.length||lane.at(-1).length+group.blocks.length>32)lane.push([]);
  lane.at(-1).push(...group.blocks);
 }
 const close=()=>{for(const task of tasks.splice(0)){task.promise.catch(()=>{});task.close();}};
 let completed=0;
 const progress=()=>onProgress?.({stage:'sign',completed,total:chunks});
 progress();
 try{
  const batch=field.beginSignBatch();
  let windingEvaluations=0,rayTriangleTests=0,alternateQueries=0;
  for(let wave=0;wave<Math.max(...shards.map(lane=>lane.length));wave++){
   const packets=shards.map(lane=>lane[wave]).filter(Boolean);
   for(const packet of packets){
    const blocks=packet.map(job=>job.snapshot()),triangles=signTriangles.slice();
    tasks.push(runShard?runShard(blocks,triangles,settings):sendShard(createWorker(),blocks,triangles,settings));
   }
   await Promise.all(tasks.map((task,i)=>task.promise.then(blocks=>{
    const expected=new Set(packets[i].map(blockKey));
    if(!Array.isArray(blocks)||blocks.length!==expected.size)throw Error('Wrong sparse sign packet size.');
    for(const block of blocks){
     if(!Array.isArray(block?.origin)||!expected.delete(blockKey(block))||
      !Number.isSafeInteger(block.windingEvaluations)||block.windingEvaluations<0)
      throw Error('Sparse sign worker returned the wrong blocks.');
     const rays=block.rayTriangleTests??0,alternate=block.alternateQueries??0;
     if(!Number.isSafeInteger(rays)||rays<0||!Number.isSafeInteger(alternate)||alternate<0)
      throw Error('Invalid sparse sign worker ray counts.');
     batch.stage(block);
     windingEvaluations+=block.windingEvaluations;rayTriangleTests+=rays;alternateQueries+=alternate;
    }
    completed+=blocks.length;progress();
   })));
   close();
  }
  if(windingEvaluations>Math.min(samples*triangles,meta.maxWindingEvaluations)||
     rayTriangleTests>2000000||alternateQueries>samples)
   throw Error('Invalid sparse sign worker evaluation count.');
  batch.commit();
  return compactSignedField({field,...meta,scanAxis,windingEvaluations,rayTriangleTests,alternateQueries,signingWorkers:2,parallelFallback:false},{compactSignedBlocks});
 }catch(error){
  // Validate both shards before applying any signs. Fallback starts from
  // the same unsigned field as a directly requested serial run.
  close();
  return {...serial(true),parallelFallbackReason:error.message};
 }finally{close();}
}
