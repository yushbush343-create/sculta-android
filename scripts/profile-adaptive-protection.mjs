// Isolates validation of an already completed topology job on desktop CPU.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as current from '../app/src/main/assets/js/sculpt-topology-worker.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
const ref=process.argv[2],divisions=Number(process.argv[3]??140);
if(!ref||!Number.isInteger(divisions)||divisions<4||divisions>140)
  throw Error('Usage: node scripts/profile-adaptive-protection.mjs <baseline commit> [4..140]');
const file='app/src/main/assets/js/sculpt-topology-worker.mjs',url=new URL('../'+file,import.meta.url);
const refSource=execFileSync('git',['show',ref+':'+file],{encoding:'utf8'})
  .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(refSource).toString('base64'));
const g=new T.PlaneGeometry(2,2,divisions,divisions),count=g.attributes.position.count;
const positions=g.attributes.position.array,indices=Uint32Array.from(g.index.array),uv=g.attributes.uv.array;
const faceIds=Uint8Array.from({length:indices.length/3},(_,i)=>
  positions[indices[i*3]*3]+positions[indices[i*3+1]*3]+positions[indices[i*3+2]*3]<0?1:2);
const input={positions,indices,faceIds,uv,uv1:Float32Array.from(uv,(v,i)=>i%2?v:1-v),
  colors:Float32Array.from({length:count*4},(_,i)=>(i%33)/32),
  mask:Float32Array.from({length:count},(_,i)=>i%41===0?.25:0),
  materialIds:faceIds.map((tag,i)=>tag*2+i%2)};
const options={center:[.64,.13,0],radius:.17,targetLength:.006,maxOperations:4,protectedFaceIds:[1]};
const output=current.runTopologyJob({mesh:input,options});
assert.equal(output.operations,4);
const samples=[[],[]];
for(let i=-5;i<29;i++)for(const k of i%2?[1,0]:[0,1]){
  const start=performance.now();
  [baseline,current][k].validateTopologyWorkerResult(output,input,options);
  if(i>=0)samples[k].push(performance.now()-start);
}
const sorted=samples.map(t=>t.sort((a,b)=>a-b));
console.log(JSON.stringify({vertices:count,protectedTriangles:faceIds.filter(v=>v===1).length,
  medianMs:sorted.map(t=>t[14]),p90Ms:sorted.map(t=>t[26])}));
