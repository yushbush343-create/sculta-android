// Same-process desktop CPU comparison: mask sampling only, no raycast or GL.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';
import * as current from '../app/src/main/assets/js/sculpt-core.mjs';

const reference=process.argv[2],file='app/src/main/assets/js/sculpt-core.mjs';
if(!reference)throw Error('Usage: node scripts/profile-mask-brush.mjs BASELINE');
const url=new URL('../'+file,import.meta.url);
const source=execFileSync('git',['show',reference+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const g=new T.PlaneGeometry(2,2,160,160),positions=g.attributes.position.array;
const maskCount=g.attributes.position.count,radius=.071,index=new SculptSpatialIndex(positions,radius);
let queries=0;
const spatialIndex={positions,query(...args){queries++;return index.query(...args);}};
const run=method=>{
 queries=0;
 const mask=new Float32Array(maskCount),stroke=method.beginSculptStroke('bench');
 for(let i=0;i<100;i++){
  const k=6+i*111,center=[positions[k*3],positions[k*3+1],0];
  method.applySculptMaskSample({mask,stroke,positions,radius,center,spatialIndex,face:{a:k,b:k+1,c:k+161}});
 }
 return {mask,queries};
};
const before=run(baseline),after=run(current);
assert.deepEqual(before.mask,after.mask);
for(let i=0;i<4;i++){run(baseline);run(current);}
const samples=[[],[]];
for(let i=0;i<15;i++)for(const k of i%2?[1,0]:[0,1]){
 const start=performance.now();
 run([baseline,current][k]);
 samples[k].push(performance.now()-start);
}
console.log(JSON.stringify({vertices:maskCount,dabs:100,queries:[before.queries,after.queries],
 medianMs:samples.map(a=>a.sort((x,y)=>x-y)[7]),exact:true}));
