// CPU-only exact shrinkwrap comparison; excludes transfers, rendering, and native Android.
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {captureGuidedGeometry,generate} from '../app/src/main/assets/js/guided.mjs';
import {edit} from '../app/src/main/assets/js/retopo.mjs';
import {projectCageShrinkwrap} from '../app/src/main/assets/js/guided-quad-worker.mjs';

const action=process.argv.includes('--relax')?'relax':'wrap';
const surface=new T.SphereGeometry(1,112,96),source=captureGuidedGeometry(surface);
const cage=generate(new T.SphereGeometry(1,32,24),1,undefined,6);
cage.points=cage.points.map(p=>p.map(v=>v*1.04));
function reference(){
 const triangle=new T.Triangle(),point=new T.Vector3(),temp=new T.Vector3(),best=new T.Vector3();
 const {indices,positions}=source;
 return edit(cage,action,[],coords=>{
  point.fromArray(coords);
  let distance=Infinity;
  for(let i=0;i<indices.length;i+=3){
   triangle.a.fromArray(positions,indices[i]*3);
   triangle.b.fromArray(positions,indices[i+1]*3);
   triangle.c.fromArray(positions,indices[i+2]*3);
   const d=triangle.closestPointToPoint(point,temp).distanceToSquared(point);
   if(d<distance){distance=d;best.copy(temp);}
  }
  return best.toArray();
 });
}
const methods=[()=>({cage:reference()}),()=>projectCageShrinkwrap({...source,cage,ids:[],action})];
const times=[[],[]],results=[];
for(let i=-2;i<7;i++)for(const j of (i%2?[1,0]:[0,1])){
 const start=performance.now();
 results[j]=methods[j]();
 if(i>=0)times[j].push(performance.now()-start);
}
assert.deepEqual(results[0].cage,results[1].cage);
console.log(JSON.stringify({action,sourceTriangles:source.indices.length/3,points:cage.points.length,
 triangleChecks:[cage.points.length*source.indices.length/3,results[1].triangleChecks],
 medianMs:times.map(x=>x.sort((a,b)=>a-b)[3]),exact:true}));
