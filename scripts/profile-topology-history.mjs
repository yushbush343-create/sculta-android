// CPU-only: compare adaptive history checks and reconstruction, not rendering.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as current from '../app/src/main/assets/js/sculpt-dyntopo.mjs';

const commit=process.argv[2]??'4248261',file='app/src/main/assets/js/sculpt-dyntopo.mjs';
const url=new URL('../'+file,import.meta.url);
const source=execFileSync('git',['show',commit+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[a-z.-]+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const old=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
for(const segments of [96,140]){
 const g=new PlaneGeometry(2,2,segments,segments),positions=g.attributes.position.array,n=positions.length/3;
 const uv=g.attributes.uv.array;
 const before={positions,indices:Uint32Array.from(g.index.array),uv,
  uv1:Float32Array.from(uv,v=>.125+.75*v),mask:Float32Array.from({length:n},(_,i)=>i%7===0?.125:0),
  colors:Float32Array.from({length:n*4},(_,i)=>.125+(i%7)/16),
  faceIds:new Uint8Array(g.index.count/3).fill(4),materialIds:new Uint8Array(g.index.count/3)};
 const result=current.tessellateSculptRegion(before,{center:[.4,0,0],radius:.22,targetLength:.013,maxOperations:4});
 assert.equal(result.operations,4);
 const after=result.mesh,modules=[old,current],samples=modules.map(()=>[[],[],[]]);
 let retained;
 for(let i=-10;i<51;i++)for(const k of (i%2?[1,0]:[0,1])){
  const start=performance.now(),delta=modules[k].createSculptTopologyDelta(before,after),built=performance.now();
  const undo=modules[k].applySculptTopologyDelta(after,delta,'before'),restored=performance.now();
  const redo=modules[k].applySculptTopologyDelta(undo,delta,'after'),end=performance.now();
  if(i===0){assert.deepEqual(undo,before);assert.deepEqual(redo,after);}
  if(i>=0){samples[k][0].push(built-start);samples[k][1].push(restored-built);samples[k][2].push(end-restored);}
  retained=delta.reduce((bytes,[,field])=>bytes+field.runs.reduce((sum,run)=>sum+run.before.byteLength+run.after.byteLength,0),0);
 }
 const medianMs=samples.map(v=>v.map(a=>+a.sort((x,y)=>x-y)[25].toFixed(3)));
 console.log(JSON.stringify({vertices:n,triangles:g.index.count/3,retainedPayloadBytes:retained,medianMs,exact:true}));
}
