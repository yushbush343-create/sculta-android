// Run with prepared vendor assets. Measures generation separately from binding and rendering.
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildSculptConnectivity} from "../app/src/main/assets/js/sculpt-connectivity.mjs";
import {closedShellSignature} from '../app/src/main/assets/js/sparse-adaptive-density.mjs';

for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
 const spec={bodyType,detailHands:true,hair:{seed:42,strands:64}};
 const first=createCharacter(spec),body=first.meshes[0],times=[];
 for(let i=0;i<7;i++){
  const start=performance.now(),next=createCharacter(spec);
  times.push(performance.now()-start);
  assert.deepEqual(next.meshes,first.meshes);
 }
 const {boundaryCount}=buildSculptConnectivity(body.positions,body.indices);
 const base=createCharacter({...spec,facialDetails:false}).meshes[0];
 const signature=closedShellSignature(base.positions,base.indices);
 assert.equal(signature,"2:1");
 const file=saveCharacter(animateCharacter(rigCharacter(first)));
 const restored=openCharacter(file).meshes[0];
 assert.deepEqual(restored.positions,body.positions);
 assert.deepEqual(restored.indices,body.indices);
 const arrays=first.meshes.flatMap(mesh=>Object.values(mesh).filter(ArrayBuffer.isView));
 const bytes=[...new Set(arrays.map(a=>a.buffer))].reduce((n,b)=>n+b.byteLength,0);
 console.log(JSON.stringify({bodyType,vertices:body.positions.length/3,triangles:body.indices.length/3,
  baseSignature:signature,detailBoundaryEdges:boundaryCount,meshArrayBytes:bytes,medianMs:+times.sort((a,b)=>a-b)[3].toFixed(2)}));
}
