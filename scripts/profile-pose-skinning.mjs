// CPU-only comparison of 24 rig diagnostics, including pose geometry checks.
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';

const g=new T.PlaneGeometry(2,2,120,120),n=g.attributes.position.count;
const bones=Array.from({length:17},(_,i)=>{
 const b=new T.Bone();b.position.x=i*.08-.64;return b;
});
g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Uint16Array.from({length:n*4},(_,i)=>(Math.floor(i/4/80)+i%4)%17),4));
g.setAttribute('skinWeight',new T.Float32BufferAttribute(Float32Array.from({length:n*4},(_,i)=>[.55,.25,.15,.05][i%4]),4));
g.morphTargetsRelative=true;
g.morphAttributes.position=[new T.Float32BufferAttribute(Float32Array.from({length:n*3},(_,i)=>(i%19)*.0003),3)];
const mesh=new T.SkinnedMesh(g);
mesh.add(...bones);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton(bones));
const stock=mesh.getVertexPosition;
mesh.getVertexPosition=function(...args){return stock.apply(this,args);};
const reference=prepareSkinnedPoseInspection(mesh);
delete mesh.getVertexPosition;
const optimized=prepareSkinnedPoseInspection(mesh);
function pose(frame){
 mesh.morphTargetInfluences[0]=(frame/23)*.7;
 bones.forEach((b,i)=>{b.rotation.z=Math.sin(frame*.15+i*.1)*.24;b.scale.y=1+.1*Math.sin(frame*.08+i*.12);});
}
for(const frame of [0,9,23]){
 pose(frame);
 assert.deepEqual(optimized(true,true),reference(true,true));
}
const methods=[reference,optimized],samples=[[],[]];
for(let trial=-2;trial<7;trial++)for(const i of (trial%2?[1,0]:[0,1])){
 const start=performance.now();
 for(let frame=0;frame<24;frame++){pose(frame);methods[i](false,true);}
 if(trial>=0)samples[i].push(performance.now()-start);
}
console.log(JSON.stringify({vertices:n,triangles:g.index.count/3,bones:bones.length,poses:24,
 medianMs:samples.map(r=>r.sort((a,b)=>a-b)[3]),exact:true}));
