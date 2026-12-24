// Static operator diagnostic. Validates and introspects binary format, but never
// instantiates WASM, calls a runtime export, downloads weights, or runs inference.
import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const MAX_BYTES=1024*1024, MAX_MEMORY_PAGES=4096;
export const RELEASE_PINS=Object.freeze({
 'sprongmotion.wasm':Object.freeze({bytes:128217,sha256:'27f94f3ea9779a73fa2fd72fd028a49d6064cafb20ccf1266af9bf3195179676'}),
 'sprongmotion-plain.wasm':Object.freeze({bytes:126435,sha256:'61521dfef6b15ba5aa28b416d7af9ed3332d77ca496351b31f3272d8eefe2859'})
});
export const REQUIRED_EXPORTS=Object.freeze(['memory','_initialize','malloc','free','sm_free','sm_get_error','sm_load_model_from_memory',
 'sm_is_model_valid','sm_unload_model','sm_generate_motion','sm_is_motion_valid','sm_unload_motion','sm_export_motion_bvh_text']);
const ALLOWED_IMPORTS=new Set(['env.emscripten_notify_memory_growth',...['fd_close','fd_write','fd_read','fd_seek'].map(s=>'wasi_snapshot_preview1.'+s)]);
const sha256=b=>createHash('sha256').update(b).digest('hex');
function u32(raw,p,end){
 let value=0,weight=1;
 for(let i=0;i<5;i++){
  if(p>=end)throw Error('truncated integer');
  const byte=raw[p++];if(i===4&&byte>15)throw Error('overflowing u32');
  value+=(byte&127)*weight;
  if(byte<128)return [value,p];
  weight*=128;
 }
 throw Error('invalid u32');
}
function memoryAndStart(raw){
 const found=[];let start=false,p=8;
 while(p<raw.length){
  const id=raw[p++];let size;[size,p]=u32(raw,p,raw.length);const end=p+size;
  if(end>raw.length)throw Error('section extends beyond file');
  if(id===5){
   let count,flags,minimum,maximum=null;
   [count,p]=u32(raw,p,end);if(count!==1)throw Error('expected one defined memory');
   [flags,p]=u32(raw,p,end);if(flags>3)throw Error('unsupported memory flags');
   [minimum,p]=u32(raw,p,end);if(flags&1)[maximum,p]=u32(raw,p,end);
   if(p!==end)throw Error('memory section has trailing data');
   found.push({minimumPages:minimum,maximumPages:maximum,maximumBytes:maximum===null?null:maximum*65536,shared:!!(flags&2)});
  }else if(id===8)start=true;
  p=end;
 }
 if(found.length!==1)throw Error('expected one defined memory');
 return {memory:found[0],start};
}
export function inspectWasm(raw){
 if(!(raw instanceof Uint8Array)||!raw.length||raw.length>MAX_BYTES)throw Error('Require non-empty WASM bytes up to 1 MiB.');
 const bytes=raw.slice(),report={sha256:sha256(bytes),bytes:bytes.length,structurallyCompatible:false,instantiated:false,inferenceVerified:false,
  maximumAllowedPages:MAX_MEMORY_PAGES,memory:null,startFunction:null,imports:[],exports:[],blockers:[]};
 try{
  // WebAssembly.Module validates/compiles, but does not execute a start
  // function or imported host function. No WebAssembly.Instance exists here.
  const compiled=new WebAssembly.Module(bytes);
  report.imports=WebAssembly.Module.imports(compiled);report.exports=WebAssembly.Module.exports(compiled);
  if(report.imports.some(i=>i.kind!=='function'||!ALLOWED_IMPORTS.has(i.module+'.'+i.name)))report.blockers.push('unreviewed-import');
  if(REQUIRED_EXPORTS.some(name=>!report.exports.some(e=>e.name===name&&e.kind===(name==='memory'?'memory':'function'))))report.blockers.push('missing-required-export');
  const {memory,start}=memoryAndStart(bytes);report.memory=memory;report.startFunction=start;
  if(start)report.blockers.push('implicit-start-function');
  if(memory.shared||memory.maximumPages===null||memory.minimumPages>memory.maximumPages||memory.maximumPages>MAX_MEMORY_PAGES)report.blockers.push('memory-not-bounded-to-256-MiB');
 }catch(error){report.blockers.push('invalid-or-unsupported-wasm:'+String(error.message).slice(0,200));}
 report.structurallyCompatible=!report.blockers.length;
 return report;
}
export function reviewPinnedRelease(bytes,name){
 const pin=Object.hasOwn(RELEASE_PINS,name)?RELEASE_PINS[name]:null;if(!pin)throw Error('Unknown pinned release binary.');
 const report=inspectWasm(bytes),verified=report.bytes===pin.bytes&&report.sha256===pin.sha256;
 return {...report,pinnedArtifactVerified:verified,eligibleForExecution:false,
  blockers:[...(verified?[]:['pinned-release-digest-or-size-mismatch']),...report.blockers,'actual-isolation-license-and-inference-not-verified']};
}
async function localBytes(path){
 // Read regular file only. No symlinks, routes, arbitrary import descriptors,
 // archive extraction, network lookups, or execution by this CLI.
 const {constants}=await import('node:fs');
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=await fd.stat();if(!stat.isFile()||stat.nlink!==1||stat.size<1||stat.size>MAX_BYTES)throw Error('Use a single materialized regular WASM file up to 1 MiB.');
  const bytes=Buffer.alloc(stat.size+1);let used=0;
  while(used<bytes.length){const {bytesRead}=await fd.read(bytes,used,bytes.length-used,used);if(!bytesRead)break;used+=bytesRead;}
  if(used!==stat.size)throw Error('File changed during read.');
  return bytes.subarray(0,used);
 }finally{await fd.close();}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const [mode,path]=process.argv.slice(2);
 if(!mode||!path||process.argv.length!==4||mode!=='--structural'&&!Object.hasOwn(RELEASE_PINS,mode)){
  console.error('Usage: node scripts/gap14-sprong-wasm-preflight.mjs <sprongmotion.wasm|sprongmotion-plain.wasm|--structural> <local.wasm>');process.exitCode=2;
 }else try{
  const bytes=await localBytes(path),result=mode==='--structural'?inspectWasm(bytes):reviewPinnedRelease(bytes,mode);
  console.log(JSON.stringify(result,null,2));process.exitCode=mode==='--structural'&&result.structurallyCompatible?0:1;
 }catch(error){console.error(String(error.message));process.exitCode=2;}
}
