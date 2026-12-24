import test from 'node:test';
import assert from 'node:assert/strict';
import * as reconstruction from '../app/src/main/assets/js/ai-reconstruct.mjs';
const host = {project:()=> 'test',jobs:{},view:()=>null};

test('calibrated image job validates exact direction, dimension and consent before submission',()=>{
  assert.equal(typeof reconstruction.reconstructionRequest,'function');
  const refs = [{direction:'front',file:'front'}];
  const files = {front:'a'.repeat(64)};
  const request = reconstruction.reconstructionRequest(
    {views:refs,bounds:[2,3,4],resolution:32,seed:13,files,consent:true,project:'test',idempotencyKey:'req1'});
  assert.equal(request.operation,'image-to-3d');
  assert.equal(request.provider,'local-visual-hull');
  assert.deepEqual(request.input.bounds,[2,3,4]);
  assert.throws(()=>reconstruction.reconstructionRequest({...request,views:refs,bounds:[2,3,4],resolution:32,consent:false}),/consent/i);
});

test('two unique valid cameras become a multiview request; repeated directions are rejected',()=>{
  const args = {views:[{direction:'front',file:'front'},{direction:'right',file:'right'}],bounds:[1,2,3],resolution:24,seed:0,files:{front:'a'.repeat(64),right:'b'.repeat(64)},consent:true,project:'test',idempotencyKey:'r'};
  assert.equal(reconstruction.reconstructionRequest(args).operation,'multiview-to-3d');
  assert.throws(()=>reconstruction.reconstructionRequest({...args,views:[args.views[0],args.views[0]]}),/direction|duplicate/i);
  assert.throws(()=>reconstruction.reconstructionRequest({...args,views:[{direction:'top',file:'missing'}]}),/file/i);
  assert.throws(()=>reconstruction.reconstructionRequest({...args,bounds:[0,2,3]}),/dimension/i);
});
test('MCP diagnosis reads selected real geometry and repair copy requests permission before insert',async()=>{
  const T=await import('three');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));
  g.setIndex([0,1,2,0,1,2,0,2,3]);
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
  const h={view:()=>({selectedObject:mesh}),insertMesh(){assert.fail('Must not insert if permission denied');}};
  const diag=reconstruction.tools.find(t=>t.name==='ai_mesh_diagnose');
  const repair=reconstruction.tools.find(t=>t.name==='ai_mesh_repair_copy');
  assert.equal((await diag.run(h,{})).duplicateTriangles,1);
  await assert.rejects(()=>repair.run(h,{},()=>{throw Error('Denied');}),/Denied/);
  assert.equal(g.index.count,9);
});
test('visual-hull UV bake delegates real native atlas and reads selected geometry without mutating before grant',async()=>{
  const T=await import('three');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  g.setAttribute('color',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1],3));
  g.setIndex([0,1,2]);
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true}));
  const view={modelRoot:new T.Group(),selectedObject:mesh,componentMode:'object',swapSurfaces(){assert.fail('Denied bake must not modify geometry');}};
  view.modelRoot.add(mesh);
  const tool=reconstruction.tools.find(t=>t.name==='ai_reconstruct_bake_uv');
  await assert.rejects(()=>tool.run({view:()=>view},{size:512},()=>{throw Error('Denied');}),/Denied/);
  assert.equal(mesh.geometry.attributes.uv,undefined);
});
test('native paired quad copy supports planar source and guards permissions',async()=>{
  const T=await import('three');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));
  g.setIndex([0,1,2,0,2,3]);
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
  const view={modelRoot:new T.Group(),selectedObject:mesh,componentMode:'object',makePairedSurface(){assert.fail('Do not create copy before grant');}};
  view.modelRoot.add(mesh);
  const tool=reconstruction.tools.find(t=>t.name==='ai_reconstruct_quad_copy');
  await assert.rejects(()=>tool.run({view:()=>view},{},()=>{throw Error('Denied');}),/Denied/);
  assert.equal(g.index.count,6);
});
test('confidence diagnostic requires finite per-vertex observed fractions and paints uncertain geometry red',()=>{
  const d={positions:[0,0,0,1,0,0,0,1,0]};
  assert.equal(typeof reconstruction.confidenceColors,'function');
  const c=reconstruction.confidenceColors(d,{version:1,observedVertexFraction:[0,.5,1]});
  assert.deepEqual(c.slice(0,3),[1,.08,.05]);assert.ok(c[7]>c[1]);
  assert.throws(()=>reconstruction.confidenceColors(d,{version:1,observedVertexFraction:[0,1]}),/confidence/i);
  assert.throws(()=>reconstruction.confidenceColors(d,{version:1,observedVertexFraction:[0,NaN,1]}),/confidence/i);
});
test('hole repair tool requires explicit confirmation and calls grant before insertion',async()=>{
 const T=await import('three');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],3));
 g.setIndex([0,2,1,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]);
 const m=new T.Mesh(g,new T.MeshStandardMaterial());const root=new T.Group();root.add(m);
 const v={selectedObject:m,modelRoot:root,componentMode:'object',placeRetopoCopy(){}};
 const h={view:()=>v,project:()=> 'project',insertMesh(){assert.fail('Must not insert when denied');}};
 const tool=reconstruction.tools.find(t=>t.name==='ai_mesh_fill_hole_copy');
 await assert.rejects(()=>tool.run(h,{confirmHole:false},()=>{}),/confirm/i);
 await assert.rejects(()=>tool.run(h,{confirmHole:true},()=>{throw Error('Denied');}),/Denied/);
 assert.equal(g.index.count,30);
});
test('frame calibration option is validated in job schema and incompatible with learned provider',()=>{
 const args={views:[{direction:'front',file:'front',calibration:'color-frame'}],bounds:[1,2,3],resolution:32,seed:0,files:{front:'a'.repeat(64)},consent:true,project:'test',idempotencyKey:'r'};
 assert.equal(reconstruction.reconstructionRequest(args).input.views[0].calibration,'color-frame');
 assert.throws(()=>reconstruction.reconstructionRequest({...args,views:[{direction:'front',file:'front',calibration:'arbitrary'}]}),/calibration/i);
 assert.throws(()=>reconstruction.reconstructionRequest({...args,provider:'triposr'}),/calibration/i);
 assert.equal(reconstruction.reconstructionRequest({...args,provider:'triposr',views:[{direction:'front',file:'front'}]}).provider,'triposr');
});
test('LOD tool permission check precedes editor insertion',async()=>{
 const T=await import('three'),g=new T.PlaneGeometry(1,1,16,16);
 const m=new T.Mesh(g,new T.MeshStandardMaterial());const root=new T.Group();root.add(m);
 const v={modelRoot:root,selectedObject:m,componentMode:'object',placeRetopoCopy(){assert.fail('must not place denied copy');}};
 const h={view:()=>v,project:()=> 'test',insertMesh(){assert.fail('must not insert denied copy');}};
 const tool=reconstruction.tools.find(t=>t.name==='ai_mesh_lod_copy');
 await assert.rejects(()=>tool.run(h,{ratio:.5,maxError:.01},()=>{throw Error('Denied');}),/Denied/);
 assert.equal(g.index.count,1536);
});

test('winding and cap copies reject attributes changed or added during grant',async()=>{
 const T=await import('three');
 const root=new T.Group();
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],3));
 const capIndices=[0,2,1,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];
 geometry.setIndex(capIndices);
 geometry.setAttribute('color',new T.Float32BufferAttribute(Array(24).fill(.8),3));
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());root.add(mesh);
 const v={modelRoot:root,selectedObject:mesh,componentMode:'object',placeRetopoCopy(){assert.fail('stale copy must not be placed');}};
 const h={view:()=>v,project:()=> 'test',insertMesh(){assert.fail('stale copy must not be inserted');}};
 const cap=reconstruction.tools.find(t=>t.name==='ai_mesh_fill_hole_copy');
 await assert.rejects(()=>cap.run(h,{confirmHole:true},()=>geometry.attributes.color.setX(0,.2)),/attributes changed/i);
 await assert.rejects(()=>cap.run(h,{confirmHole:true},()=>geometry.setAttribute('uv',new T.Float32BufferAttribute(Array(16).fill(.2),2))),/attributes changed/i);
 geometry.deleteAttribute('uv');
 geometry.setIndex([0,1,2,...capIndices.slice(3),4,5,6,4,6,7]);
 geometry.setAttribute('uv',new T.Float32BufferAttribute(Array(16).fill(.5),2));
 const winding=reconstruction.tools.find(t=>t.name==='ai_mesh_winding_copy');
 await assert.rejects(()=>winding.run(h,{},()=>geometry.attributes.uv.setX(0,.7)),/attributes changed/i);
 assert.equal(geometry.index.count,36);
});
