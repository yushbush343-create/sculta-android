import test from 'node:test';
import assert from 'node:assert/strict';
import {editMesh} from '../app/src/main/assets/js/model-tools.mjs';
import {buildMeshTopology} from '../app/src/main/assets/js/mesh-edit-core.mjs';
import {pressureValue} from '../app/src/main/assets/js/sculpt-core.mjs';
import * as uv from '../app/src/main/assets/js/uv.mjs';
import {pattern,bake,capture} from '../app/src/main/assets/js/bake.mjs';
import {Mesh,PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
const grid=new PlaneGeometry(2,1,2,1);
const data={positions:grid.attributes.position.array,uv:grid.attributes.uv.array,indices:grid.index.array};
function edge(a,b,input=data){
  return buildMeshTopology(input.positions,input.indices).edges.findIndex(e=>[e.a,e.b].includes(a)&&[e.a,e.b].includes(b));
}
const run=(operation,ids,input=data)=>editMesh(input,{operation,ids,mode:'edge',fraction:.5});
test('quad ring crosses adjacent panels and can be cut again after buffer reload',()=>{
  const cut=run('ring',[edge(0,3)]);
  assert.equal(cut.indices.length,24);
  assert.equal(cut.uv.length,18);
  const next=run('ring',[edge(0,1,cut)],structuredClone(cut));
  assert.equal(next.indices.length,36);
  assert.throws(()=>run('ring',[edge(1,3)]));
});
test('slide and knife use connected edges without changing input',()=>{
  assert.equal(run('slide',[edge(0,3)]).positions[0],-.5);
  assert.equal(data.positions[0],-1);
  assert.equal(run('knife',[edge(0,3),edge(1,3),edge(1,4)]).positions.length,27);
  assert.throws(()=>run('knife',[edge(0,3),edge(2,5)]));
});
test('local refinement interpolates masks and shares edge splits',()=>{
  const out=run('refine',[0],{...data,mask:[0,0,0,1,1,1]});
  assert.equal(out.mask.length,9);
  assert.ok(out.mask.includes(.5));
  assert.equal(out.topology.faceCount,8);
  assert.throws(()=>run('refine',[]));
});
test('S pressure preserves finger strength',()=>{
  assert.equal(pressureValue('pen',.25,'smooth'),.15625);
  assert.equal(pressureValue('touch',.25,'smooth'),1);
});
test('normalize texel density across unequal islands',()=>{
  const coords=Float32Array.of(0,0,.5,0,0,.5,0,0,1,0,0,1);
  const g=new PlaneGeometry();
  const charts=[[0],[1]];
  const fixed=uv.balanceDensity(g,coords,charts,512);
  const d=uv.densities(g,fixed,charts);
  assert.ok(Math.abs(d[0]-d[1])<1e-5);
  assert.equal(uv.overlaps(fixed),0);
});
test('reject unsupported blend state',()=>{
  assert.throws(()=>uv.validatePaint({size:512,layers:[{blend:'copy'}],seams:[]}));
});
test('procedural branch mixing and a 1K normal bake',async()=>{
  const recipe={low:'#000000',high:'#ffffff',nodes:[{kind:'stripes',scale:2},{kind:'rings',scale:4},{kind:'mix',scale:16,source:0}]};
  assert.ok(new Set(pattern(recipe,32)).size>10);
  assert.throws(()=>pattern({...recipe,nodes:[{kind:'mix',scale:10,source:0}]},32));
  const mesh=new Mesh(new PlaneGeometry());
  const pixels=await bake(capture(mesh),mesh,1024,'normal');
  assert.deepEqual([...pixels.slice(0,4)],[128,128,255,255]);
});
import {generate} from '../app/src/main/assets/js/guided.mjs';
import {BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
test('retopology resolution is bounded and changes quad count',()=>{
  const box=new BoxGeometry();
  assert.equal(generate(box,1,undefined,6).faces.length,360);
  assert.throws(()=>generate(box,1,undefined,250));
});
test('adaptive refinement splits only long edges and respects the budget',()=>{
  const options={operation:'refine',ids:[0],minEdge:1.1};
  assert.equal(editMesh(data,options).positions.length,21);
  assert.throws(()=>editMesh(data,{...options,minEdge:3}),/longer/);
  const dense=new PlaneGeometry(1,1,200,100);
  assert.throws(()=>run('refine',[0],{positions:dense.attributes.position.array,indices:dense.index.array}),/40,000/);
});
test('supersampling is bounded and flat normals retain their orientation',async()=>{
  const mesh=new Mesh(new PlaneGeometry());
  const src=capture(mesh);
  await assert.rejects(bake(src,mesh,1024,'normal',()=>{},true),/512/);
  const p=await bake(src,mesh,32,'normal',()=>{},true);
  assert.deepEqual([...p.slice(0,4)],[128,128,255,255]);
  assert.equal(p.length,32*32*4);
});
