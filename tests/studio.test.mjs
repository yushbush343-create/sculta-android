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
import {environment,renderPreview} from '../app/src/main/assets/js/studio.mjs';
test('preview restores actual materials even after a render error',()=>{
 const {view,first,second}=fixture();
 const material=first.material,clay=new T.MeshMatcapMaterial();
 view.renderer={render(){assert.equal(first.material,clay);throw Error('failure')}};
 assert.throws(()=>renderPreview(view,clay),/failure/);
 assert.equal(first.material,material);
 assert.equal(second.material,material);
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
