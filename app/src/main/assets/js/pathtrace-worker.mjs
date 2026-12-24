// A dedicated worker keeps CPU reference tracing off the editor thread. Tile
// cancellation is bounded by one tile, with message queue yield between tiles.
import {PathTraceSession} from './pathtrace-core.mjs';
const tasks=new Map();
export async function runPathTraceRequest(request,emit,{yieldControl=()=>new Promise(r=>setTimeout(r,0)),signal}={}){
 const {id,packet,packets,options={}}=request;
 if(!Number.isInteger(id)||id<0)throw Error('Invalid path trace request ID');
 const {width,height,samples=8,maxDepth=6,seed=1,tileSize=16,adaptive=null,memoryBudget=256*1024*1024,region=null,aoSamples=0,aoDistance=1}=options;
 if(!Number.isInteger(samples)||samples<1||samples>4096||!Number.isInteger(tileSize)||tileSize<1||tileSize>128)throw Error('Invalid render worker sample/tile options');
 const source=packets??[packet];if(!Array.isArray(source)||!source.length||source.length>15||source.length%2===0)throw Error('Expected odd shutter packet count 1–15');
 if(adaptive&&adaptive.minSamples>samples)throw Error('Adaptive minimum exceeds sample budget');
 const areaWidth=region?.width??width,areaHeight=region?.height??height;
 const tileBudget=areaWidth*areaHeight*80;if(source.length>1&&tileBudget>=memoryBudget)throw Error('Motion render memory budget exceeded');
 const activeBudget=source.length>1?memoryBudget-tileBudget:memoryBudget;
 const tiles=[];
 for(let y=0;y<areaHeight;y+=tileSize)for(let x=0;x<areaWidth;x+=tileSize)tiles.push({x,y,width:Math.min(tileSize,areaWidth-x),height:Math.min(tileSize,areaHeight-y)});
 const total=tiles.length*samples*source.length;let completed=0,lastProgress=-1,central=null,acc=null;
 for(let frame=0;frame<source.length;frame++){
 const session=new PathTraceSession(source[frame],{width,height,maxDepth,seed:(seed+Math.imul(frame,0x9e3779b9))>>>0,adaptive,memoryBudget:activeBudget,region,aoSamples,aoDistance});
 for(let i=0;i<samples;i++){if(session.convergedPixels===areaWidth*areaHeight){completed+=(samples-i)*tiles.length;emit({id,type:'progress',completed,total,samples:i,adaptiveComplete:true});break}for(const tile of tiles){
 if(signal?.aborted)throw Error('Render aborted');if(session.convergedPixels<areaWidth*areaHeight)session.renderPass({tile,signal});completed++;
 const percent=Math.floor(completed/total*100);
 if(percent!==lastProgress){emit({id,type:'progress',completed,total,samples:i});lastProgress=percent}
 await yieldControl();
 }}
 if(signal?.aborted)throw Error('Render aborted');const r=session.result();
 if(source.length===1)return r;
 if(!acc)acc=new Float64Array(r.beauty.length);
 for(let j=0;j<acc.length;j++)acc[j]+=r.beauty[j]/source.length;
 if(frame===Math.floor(source.length/2))central=r;
 }
 central.beauty=Float32Array.from(acc);central.shutterPackets=source.length;return central;
}
if(typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof document==='undefined'){
 self.addEventListener('message',async({data})=>{
 const id=data?.id;
 if(data?.type==='cancel'){tasks.get(id)?.abort();return}
 if(tasks.has(id)){self.postMessage({id,type:'error',message:'Duplicate render request ID'});return}
 if(tasks.size){self.postMessage({id,type:'error',message:'Worker is busy'});return}
 const controller=new AbortController();tasks.set(id,controller);
 try{const result=await runPathTraceRequest(data,message=>self.postMessage(message),{signal:controller.signal});const buffers=Object.values(result).filter(ArrayBuffer.isView).map(v=>v.buffer);self.postMessage({id,type:'result',result},buffers)}
 catch(e){self.postMessage({id,type:controller.signal.aborted?'cancelled':'error',message:String(e?.message??e)})}
 finally{tasks.delete(id)}
 });
}

// Sequential, bounded scanline strips. The sink is explicitly awaited before the
// next region so backpressure can prevent a high-resolution full-frame resident
// buffer. Each strip result includes frame size and global origin; the caller may
// stream HDR/PFM bytes or convert to a compatible image encoder.
export async function renderPathTraceStrips(request,sink,{stripHeight=32,signal,yieldControl}={}){
 const {id,packet,packets,options={}}=request,{width,height}=options;
 if(typeof sink!=='function'||!Number.isInteger(width)||!Number.isInteger(height)||width<1||width>16384||height<1||height>16384||!Number.isInteger(stripHeight)||stripHeight<1||stripHeight>256)throw Error('Invalid render strip stream');
 let count=0,peakEstimatedBytes=0;for(let y=0;y<height;y+=stripHeight){
 if(signal?.aborted)throw Error('Render aborted');
 const region={x:0,y,width,height:Math.min(stripHeight,height-y)};
 const result=await runPathTraceRequest({id,packet,packets,options:{...options,region}},()=>{},{signal,yieldControl});
 if(signal?.aborted)throw Error('Render aborted');await sink(result);count++;peakEstimatedBytes=Math.max(peakEstimatedBytes,result.estimatedBytes);
 }return {width,height,strips:count,peakEstimatedBytes};
}
