// Desktop-only memory and time of long sequences at the documented limits. Not a phone measurement.
// node --expose-gc scripts/gap6-cinema-memory.mjs
import * as C from '../app/src/main/assets/js/cinematic.mjs';
import {cameraGlb,soundtrack} from '../app/src/main/assets/js/cinematic-export.mjs';
import {createRig,sampleRigPose,trackCacheSize} from '../app/src/main/assets/js/rigging-core.mjs';

if(!globalThis.gc) throw Error('Run with node --expose-gc.');
globalThis.FileReader??=class{readAsArrayBuffer(blob){blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();});}};
const MB=n=>+(n/1048576).toFixed(1);
const used=()=>{gc();gc();const m=process.memoryUsage();return m.heapUsed+m.arrayBuffers;};
// Retained: growth while the result is still held (every result is kept to the end). Time includes no collection.
const held=[];
async function measure(label,make){
  const before=used(),start=performance.now(),result=await make(),ms=Math.round(performance.now()-start);
  held.push(result);
  console.log(JSON.stringify({label,ms,retainedMB:MB(used()-before)}));
  return result;
}
const key=(time,x)=>({time,position:[x,1,5],target:[0,1,0],focal:35,focus:null,ease:'inout'});
const input={...C.empty(),duration:600,fps:60,
  cameras:Array.from({length:16},(_,c)=>({id:'cam'+(c+1),keys:Array.from({length:256},(_,i)=>key(i*600/256,Math.sin(i+c)))})),
  shots:Array.from({length:64},(_,i)=>({camera:'cam'+(i%16+1),start:i*9}))};

const sequence=await measure('sequence: 16 cameras x 256 keys',()=>C.normalize(input));
await measure('32 undo steps of it',()=>Array.from({length:32},()=>C.normalize(input)));
const baked=await measure('camera bake: 600 s at 60 fps',()=>C.bake(sequence));
const json=await measure('camera bake as JSON bytes',()=>new TextEncoder().encode(JSON.stringify(baked)));
console.log(JSON.stringify({label:'bake file',frames:baked.frames.length,fileMB:MB(json.length)}));
const glb=await measure('camera GLB: 600 s at 60 fps',()=>cameraGlb(sequence));
console.log(JSON.stringify({label:'GLB file',fileMB:MB(glb.bytes.length)}));
const second=new Float32Array(48000*120);
await measure('render soundtrack: 240 frames at 12 fps from 2 min stereo',()=>
  soundtrack({audio:{offset:0}},{rate:48000,channels:[second,second]},240,12));

const rest={position:[0,.02,0],quaternion:[0,0,0,1],scale:[1,1,1]};
for(const [bones,keys] of [[24,300],[24,5000],[64,5000]]){
  const rig=createRig(Array.from({length:bones},(_,i)=>({id:'b'+i,parentId:i?'b'+(i-1):null,restTransform:rest})));
  const tracks=rig.bones.map(b=>({objectId:b.id,keyframes:Array.from({length:keys},(_,k)=>({time:k/30,transform:rest}))}));
  await measure(`compiled pose cache: ${bones} bones x ${keys} keys`,()=>{sampleRigPose(rig,tracks,0);return tracks;});
  const start=performance.now();
  for(let f=1;f<=30;f++) sampleRigPose(rig,tracks,f/30);
  console.log(JSON.stringify({label:'sampling',bones,keys,msPerFrame:+((performance.now()-start)/30).toFixed(3),cache:trackCacheSize()}));
}
console.log(process.version,process.platform,process.arch);
