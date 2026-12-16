// Cloud CPU proxy for a local split with full adjacency and normal rebuild.
// Excludes picking, rendering, UV/mask transfer and undo costs.
import {readFile} from 'node:fs/promises';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadSculta} from '../app/src/main/assets/engine/sculta-edge.mjs';
import {runRemesh} from '../app/src/main/assets/js/remesh-core.mjs';
import {editMesh} from '../app/src/main/assets/js/model-tools.mjs';
import {buildMeshTopology} from '../app/src/main/assets/js/mesh-edit-core.mjs';

const engine=await loadSculta(new Response(await readFile(new URL('../app/src/main/assets/engine/sculta.wasm',import.meta.url))));
function measure(task,n) {
  task();
  const times=[];
  for(let i=0;i<n;i++) {
    const start=performance.now();
    task();
    times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  return {medianMs:+times[Math.floor(n/2)].toFixed(2),maxMs:+times.at(-1).toFixed(2)};
}
const box=new T.BoxGeometry(2,2,2);
const parts=[{positions:box.attributes.position.array,indices:box.index.array}];
for(const resolution of [16,24,40]) {
  const voxel=()=>runRemesh(engine,parts,resolution,40000);
  const mesh=voxel();
  const topology=buildMeshTopology(mesh.positions,mesh.indices);
  const longest=topology.edges.reduce((best,e,i)=>{
    const distance=new T.Vector3().fromArray(mesh.positions,3*e.a).distanceTo(new T.Vector3().fromArray(mesh.positions,3*e.b));
    return distance>best.distance?{i,distance}:best;
  },{distance:0});
  const ids=topology.faceEdges[topology.edges[longest.i].faces[0]].filter(i=>i!==longest.i);
  const split=()=>{
    const result=editMesh(mesh,{operation:'knife',ids});
    const g=new T.BufferGeometry();
    g.setIndex(new T.BufferAttribute(result.indices,1));
    g.setAttribute('position',new T.BufferAttribute(result.positions,3));
    g.computeVertexNormals();
    g.dispose();
  };
  console.log(JSON.stringify({resolution,triangles:mesh.indices.length/3,voxel:measure(voxel,5),localSplit:measure(split,11)}));
}
