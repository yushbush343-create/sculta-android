// Main-thread capture only; excludes background topology, transport, and rendering.
import assert from 'node:assert/strict';
import {SphereGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {captureGuidedGeometry} from '../app/src/main/assets/js/guided.mjs';

const geometry=new SphereGeometry(1,112,96),position=geometry.attributes.position;
const legacy=()=>{
 const positions=new Float32Array(position.count*3),indices=Uint32Array.from(geometry.index.array);
 for(let i=0;i<position.count;i++){
  positions[3*i]=position.getX(i);positions[3*i+1]=position.getY(i);positions[3*i+2]=position.getZ(i);
 }
 return {positions,indices};
};
const methods=[legacy,()=>captureGuidedGeometry(geometry)],samples=[[],[]];
let result=[];
for(let k=0;k<20;k++)for(const i of (k%2?[1,0]:[0,1])){
 const start=performance.now();
 for(let n=0;n<15;n++)result[i]=methods[i]();
 if(k>=5)samples[i].push((performance.now()-start)/15);
}
assert.deepEqual(result[0].positions,result[1].positions);
assert.deepEqual(result[0].indices,Uint32Array.from(result[1].indices));
console.log(JSON.stringify({vertices:position.count,triangles:geometry.index.count/3,
 indexBytes:result.map(out=>out.indices.byteLength),
 transferBytes:result.map(out=>out.indices.byteLength+out.positions.byteLength),
 medianCaptureMs:samples.map(values=>values.sort((a,b)=>a-b)[7]),exact:true}));
