// Same-process A/B for topology output packing, not an Android or GPU benchmark.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as current from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';

const reference=process.argv[2];
if(!reference)throw Error('Usage: node scripts/profile-adaptive-pack.mjs <baseline commit>');
const file='app/src/main/assets/js/sculpt-dyntopo.mjs';
const url=new URL('../'+file,import.meta.url);
const baselineSource=execFileSync('git',['show',reference+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[a-z.-]+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(baselineSource).toString('base64'));
const divisions=140,g=new T.PlaneGeometry(2,2,divisions,divisions),n=g.attributes.position.count;
const mesh={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),
 mask:Float32Array.from({length:n},(_,i)=>i%31===0?.3:0),
 uv:g.attributes.uv.array,uv1:Float32Array.from(g.attributes.uv.array,(p,i)=>i%2?p:1-p),
 colors:Float32Array.from({length:n*4},(_,i)=>(i%33)/32),
 faceIds:Uint8Array.from({length:g.index.count/3},(_,i)=>i<g.index.count/6?17:31),
 materialIds:Uint8Array.from({length:g.index.count/3},(_,i)=>Math.floor(i/2)%divisions<divisions/2?2:5)};
const fixtures=[
 {kind:'four splits',targetLength:.007,offsets:[[20,20],[45,45],[76,76],[96,96]]},
 {kind:'four collapses',targetLength:.06,offsets:[[20,20],[45,45],[76,76],[96,96]]}
];
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
for(const {kind,targetLength,offsets} of fixtures){
 const options={center:[.1,.1,0],radius:.18,targetLength,maxOperations:4};
 const make=({SculptStableFaces})=>{
  const working=new SculptStableFaces(mesh);
  for(const [x,y] of offsets){
   const a=y*(divisions+1)+x;
   if(targetLength<.01)working.split(a,a+1);
   else working.collapse(a,a+1);
  }
  return working;
 };
 const modules=[baseline,current],working=modules.map(make);
 const packed=working.map(t=>t.current()),jobs=modules.map(m=>m.tessellateSculptRegion(mesh,options));
 assert.deepEqual(packed[0],packed[1]);
 assert.deepEqual(jobs[0],jobs[1]);
 assert.equal(jobs[0].operations,4);
 assert.equal(Math.abs(jobs[0].mesh.positions.length/3-n),4);
 const packTimes=[[],[]],jobTimes=[[],[]];
 for(let i=-6;i<31;i++)for(const k of (i%2?[1,0]:[0,1])){
  const start=performance.now();
  const value=working[k].current(),t1=performance.now();
  assert.equal(value.positions.length,packed[k].positions.length);
  if(i>=0)packTimes[k].push(t1-start);
  if(i>=11)continue;
  const before=performance.now();
  const job=modules[k].tessellateSculptRegion(mesh,options),after=performance.now();
  assert.equal(job.operations,4);
  if(i>=0)jobTimes[k].push(after-before);
 }
 console.log(JSON.stringify({kind,vertices:n,triangles:mesh.indices.length/3,
  packMedianMs:packTimes.map(median),fullJobMedianMs:jobTimes.map(median),exact:true}));
}
