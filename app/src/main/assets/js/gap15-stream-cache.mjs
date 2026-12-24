import {inspectGlb} from './gap15-interchange.mjs';
const MiB=1024*1024;
export const STREAM_LIMITS=Object.freeze({maxBytes:25*MiB,maxFrameBytes:8*MiB,maxIndexBytes:128*1024,maxFrames:600,maxNodes:512,maxVertices:200000,maxTriangles:300000,maxDecodedBytes:24*MiB,maxTexturePixels:1048576});
const MAGIC='SCACHE1\0',decoder=new TextDecoder('utf-8',{fatal:true});
const valid=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const hash=/^[0-9a-f]{64}$/;
const plain=o=>o&&typeof o==='object'&&!Array.isArray(o);
const keys=(o,required)=>plain(o)&&Object.keys(o).length===required.length&&required.every(k=>Object.hasOwn(o,k));
const fail=m=>{throw Error(m);};
async function slice(source,start,end){const b=await source.slice(start,end).arrayBuffer();if(b.byteLength!==end-start)fail('Cache slice length mismatch.');return b;}
export async function streamCacheSha(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');}

/** Index-only open. GLBs are self-contained static per-frame samples, and decoded
 * only on demand. File source may be a browser File/Blob or bounded range reader. */
export async function openStreamCache(source){
 if(!source||typeof source.slice!=='function'||!valid(source.size,12,STREAM_LIMITS.maxBytes))fail('Invalid cache file size.');
 const head=await slice(source,0,12),v=new DataView(head);
 if(decoder.decode(new Uint8Array(head,0,8))!==MAGIC)fail('Invalid cache signature.');
 const indexBytes=v.getUint32(8,true),start=12+indexBytes;
 if(!valid(indexBytes,32,STREAM_LIMITS.maxIndexBytes)||start>=source.size)fail('Invalid cache index length.');
 let m;try{m=JSON.parse(decoder.decode(await slice(source,12,start)));}catch{fail('Invalid cache index JSON.');}
 if(!keys(m,['schema','source','startFrame','fps','frames'])||m.schema!=='sculta-stream-cache/1'||!keys(m.source,['name','sha256'])||
   typeof m.source.name!=='string'||!m.source.name||m.source.name.length>128||/[\\/:\x00-\x1f\x7f]/.test(m.source.name)||!m.source.name.toLowerCase().endsWith('.abc')||typeof m.source.sha256!=='string'||!hash.test(m.source.sha256)||
   !valid(m.startFrame,-1000000,1000000)||!valid(m.fps,1,120)||!Array.isArray(m.frames)||!valid(m.frames.length,2,STREAM_LIMITS.maxFrames))fail('Invalid cache manifest.');
 let offset=0;
 for(let i=0;i<m.frames.length;i++){
   const f=m.frames[i];
   if(!keys(f,['frame','offset','length','sha256'])||f.frame!==m.startFrame+i||f.offset!==offset||!valid(f.length,20,STREAM_LIMITS.maxFrameBytes)||typeof f.sha256!=='string'||!hash.test(f.sha256))fail('Invalid cache frame index or budget.');
   offset+=f.length;
 }
 if(start+offset!==source.size)fail('Cache payload length mismatch.');
 const manifest=Object.freeze({...m,source:Object.freeze({...m.source}),frames:Object.freeze(m.frames.map(f=>Object.freeze({...f})))});
 function row(index){if(!valid(index,0,manifest.frames.length-1))fail('Invalid cache frame.');return manifest.frames[index];}
 return Object.freeze({manifest,time:index=>{row(index);return index/manifest.fps;},async read(index){
   const f=row(index),bytes=new Uint8Array(await slice(source,start+f.offset,start+f.offset+f.length));
   if(await streamCacheSha(bytes)!==f.sha256)fail('Cache frame digest mismatch.');
   const report=inspectGlb(bytes,{maxBytes:STREAM_LIMITS.maxFrameBytes,maxNodes:STREAM_LIMITS.maxNodes,maxVertices:STREAM_LIMITS.maxVertices,maxTriangles:STREAM_LIMITS.maxTriangles,maxDecodedBytes:STREAM_LIMITS.maxDecodedBytes,maxTexturePixels:STREAM_LIMITS.maxTexturePixels});
   if(report.animations||report.skins||!report.meshes||!report.triangles)fail('Cache frame must be a static mesh sample.');
   return {index,bytes,report};
 }});
}

/** Latest request wins; previous scene survives validation/decode failure. The
 * consumer must serialize playback seeks so at most one candidate is decoded
 * alongside one displayed frame. Independent user scrubs can supersede them. */
export class CacheFrameStream{
 constructor({decode,dispose,publish}){this.decode=decode;this.dispose=dispose;this.publish=publish;this.generation=0;this.cache=null;this.frame=null;}
 attach(cache){this.close();this.cache=cache;}
 async seek(index){
   const token=++this.generation,cache=this.cache;if(!cache)fail('Open a cache first.');
   const f=await cache.read(index);if(token!==this.generation)return false;
   const candidate=await this.decode(f);if(token!==this.generation){this.dispose(candidate);return false;}
   const previous=this.frame;
   try{this.publish(candidate,f);}catch(error){this.dispose(candidate);throw error;}
   this.frame=candidate;if(previous)this.dispose(previous);return true;
 }
 cancel(){this.generation++;}
 close(){this.cancel();this.cache=null;if(this.frame)this.dispose(this.frame);this.frame=null;}
}
