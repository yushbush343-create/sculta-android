// Bounded cloud CPU proxy; excludes render preparation, WebView and Android.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {tessellateSculptRegion} from '../app/src/main/assets/js/sculpt-dyntopo.mjs';

const commit=process.argv[2];
let Baseline;
if(commit){
 const file='app/src/main/assets/js/sculpt-dyntopo.mjs',url=new URL('../'+file,import.meta.url);
 const source=execFileSync('git',['show',commit+':'+file],{encoding:'utf8'})
  .replace(/from '(\.\/[a-z.-]+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
 Baseline=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).tessellateSculptRegion;
}

const g=new T.PlaneGeometry(2,2,96,96);
const mesh={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array)};
const single={center:[.7,0,0],radius:.15,targetLength:.01,maxOperations:4};
const jobs=[single,{...single,centers:Array.from({length:8},(_,i)=>[-.7+i*.2,0,0])}];
if(Baseline){
 for(const options of jobs){
  const timings=[[],[]],tests=[Baseline,tessellateSculptRegion],results=[];
  for(let i=-3;i<11;i++)for(const k of (i%2?[1,0]:[0,1])){
   const start=performance.now();results[k]=tests[k](mesh,options);
   if(i>=0)timings[k].push(performance.now()-start);
  }
  assert.deepEqual(results[0],results[1]);
  console.log(JSON.stringify({samples:options.centers?.length??1,vertices:g.attributes.position.count,
   medianMs:timings.map(a=>+a.sort((x,y)=>x-y)[5].toFixed(3)),exact:true}));
 }
 process.exit(0);
}
for(let i=0;i<5;i++)for(const options of jobs)tessellateSculptRegion(mesh,options);
const timed=[[],[]],last=[];
for(let i=0;i<11;i++)for(const n of (i%2?[1,0]:[0,1])){
 const start=performance.now();
 last[n]=tessellateSculptRegion(mesh,jobs[n]);
 timed[n].push(performance.now()-start);
}
console.log(JSON.stringify({vertices:g.attributes.position.count,fixtures:last.map((result,i)=>({
 samples:jobs[i].centers?.length??1,medianMs:timed[i].sort((a,b)=>a-b)[5],
 operations:result.operations,candidateEdgesExamined:result.candidateEdgesExamined,
 candidateDistanceChecks:result.candidateDistanceChecks,connectivityBuilds:result.connectivityBuilds
}))}));
