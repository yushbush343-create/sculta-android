// Original local media cache: exact content identity, atomic quota writes,
// no external fetches. Project stores only validated references, not media bytes.
import {TIMEBASE} from './media-sequence.mjs';
import {parseWav} from './audio-core.mjs';
import {inspectIsoBmff,inspectWebM} from './media-codecs.mjs';
const MAX_FILE=25*1024*1024,DEFAULT_QUOTA=128*1024*1024;
const fail=(ok,msg)=>{if(!ok)throw Error(msg);};
export async function mediaHash(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function sniffMedia(bytes){
 const a=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),s=(i,n)=>String.fromCharCode(...a.slice(i,i+n));
 fail(a.length>=12&&a.length<=MAX_FILE,'Media file is empty or exceeds 25 MiB.');
 if(a[0]===137&&s(1,3)==='PNG')return{kind:'image',mime:'image/png'};
 if(a[0]===255&&a[1]===216&&a[2]===255)return{kind:'image',mime:'image/jpeg'};
 if(s(0,4)==='RIFF'&&s(8,4)==='WEBP')return{kind:'image',mime:'image/webp'};
 if(s(0,4)==='RIFF'&&s(8,4)==='WAVE')return{kind:'audio',mime:'audio/wav'};
 if(s(0,4)==='fLaC')return{kind:'audio',mime:'audio/flac'};
 if(s(0,4)==='OggS')return{kind:'audio',mime:'audio/ogg'};
 if(s(0,3)==='ID3'||a[0]===255&&(a[1]&224)===224)return{kind:'audio',mime:'audio/mpeg'};
 if(s(4,4)==='ftyp'){const meta=inspectIsoBmff(a);return{kind:meta.kind,mime:meta.mime,hasAudio:meta.tracks.some(t=>t.type==='audio'||t.type==='soun')};}
 if(a[0]===0x1a&&a[1]===0x45&&a[2]===0xdf&&a[3]===0xa3){const meta=inspectWebM(a);return{kind:meta.kind,mime:meta.mime,hasAudio:meta.tracks.some(t=>t.type==='audio')};}
 throw Error('Unsupported media bytes. Choose PNG/JPEG/WebP, WAV, FLAC, Ogg, MP3, MP4 or WebM.');
}
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
export async function openProductionMediaStore({indexedDB=globalThis.indexedDB,name='sculta-production-media',quota=DEFAULT_QUOTA}={}){
 fail(indexedDB&&Number.isSafeInteger(quota)&&quota>0,'Media storage unavailable.');const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{r.result.createObjectStore('files');r.result.createObjectStore('settings');};const db=await req(r);
 db.onversionchange=()=>db.close();
 const run=(mode,fn)=>new Promise((resolve,reject)=>{const tx=db.transaction(['files','settings'],mode),files=tx.objectStore('files'),settings=tx.objectStore('settings');let out;tx.oncomplete=()=>resolve(out);tx.onabort=()=>reject(tx.error??Error('Media storage transaction aborted'));tx.onerror=()=>{};Promise.resolve().then(()=>fn(files,settings)).then(v=>out=v,e=>{try{tx.abort();}catch{}reject(e);});});
 return {async importVerified(rows){
  const checked=[];
  for(const row of rows){
   const bytes=new Uint8Array(row.bytes);
   fail(await mediaHash(bytes)===row.hash,'Corrupt media resource');
   checked.push({hash:row.hash,bytes,mime:sniffMedia(bytes).mime});
  }
  return run('readwrite',async(f,s)=>{
   let size=(await req(s.get('bytes')))??0;
   const limit=(await req(s.get('quota')))??quota;
   for(const {bytes,mime,hash} of checked){
    if(!await req(f.count(hash)))size+=bytes.length;
    fail(size<=limit,'Media quota exhausted');
    await req(f.put({bytes,mime,size:bytes.length},hash));
   }
   await req(s.put(size,'bytes'));
  });
 },async put(bytes,mime){const a=new Uint8Array(bytes);fail(a.length>0&&a.length<=MAX_FILE,'Media exceeds per-file budget.');const hash=await mediaHash(a);await run('readwrite',async(f,s)=>{const old=await req(f.get(hash)),size=(await req(s.get('bytes')))??0,limit=(await req(s.get('quota')))??quota;if(old){await req(f.put({bytes:a,mime,size:a.length},hash));return;}fail(size+a.length<=limit,'Media quota exhausted; remove unused media or increase storage.');await req(f.put({bytes:a,mime,size:a.length},hash));await req(s.put(size+a.length,'bytes'));});return hash;},
 async get(hash){const row=await run('readonly',f=>req(f.get(hash)));if(!row)return null;if(await mediaHash(row.bytes)!==hash)throw Error('Corrupt media resource; relink exact source.');return row;},async usage(){return run('readonly',async(_f,s)=>({bytes:(await req(s.get('bytes')))??0,quota:(await req(s.get('quota')))??quota}));},
 async setQuota(bytes){fail(Number.isSafeInteger(bytes)&&bytes>=1024*1024&&bytes<=1024*1024*1024,'Storage budget must be between 1 MiB and 1 GiB.');return run('readwrite',async(_f,s)=>{const used=(await req(s.get('bytes')))??0;fail(bytes>=used,'New budget is below used bytes; no authored media deleted.');await req(s.put(bytes,'quota'));return{bytes:used,quota:bytes};});},close:()=>db.close()};
}
const waitEvent=(el,event,signal,limit=15000)=>new Promise((resolve,reject)=>{const clean=()=>{clearTimeout(t);el.removeEventListener(event,good);el.removeEventListener('error',bad);signal?.removeEventListener('abort',abort);};const good=()=>{clean();resolve();},bad=()=>{clean();reject(Error('Media decode failed or codec unsupported.'));},abort=()=>{clean();reject(Error('Media operation cancelled.'));};const t=setTimeout(()=>{clean();reject(Error('Media decode timed out.'));},limit);el.addEventListener(event,good,{once:true});el.addEventListener('error',bad,{once:true});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});
async function pcmFor(bytes,mime){if(mime==='audio/wav'){const pcm=parseWav(bytes);fail(pcm.channels[0].length<=12e6,'Decoded audio exceeds memory budget.');return pcm;}const C=globalThis.AudioContext??globalThis.webkitAudioContext;fail(C,'Audio decoder unavailable.');const ctx=new C();try{const b=await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));fail(b.numberOfChannels<=2&&b.length<=12e6,'Decoded audio exceeds channel or memory budget.');return {rate:b.sampleRate,channels:Array.from({length:b.numberOfChannels},(_,i)=>b.getChannelData(i).slice())};}finally{await ctx.close();}}
async function openVideo(row,signal){const video=document.createElement('video'),url=URL.createObjectURL(new Blob([row.bytes],{type:row.mime}));video.preload='auto';video.muted=true;video.playsInline=true;const cleanup=()=>{video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);};try{const ready=waitEvent(video,'loadedmetadata',signal);video.src=url;await ready;fail(Number.isFinite(video.duration)&&video.duration>0&&video.videoWidth>0&&video.videoHeight>0&&video.videoWidth*video.videoHeight<=16777216,'Invalid video metadata or audio-only container.');return{video,cleanup};}catch(e){cleanup();throw e;}}
export async function inspectProductionMedia(bytes,{name='Media',signal,stillSeconds=5}={}){
 const data=new Uint8Array(bytes),info=sniffMedia(data);let duration,width,height;
 if(info.kind==='audio'){const pcm=await pcmFor(data,info.mime);fail(pcm.channels[0].length<=12e6,'Decoded audio exceeds memory budget.');duration=Math.floor(pcm.channels[0].length/pcm.rate*TIMEBASE);}
 else if(info.kind==='image'){const b=await createImageBitmap(new Blob([data],{type:info.mime}));try{width=b.width;height=b.height;fail(width*height<=16777216,'Image dimensions exceed budget.');duration=Math.round(stillSeconds*TIMEBASE);}finally{b.close();}}
 else{const {video,cleanup}=await openVideo({bytes:data,mime:info.mime},signal);try{width=video.videoWidth;height=video.videoHeight;duration=Math.floor(video.duration*TIMEBASE);}finally{cleanup();}}
 fail(Number.isSafeInteger(duration)&&duration>0&&duration<=86400*TIMEBASE,'Invalid source duration.');
 return {id:crypto.randomUUID(),name:String(name).slice(0,120),kind:info.kind,mime:info.mime,...(info.hasAudio!==undefined?{hasAudio:info.hasAudio}:{}),hash:await mediaHash(data),duration,...(width?{width,height}:{})};
}
export function createMediaProvider(store,{maxCache=2}={}){
 // Cache at most two decoded raster/video sources; release URL and bitmap on eviction.
 const cache=new Map();let tail=Promise.resolve();
 async function get(asset,signal){let v=cache.get(asset.hash);if(v){cache.delete(asset.hash);cache.set(asset.hash,v);return v;}
  const row=await store.get(asset.hash);fail(row,'Missing media: '+asset.name+'; relink exact source.');
  if(asset.kind==='image'||asset.kind==='render'){const image=await createImageBitmap(new Blob([row.bytes],{type:row.mime}));v={image,cleanup:()=>image.close()};}
  else v=await openVideo(row,signal);
  cache.set(asset.hash,v);while(cache.size>maxCache){const [key,old]=cache.entries().next().value;cache.delete(key);old.cleanup();}return v;}
 return {frame(asset,tick,{signal}={}){const task=tail.then(async()=>{if(signal?.aborted)throw Error('Media cancelled.');const v=await get(asset,signal);if(signal?.aborted)throw Error('Media cancelled.');let source=v.image;
 if(v.video){const video=v.video,t=Math.min(Math.max(0,tick/TIMEBASE),Math.max(0,video.duration-.00001));if(video.readyState<2)await waitEvent(video,'loadeddata',signal);if(video.seeking)await waitEvent(video,'seeked',signal);if(Math.abs(video.currentTime-t)>1e-6){const done=waitEvent(video,'seeked',signal);video.currentTime=t;await done;}source=video;}
 const width=source.videoWidth??source.width,height=source.videoHeight??source.height,canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0);return{width,height,rgba:ctx.getImageData(0,0,width,height).data};
 });tail=task.catch(()=>{});return task;},async pcm(asset){const row=await store.get(asset.hash);fail(row,'Missing audio: '+asset.name);return pcmFor(row.bytes,row.mime);},dispose(){for(const v of cache.values())v.cleanup();cache.clear();}};
}
