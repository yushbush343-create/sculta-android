import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

function fixture() {
  const first=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
  const second=new T.Mesh(first.geometry,first.material);
  const modelRoot=new T.Group();
  modelRoot.add(first,second);
  const view=Object.assign(Object.create(ScultaViewport.prototype),{
    modelRoot,selectedObject:first,componentMode:'object',editHistory:[],retiredMaterials:new Set(),
    describeEditState(){},onEditChange(){}
  });
  return {view,first,second};
}
test('an edit on one mesh must not modify a shared material on another',()=>{
  const {view,first,second}=fixture();
  view.updateMaterial({color:'#112233'});
  assert.equal(first.material.color.getHexString(),'112233');
  assert.equal(second.material.color.getHexString(),'ffffff');
});
test('clearing normal slot keeps paint and other mesh intact',()=>{
  const {view,first,second}=fixture();
  const paint=first.material.map=new T.Texture();
  first.material.normalMap=new T.Texture();
  view.clearMaterialTexture('normalMap');
  assert.equal(first.material.map,paint);
  assert.equal(first.material.normalMap,null);
  assert.ok(second.material.normalMap);
});
import {environment,renderPreview,Studio} from '../app/src/main/assets/js/studio.mjs';
test('preview restores actual materials even after a render error',()=>{
 const {view,first,second}=fixture();
 const material=first.material,clay=new T.MeshMatcapMaterial();
 view.renderer={render(){assert.equal(first.material,clay);throw Error('failure')}};
 assert.throws(()=>renderPreview(view,clay),/failure/);
 assert.equal(first.material,material);
 assert.equal(second.material,material);
});
test('material display lends reflections to metals only and restores authored materials',()=>{
 const {view,first,second}=fixture();
 second.material=new T.MeshStandardMaterial({metalness:0});
 first.material.metalness=1;
 first.material.envMapIntensity=.7;
 const own=new T.Texture(),custom=new T.Mesh(first.geometry,new T.MeshStandardMaterial({metalness:1,envMap:own}));
 const shared=new T.Mesh(first.geometry,[first.material,new T.MeshBasicMaterial()]);
 view.modelRoot.add(custom,shared);
 const env=new T.Texture(),studio={view,env,options:{mode:'material'}};
 const seen=()=>[first.material.envMap,second.material.envMap,custom.material.envMap];
 const draw=()=>Studio.prototype.reflect.call(studio,()=>{
  assert.deepEqual(seen(),[env,null,own]);
  assert.equal(first.material.envMapIntensity,-1);
 });
 draw();
 assert.deepEqual(seen(),[null,null,own]);
 assert.equal(first.material.envMapIntensity,.7);
 assert.throws(()=>Studio.prototype.reflect.call(studio,()=>{throw Error('failure')}),/failure/);
 assert.deepEqual(seen(),[null,null,own]);
 for(const mode of ['rendered','solid','clay']){
  studio.options.mode=mode;
  Studio.prototype.reflect.call(studio,()=>assert.deepEqual(seen(),[null,null,own]));
 }
});
test('HDR panels are deterministic and differ across lighting presets',()=>{
 const samples=name=>environment(name).image.data;
 assert.deepEqual(samples('warm'),samples('warm'));
 assert.notDeepEqual(samples('warm'),samples('cool'));
});

test('auto rig stays selectable and supports rotating, keying and seeking with bundled Three',()=>{
 const {view,first}=fixture();
 Object.assign(view,{scene:new T.Scene(),riggedMeshes:new Map(),animationTracks:new Map(),
   animationCurrentTime:0,sculptUndoHistory:[],sculptRedoHistory:[],
   onSelectionChange(){},onAnimationChange(){},onSceneChange(){},refreshSelectionBox(){}});
 view.createAutoRig(3);
 view.setActiveRigBoneRotation([0,0,20]);
 view.setRigBoneKeyframe(0);
 view.applyAnimationPose(0);
 assert.ok(view.sceneItems.some(item=>item.id===view.selectedObject.uuid));
 assert.ok(view.hasEdits);
 assert.equal(first.parent,null);
});
test('material undo retains earlier project edits for GLB export',()=>{
 const {view}=fixture();
 Object.assign(view,{hasEdits:true,sculptUndoHistory:[]});
 view.updateMaterial({opacity:.5});
 view.undoEdit();
 assert.ok(view.hasEdits);
});
test('mirror and undo keep one UV pair per vertex on textured geometry',()=>{
 const {view,first,second}=fixture();
 const original=first.geometry.attributes.uv.array.slice();
 Object.assign(view,{baseMeshesByObject:new Map(),modifierStacks:new Map(),modifierSequence:0,
   topologyByObject:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],refreshComponentOverlay(){}});
 view.addModifier('mirror');
 assert.notEqual(first.geometry,second.geometry);
 assert.deepEqual(second.geometry.attributes.uv.array,original);
 assert.equal(first.geometry.attributes.uv.count,first.geometry.attributes.position.count);
 assert.deepEqual(first.geometry.attributes.uv.array.slice(original.length),original);
 view.undoEdit();
 assert.deepEqual(first.geometry.attributes.uv.array,original);
});

test('skin diffusion isolates shared materials and keeps one live uniform', async () => {
  const { SkinPreview } = await import('../app/src/main/assets/js/skin-preview.mjs');
  const { view, first, second } = fixture();
  const body = new T.SkinnedMesh(first.geometry, first.material);
  body.userData.scultaAnimationId = 'original-character-body';
  view.modelRoot.add(body);
  const standard = second.material;
  const preview = new SkinPreview(T.ShaderChunk.lights_physical_pars_fragment);
  preview.sync(view.modelRoot, 1);
  assert.equal(first.material, standard);
  assert.equal(second.material, standard);
  assert.notEqual(body.material, standard);
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <lights_physical_pars_fragment>' };
  body.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /scultaIrradiance/);
  assert.match(shader.fragmentShader, /directSpecular \+= irradiance/);
  const previous = body.material;
  preview.sync(view.modelRoot, 0);
  assert.equal(body.material, previous);
  assert.equal(shader.uniforms.scultaSkinDiffusion.value, 0);
  assert.equal(standard.customProgramCacheKey().includes('skin-preview'), false);
});

test('skin diffusion follows a replaced original body in the same scene root', async () => {
  const { SkinPreview } = await import('../app/src/main/assets/js/skin-preview.mjs');
  const root=new T.Group(), preview=new SkinPreview(T.ShaderChunk.lights_physical_pars_fragment);
  const makeBody=()=>{
    const mesh=new T.SkinnedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
    mesh.userData.scultaAnimationId='original-character-body';
    return mesh;
  };
  const old=makeBody();
  root.add(old);
  preview.sync(root,.5);
  assert.match(old.material.customProgramCacheKey(),/skin-preview/);
  root.remove(old);
  const next=makeBody();
  root.add(next);
  preview.sync(root,.75);
  assert.match(next.material.customProgramCacheKey(),/skin-preview/);
});

test('skin depth responds to surface thickness, without affecting stored geometry', async () => {
  const { skinScatteringDepth } = await import('../app/src/main/assets/js/skin-preview.mjs');
  const front=(width)=> {
    const g=new T.BoxGeometry(1,1,width);
    const response=skinScatteringDepth(g);
    const normal=g.getAttribute('normal');
    const at=Array.from({length:normal.count},(_,i)=>i).filter(i=>normal.getZ(i)>.99);
    assert.equal(at.length,4);
    assert.deepEqual(Object.keys(g.attributes),['position','normal','uv']);
    return at.map(i=>response[i]);
  };
  const thin=front(.035), thick=front(.40);
  assert.ok(thin.every((value,i)=>value>thick[i]+70),[thin,thick]);
  const open=new T.PlaneGeometry(1,1);
  assert.ok(skinScatteringDepth(open).every(value=>value===0),'Open surfaces must not brighten without an opposite surface');
});
