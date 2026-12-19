// Matched browser-kernel CPU work, excluding WebGL and picking.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';
import * as current from '../app/src/main/assets/js/sculpt-core.mjs';
const ref=process.argv[2],file='app/src/main/assets/js/sculpt-core.mjs';
if(!ref)throw Error('Usage: node scripts/profile-protected-sculpt.mjs BASELINE');
const url=new URL('../'+file,import.meta.url),source=execFileSync('git',['show',ref+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const n=450, count=n*n, positions=new Float32Array(count*3);
const mask=Float32Array.from({length:count},(_,i)=>i%n<n/3?1:(i%8)*.09);
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const i=(y*n+x)*3;
 positions[i]=2*x/(n-1)-1;positions[i+1]=2*y/(n-1)-1;
}
const radius=.06;
const run=(module,prepared)=>{
 const p=positions.slice(),grid=new SculptSpatialIndex(p,radius),stroke=module.beginSculptStroke('wide');
 let checks=0;
 const localMask=prepared?mask.slice():mask;
 Object.defineProperty(localMask,'some',{configurable:true,value(fn){checks++;return Float32Array.prototype.some.call(this,fn);}});
 const start=performance.now();
 if(prepared)module.prepareStrokeProtection(stroke,localMask,count);
 for(let i=0;i<80;i++)module.applySculptBrushSample({positions:p,stroke,center:[-.45+i*.012,.065,0],
    normal:[0,0,1],radius,vertexMask:localMask,spatialIndex:grid,strength:.35});
 delete localMask.some;
 return {positions:p,checks,ms:performance.now()-start};
};
const old=run(baseline,false),next=run(current,true);
assert.deepEqual(old.positions,next.positions);
assert.deepEqual([old.checks,next.checks],[80,1]);
const samples=[[],[]];
for(let i=0;i<9;i++)for(const j of i%2?[1,0]:[0,1])samples[j].push(run([baseline,current][j],!!j).ms);
console.log(JSON.stringify({vertices:count,dabs:80,checks:[old.checks,next.checks],
 exact:true,medianMs:samples.map(a=>a.sort((a,b)=>a-b)[4])}));
