// Explicit Android platform fallback. Request IDs, short bounded raw frame
// transfers and serial operations; no implicit audio dropping or format switch.
import {normalizeMediaSettings,frameTimestamp} from './media-codecs.mjs';
function check(ok,message){if(!ok)throw Error(message);}
const aborted=()=>new DOMException('Native media export cancelled','AbortError');
function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s);}
function decode64(s,limit){check(typeof s==='string'&&s.length<=Math.ceil(limit/3)*4,'Native media exceeds output budget.');const raw=atob(s);check(raw.length<=limit,'Native media exceeds output budget.');return Uint8Array.from(raw,c=>c.charCodeAt(0));}
export function createNativeCodecClient(host=globalThis,{timeoutMs=20000}={}){
 let serial=0,disposed=false;
 const prefix='media-'+Math.random().toString(36).slice(2)+'-',pending=new Map(),previous=host.onNativeProductionCodec;
 function callback(id,ok,payload){
  const task=pending.get(String(id));if(!task){if(typeof previous==='function')previous(id,ok,payload);return;}
  pending.delete(String(id));clearTimeout(task.timer);task.signal?.removeEventListener('abort',task.abort);
  let decoded=payload;
  if(typeof payload==='string'){try{decoded=JSON.parse(payload);}catch{}}
  if(ok)task.resolve(decoded);else task.reject(Error(typeof decoded==='string'?decoded:decoded?.error??decoded?.reason??'Android media codec failed.'));
 }
 host.onNativeProductionCodec=callback;
 function request(op,args={},bytes=null,{signal}={}){
  return new Promise((resolve,reject)=>{
   if(disposed){reject(Error('Native media client disposed.'));return;}
   if(signal?.aborted){reject(aborted());return;}
   if(typeof host.NativeBridge?.productionCodec!=='function'){reject(Error('Native Android codec bridge is unavailable.'));return;}
   const id=prefix+(++serial),settle=error=>{const task=pending.get(id);if(!task)return;pending.delete(id);clearTimeout(task.timer);signal?.removeEventListener('abort',task.abort);reject(error);};
   const abort=()=>settle(aborted()),timer=setTimeout(()=>settle(Error('Native media request timed out: '+op)),timeoutMs);
   pending.set(id,{resolve,reject,abort,signal,timer});signal?.addEventListener('abort',abort,{once:true});
   try{host.NativeBridge.productionCodec(id,op,JSON.stringify(args),bytes?base64(bytes):'');}catch(error){settle(error);}
  });
 }
 return {request,dispose(){disposed=true;for(const [id,t]of pending){clearTimeout(t.timer);t.signal?.removeEventListener('abort',t.abort);t.reject(aborted());pending.delete(id);}if(host.onNativeProductionCodec===callback)host.onNativeProductionCodec=previous;}};
}
let shared;
const defaultClient=()=>shared??=createNativeCodecClient();
function bridgeConfig(o,includeAudio){return {width:o.width,height:o.height,fpsNum:o.fps.num,fpsDen:o.fps.den,bitrate:o.videoBitrate,includeAudio,rate:o.audioRate,channels:o.audioChannels,audioBitrate:o.audioBitrate,maxBytes:o.maxBytes};}
export async function probeNativeMp4(options={}){
 const o=normalizeMediaSettings({...options,format:'mp4',frameCount:1}),client=options.client??defaultClient();
 try{return await client.request('probe',bridgeConfig(o,options.audio!==false),null,{signal:options.signal});}
 catch(error){return {supported:false,reason:error.message};}
}
function rgba(source,width,height){
 const raw=source?.rgba??(typeof ImageData!=='undefined'&&source instanceof ImageData?source.data:null);
 if(raw){check(source.width===width&&source.height===height&&raw.length===width*height*4,'Frame has wrong dimensions.');return new Uint8Array(raw.buffer,raw.byteOffset,raw.byteLength);}
 const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):Object.assign(document.createElement('canvas'),{width,height});
 const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(source,0,0,width,height);return new Uint8Array(context.getImageData(0,0,width,height).data);
}
function sample(input,ch,frame,rate){
 const source=ch?(input.right??input.left):input.left,position=frame*input.rate/rate,index=Math.floor(position),fraction=position-index;
 return (source[index]??0)*(1-fraction)+(source[index+1]??0)*fraction;
}
function pcmBlock(input,start,count,rate,channels){
 const buffer=new Uint8Array(count*channels*2),view=new DataView(buffer.buffer);
 for(let i=0;i<count;i++)for(let ch=0;ch<channels;ch++){const v=Math.max(-1,Math.min(1,sample(input,ch,start+i,rate)));view.setInt16((i*channels+ch)*2,Math.round(v*(v<0?32768:32767)),true);}
 return buffer;
}
let active=false;
export async function encodeNativeMp4(options){
 const o=normalizeMediaSettings({...options,format:'mp4'}),{audio,frameAt,signal,onProgress}=options,client=options.client??defaultClient(),includeAudio=audio!=null;
 check(o.maxBytes<=25*1024*1024,'Native MP4 bridge output is limited to 25 MiB.');check(!active,'Another native media export is active.');check(typeof frameAt==='function','Frame provider required.');
 if(includeAudio)check(audio.left instanceof Float32Array&&(!audio.right||audio.right instanceof Float32Array)&&(!audio.right||audio.right.length===audio.left.length)&&Number.isInteger(audio.rate)&&audio.rate>0&&audio.left.every(Number.isFinite)&&(!audio.right||audio.right.every(Number.isFinite)),'Invalid audio PCM source.');
 if(signal?.aborted)throw aborted();active=true;let started=false;
 const request=(op,args,bytes)=>client.request(op,args,bytes,{signal});
 try{
  const config=bridgeConfig(o,includeAudio),caps=await request('probe',config);check(caps?.supported,caps?.reason??'Native MP4 unavailable.');
  started=true;await request('start',config);
  let offset=0;
  for(let index=0;index<o.frameCount;index++){
   if(signal?.aborted)throw aborted();
   // PCM comes first per frame so both output formats become available
   // before the bounded native packet queue fills with video-only data.
   if(includeAudio){const end=Math.round(frameTimestamp(index+1,o.fps)*o.audioRate/1e6);
    while(offset<end){const count=Math.min(8192,end-offset),data=pcmBlock(audio,offset,count,o.audioRate,o.audioChannels);await request('audio',{offset},data);offset+=count;}
   }
   const frame=await frameAt(index,{timestamp:frameTimestamp(index,o.fps),duration:frameTimestamp(index+1,o.fps)-frameTimestamp(index,o.fps),signal});
   await request('video',{index},rgba(frame,o.width,o.height));
   onProgress?.({stage:'native',completed:index+1,total:o.frameCount,fraction:.95*(index+1)/o.frameCount});
  }
  const result=await request('finish',{});started=false;
  check(result?.mime==='video/mp4','Native encoder did not return MP4.');const bytes=decode64(result.data,o.maxBytes);
  check(bytes.length>=12&&String.fromCharCode(...bytes.subarray(4,8))==='ftyp','Native encoder returned malformed MP4.');
  onProgress?.({stage:'mux',completed:1,total:1,fraction:1});return new Blob([bytes],{type:'video/mp4'});
 }catch(error){if(started)try{await client.request('cancel');}catch{}if(signal?.aborted)throw aborted();throw error;}
 finally{active=false;}
}
