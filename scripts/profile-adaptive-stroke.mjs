// Bounded cloud CPU proxy; excludes render preparation, WebView and Android.
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {tessellateSculptRegion} from '../app/src/main/assets/js/sculpt-dyntopo.mjs';

const g=new T.PlaneGeometry(2,2,96,96);
const mesh={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array)};
const single={center:[.7,0,0],radius:.15,targetLength:.01,maxOperations:4};
const jobs=[single,{...single,centers:Array.from({length:8},(_,i)=>[-.7+i*.2,0,0])}];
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
