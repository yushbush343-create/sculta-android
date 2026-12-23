// Time the geometry diagnostics stage, without rendering or skinning.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {preparePoseGeometry} from '../app/src/main/assets/js/character.mjs';
const ref=process.argv[2];
if(!ref)throw Error('Usage: node tests/pose-geometry-bench.mjs REFERENCE_GIT_REV');
const source=new URL('../app/src/main/assets/js/character.mjs',import.meta.url);
const old=execFileSync('git',['show',ref+':app/src/main/assets/js/character.mjs'],{encoding:'utf8'})
 .replace(/from '(\.[^']+)'/g,(_,dep)=>"from '"+new URL(dep,source).href+"'");
const {measurePoseGeometry}=await import('data:text/javascript;base64,'+Buffer.from(old).toString('base64'));
const segments=120,n=segments+1,count=n*n,rest=new Float64Array(count*3),indices=new Uint32Array(segments*segments*6);
for(let j=0;j<n;j++)for(let i=0;i<n;i++){
 const id=j*n+i;
 rest[3*id]=i/segments;rest[3*id+1]=j/segments;rest[3*id+2]=Math.sin(i*.03)*.08;
 if(i<segments&&j<segments)indices.set([id,id+1,id+n,id+1,id+n+1,id+n],6*(j*segments+i));
}
const poses=Array.from({length:24},(_,f)=>Float64Array.from(rest,(value,i)=>i%3===0&&value>.55?
 value+.5*Math.sin(f*.23):i%3===1&&value<.2?value-f*.008:value));
const before=()=>poses.map(p=>measurePoseGeometry(rest,p,indices));
const after=()=>{const measure=preparePoseGeometry(rest,indices);return poses.map(measure);};
assert.deepEqual(after(),before());
for(let i=0;i<2;i++){before();after();}
const times=[[],[]];
for(let i=0;i<8;i++)for(const j of [i%2,1-i%2]){
 const start=performance.now();[before,after][j]();times[j].push(performance.now()-start);
}
console.log(JSON.stringify({vertices:count,triangles:indices.length/3,poses:poses.length,
 beforeAfterMs:times.map(a=>+(a.sort((x,y)=>x-y).slice(3,5).reduce((x,y)=>x+y)/2).toFixed(2))}));
