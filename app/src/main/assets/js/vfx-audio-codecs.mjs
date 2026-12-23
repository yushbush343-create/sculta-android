// Optional real browser Ogg/Opus recorder. Never labels WebM, WAV or invalid
// blobs as Ogg. Authored PCM is retained and exact WAV is the explicit fallback.
import { encodeAudioWav } from './vfx-audio-document.mjs';
const OGG='audio/ogg;codecs=opus', MAX_BYTES=4*1024*1024;
const defaults=()=>({MediaRecorder:globalThis.MediaRecorder,AudioContext:globalThis.AudioContext??globalThis.webkitAudioContext});
export function audioCodecSupport(options={}){
 const {MediaRecorder,AudioContext}={...defaults(),...options};
 let ogg=false;
 try{ogg=typeof MediaRecorder==='function'&&typeof AudioContext==='function'&&MediaRecorder.isTypeSupported?.(OGG)===true;}catch{}
 return {wav:true,ogg,mime:ogg?OGG:null,reason:ogg?null:'This browser does not advertise Ogg Opus recording.'};
}
const ascii=(b,at,s)=>at+s.length<=b.length&&[...s].every((c,i)=>b[at+i]===c.charCodeAt(0));
// Parse page headers to ensure the first stream really identifies Opus data;
// require BOS/EOS, consistent serial and page sequence, and no extra bytes.
export function inspectOggOpus(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<47||bytes.length>MAX_BYTES)throw new RangeError('Invalid Ogg Opus container size.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let at=0,serial=null,seq=null,pages=0,end=false,head=false;
 while(at<bytes.length){
  if(end||at+27>bytes.length||!ascii(bytes,at,'OggS')||bytes[at+4]!==0)throw new TypeError('Invalid Ogg page header.');
  const flags=bytes[at+5],id=view.getUint32(at+14,true),number=view.getUint32(at+18,true),segments=bytes[at+26],body=at+27+segments;
  if(body>bytes.length||flags&~7)throw new TypeError('Invalid Ogg lacing.');
  let length=0;for(let i=at+27;i<body;i++)length+=bytes[i];
  if(body+length>bytes.length)throw new TypeError('Truncated Ogg page.');
  if(!pages){
   if(!(flags&2)||(flags&1)||!segments||bytes[at+27]<19||!ascii(bytes,body,'OpusHead')||bytes[body+8]!==1||bytes[body+9]!==1)throw new TypeError('Ogg stream is not mono Opus.');
   head=true;serial=id;seq=number;
  }else if(id!==serial||number!==(seq+1>>>0)||(flags&2))throw new TypeError('Unexpected Ogg stream or page order.');
  seq=number;pages++;end=!!(flags&4);at=body+length;
 }
 if(!head||!end||pages<2)throw new TypeError('Incomplete Ogg Opus stream.');
 return {pages,mime:OGG,channels:1};
}
function errorText(e){return String(e?.message??e??'Recording failed.').slice(0,180);}
async function recordOgg(samples,rate,signal,MediaRecorder,AudioContext){
 signal?.throwIfAborted();
 let context=null,dest=null,source=null,recorder=null,timeout=null,onAbort=null;
 const parts=[];let total=0,finished=false;
 try{
  context=new AudioContext({sampleRate:rate});
  dest=context.createMediaStreamDestination();
  // Explicit mono to match source; MediaStreamAudioDestination defaults stereo.
  dest.channelCount=1;
  source=context.createBufferSource();
  const buffer=context.createBuffer(1,samples.length,rate);buffer.copyToChannel(samples,0);source.buffer=buffer;source.connect(dest);
  recorder=new MediaRecorder(dest.stream,{mimeType:OGG,audioBitsPerSecond:64000});
  if(!/^audio\/ogg(?:;|$)/i.test(recorder.mimeType))throw Error('Recorder chose a different container.');
  const blob=await new Promise((resolve,reject)=>{
   onAbort=()=>reject(signal.reason??new DOMException('Operation aborted','AbortError'));signal?.addEventListener('abort',onAbort,{once:true});
   timeout=setTimeout(()=>reject(Error('Ogg recording timed out.')),Math.ceil(samples.length/rate*1000)+3000);
   recorder.ondataavailable=e=>{
    if(!e.data?.size)return;
    total+=e.data.size;
    if(total>MAX_BYTES){reject(Error('Ogg recording exceeds byte budget.'));return;}
    parts.push(e.data);
   };
   recorder.onerror=e=>reject(e.error??Error('Ogg recording failed.'));
   recorder.onstop=()=>resolve(new Blob(parts,{type:recorder.mimeType}));
   source.onended=()=>{if(recorder.state!=='inactive')recorder.stop();};
   // A user gesture may be required by browser policy. Deadline includes resume.
   Promise.resolve(context.resume()).then(()=>{
    if(finished||signal?.aborted)return;
    try{recorder.start(100);source.start();}catch(e){reject(e);}
   },reject);
  });
  signal?.throwIfAborted();
  if(!/^audio\/ogg(?:;|$)/i.test(blob.type)||blob.size>MAX_BYTES)throw Error('Unexpected recorder output.');
  const bytes=new Uint8Array(await blob.arrayBuffer());inspectOggOpus(bytes);return bytes;
 }finally{
  finished=true;clearTimeout(timeout);signal?.removeEventListener('abort',onAbort);
  if(recorder){recorder.ondataavailable=recorder.onerror=recorder.onstop=null;try{if(recorder.state!=='inactive')recorder.stop();}catch{}}
  if(source){source.onended=null;try{source.stop();}catch{}try{source.disconnect();}catch{}}
  for(const track of dest?.stream?.getTracks?.()??[])try{track.stop();}catch{}
  try{await context?.close();}catch{}
 }
}
export async function encodeAudioExport(samples,rate,options={}){
 const {format='wav',signal,MediaRecorder,AudioContext}={...defaults(),...options};
 if(!['wav','ogg'].includes(format))throw new RangeError('Unknown audio export format.');
 signal?.throwIfAborted();
 const wav=encodeAudioWav(samples,rate);
 const fallback=reason=>({bytes:wav,mime:'audio/wav',extension:'wav',requested:format,reason});
 if(format==='wav')return fallback(null);
 const support=audioCodecSupport({MediaRecorder,AudioContext});if(!support.ogg)return fallback(support.reason);
 try{
  const bytes=await recordOgg(samples,rate,signal,MediaRecorder,AudioContext);
  return {bytes,mime:OGG,extension:'ogg',requested:format,reason:null};
 }catch(e){signal?.throwIfAborted();return fallback('Ogg unavailable: '+errorText(e));}
}
