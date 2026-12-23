import {bytesToBase64,base64ToBytes} from './core.mjs';
import {shader} from './surface-graph.mjs';

export const resolutions=[64,128,256,512,1024,2048,4096,8192];
function checkSize(size){
  if(!resolutions.includes(size))throw Error('Choose a power-of-two resolution from 64 to 8192.');
}
const encode=image=>image&&{width:image.width,bytes:bytesToBase64(new Uint8Array(image.data.buffer,image.data.byteOffset,image.data.byteLength))};
function decode(image,widths,label){
  const invalid=()=>Error('Invalid '+label+' for this render job.');
  if(!widths.includes(image?.width)||typeof image.bytes!=='string')throw invalid();
  const length=4*image.width**2;
  if(image.bytes.length!==4*Math.ceil(length/3))throw invalid();
  let bytes;
  try{bytes=base64ToBytes(image.bytes);}catch{throw invalid();}
  if(bytes.length!==length)throw invalid();
  return {width:image.width,data:new Uint8ClampedArray(bytes.buffer)};
}
export function jobFor(graph,channel,size,photo,fields){
  checkSize(size);
  const plan=shader(graph,channel);
  if(plan.image&&!photo)throw Error('This output needs a reference image.');
  if(plan.fields&&!fields)throw Error('This output needs the mesh fields.');
  const job={format:'sculta-surface-1',graph,channel,size};
  if(plan.image)job.photo=encode(photo);
  if(plan.fields)job.fields=encode(fields);
  return job;
}
export function readJob(job){
  if(job?.format!=='sculta-surface-1'||typeof job.channel!=='string')throw Error('Invalid Sculta surface job.');
  checkSize(job.size);
  const plan=shader(job.graph,job.channel);
  return {plan,size:job.size,color:['map','emissiveMap'].includes(job.channel),
    photo:plan.image?decode(job.photo,[256,512],'reference image'):null,
    fields:plan.fields?decode(job.fields,[64,128,256],'mesh fields'):null};
}

// PNG 3, lossless 8-bit gray, RGB or RGBA with the Sub filter. Use the platform's
// streaming zlib codec, never a full-size Canvas or an uncompressed Blob.
const crc=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=(i&1)?(i>>>1)^0xedb88320:i>>>1;
  return i;
});
export function crc32(bytes){
  let check=-1;
  for(let i=0;i<bytes.length;i++)check=(check>>>8)^crc[(check^bytes[i])&255];
  return ~check>>>0;
}
function packet(type,payload=new Uint8Array()){
  const bytes=new Uint8Array(payload.length+12),view=new DataView(bytes.buffer);
  view.setUint32(0,payload.length);
  bytes.set(new TextEncoder().encode(type),4);
  bytes.set(payload,8);
  view.setUint32(bytes.length-4,crc32(bytes.subarray(4,-4)));
  return bytes;
}

export async function streamPNG(size,color,read,send,progress=()=>{},components=4){
  checkSize(size);
  if(![1,3,4].includes(components))throw Error('Invalid PNG channel count.');
  const header=new Uint8Array(13),view=new DataView(header.buffer);
  view.setUint32(0,size); view.setUint32(4,size);
  header.set([8,components===4?6:components===3?2:0],8);
  await send(Uint8Array.of(137,80,78,71,13,10,26,10));
  await send(packet('IHDR',header));
  await send(color?packet('sRGB',Uint8Array.of(0)):packet('gAMA',Uint8Array.of(0,1,134,160)));
  const w=Math.min(256,size),h=Math.min(w,524288/size),stride=size*components+1;
  let y=0,tiles=0;
  const input=new ReadableStream({
    pull(controller){
      const strip=new Uint8Array(stride*h);
      for(let x=0;x<size;x+=w){
        const pixels=read(x,y,w,h);
        if(pixels?.length!==w*h*components)throw Error('Incomplete texture tile.');
        for(let j=0;j<h;j++)strip.set(pixels.subarray(j*w*components,(j+1)*w*components),j*stride+1+x*components);
        tiles++;
      }
      // Filter after assembly so the first pixel of every tile has its
      // correct left neighbor, even across a 256-pixel boundary.
      for(let j=0;j<h;j++){
        const offset=j*stride;
        strip[offset]=1;
        for(let k=offset+stride-1;k>offset+components;k--)strip[k]-=strip[k-components];
      }
      controller.enqueue(strip);
      y+=h;
      progress(y/size);
      if(y===size)controller.close();
    }
  },{highWaterMark:0});
  const compressed=input.pipeThrough(new CompressionStream('deflate')).getReader();
  try{
    for(;;){
      const {value,done}=await compressed.read();
      if(done)break;
      await send(packet('IDAT',value));
    }
    await send(packet('IEND'));
  }finally{await compressed.cancel().catch(()=>{});}
  return {tiles,stripBytes:stride*h,tileBytes:w*h*components};
}

export function renderJob(job,send,{signal,progress}={}){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const worker=new Worker(new URL('./surface-stream-worker.mjs',import.meta.url),{type:'module'});
    function finish(error,stats){
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);else resolve(stats);
    }
    const abort=()=>finish(signal.reason??Error('Cancelled.'));
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=event=>finish(Error(event.message||'Texture worker failed.'));
    worker.onmessage=async({data})=>{
      try{
        if(data.error)throw Error(data.error);
        if(data.done)return finish(null,data.done);
        if(data.block){
          await send(data.block);
          worker.postMessage('ready');
        }else progress?.(data.progress);
      }catch(error){finish(error);}
    };
    try{worker.postMessage(job);}catch(error){finish(error);}
  });
}
