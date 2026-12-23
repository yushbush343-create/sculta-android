import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {template,autoWeights,createWeightBrush,paint,mirror,diagnose,read,weightForBone} from '../app/src/main/assets/js/character.mjs';
import {normalizeSkinWeights} from '../app/src/main/assets/js/rigging-core.mjs';

for(const kind of ['human','quad']) test(kind+' binds, paints and mirrors deterministically',()=>{
 const g=new T.BoxGeometry(2,4,2,4,8,4);
 g.computeBoundingBox();
 const rig=template(kind,g.boundingBox);
 const rows=normalizeSkinWeights(autoWeights(g.attributes.position,rig),rig);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(rows.flatMap(r=>r.boneIndices),4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(rows.flatMap(r=>r.weights),4));
 const ids=rig.bones.map(b=>b.id);
 const left=ids.indexOf('elbow.L');
 assert.ok(left>0);
 paint(g,left,new T.Vector3(1,0,0),.3,1,'add');
 mirror(g,ids);
 const once=g.attributes.skinWeight.array.slice();
 mirror(g,ids);
 assert.deepEqual(g.attributes.skinWeight.array,once);
 assert.equal(diagnose(g,ids).invalid,0);
 const p=g.attributes.position;
 for(let i=0;i<p.count;i++) if(p.getX(i)===-1&&p.getY(i)===0&&p.getZ(i)===0){
  assert.equal(g.attributes.skinIndex.getX(i),ids.indexOf('elbow.R'));
  assert.equal(g.attributes.skinWeight.getX(i),1);
 }
});

import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';
for(const kind of ['human','quad']) test(kind+' limb deforms under constrained rotation and returns to bind pose',()=>{
 const scene=new T.Scene(),modelRoot=new T.Group(),source=new T.Mesh(new T.BoxGeometry(2,4,2,8,8,8));
 scene.add(modelRoot); modelRoot.add(source);
 const view=Object.assign(Object.create(ScultaViewport.prototype),{scene,modelRoot,selectedObject:source,
  componentMode:'object',editHistory:[],sculptUndoHistory:[],sculptRedoHistory:[],animationTracks:new Map(),
  riggedMeshes:new Map(),onSceneChange(){},onSelectionChange(){},onEditChange(){},onAnimationChange(){},refreshSelectionBox(){},describeEditState(){}});
 view.createAutoRig(3,kind);
 const m=view.selectedObject,s=view.riggedMeshes.get(m);
 view.setActiveRigBone('elbow.L');
 const b=s.bones.get('elbow.L');
 b.userData.limit=40;
 const sample=()=>Array.from({length:m.geometry.attributes.position.count},(_,i)=>m.getVertexPosition(i,new T.Vector3()));
 const before=sample();
 view.setActiveRigBoneRotation([0,0,80]);
 assert.ok(Math.abs(T.MathUtils.radToDeg(b.rotation.z)-40)<1e-6);
 const posed=sample();
 view.applyAnimationPose(0);
 assert.ok(Math.abs(T.MathUtils.radToDeg(b.rotation.z)-40)<1e-6,"Unkeyed pose lost when restoring playhead");
 assert.ok(posed.some((v,i)=>v.distanceTo(before[i])>.01));
 assert.ok(posed.every(v=>Number.isFinite(v.length())));
 view.setActiveRigBoneRotation([0,0,0]);
 assert.ok(sample().every((v,i)=>v.distanceTo(before[i])<1e-5));
});

test('the viewport brush can set a precise target while preserving normalized weights',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,1,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([.8,.2,0,0],4));
 assert.equal(paint(g,1,new T.Vector3(),.3,.65,'replace'),1);
 const w=g.attributes.skinWeight,index=g.attributes.skinIndex;
 const result=Array.from({length:4},(_,k)=>[index.getComponent(0,k),w.getComponent(0,k)]);
 assert.ok(Math.abs(result.find(([b])=>b===1)[1]-.65)<1e-6);
 assert.ok(Math.abs(result.reduce((n,[,v])=>n+v,0)-1)<1e-6);
});

test('the brush can set a reordered root to zero and uses a valid other bone',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([1,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0],4));
 assert.equal(paint(g,1,new T.Vector3(),.3,0,'replace',4,0),1);
 assert.deepEqual([...g.attributes.skinIndex.array],[0,0,0,0]);
 assert.deepEqual([...g.attributes.skinWeight.array],[1,0,0,0]);
});

test('an unrepresentable weight edit on a one-bone rig is a no-op',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0],4));
 assert.equal(paint(g,0,new T.Vector3(),.3,0,'replace',4,-1),0);
 assert.deepEqual([...g.attributes.skinIndex.array],[0,0,0,0]);
 assert.deepEqual([...g.attributes.skinWeight.array],[1,0,0,0]);
});

test('a capped stroke only adds history when normalized weights actually change',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0],4));
 const center=new T.Vector3();
 assert.equal(paint(g,1,center,.2,.25,'replace',1),0);
 assert.deepEqual([...g.attributes.skinIndex.array],[0,0,0,0]);
 assert.equal(paint(g,1,center,.2,.75,'replace',1),1);
 assert.deepEqual([...g.attributes.skinIndex.array],[1,0,0,0]);
 assert.deepEqual([...g.attributes.skinWeight.array],[1,0,0,0]);
});


test('brush reads normalized packed weights and combines repeated joint slots',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0],3));
 g.setAttribute('skinIndex',new T.Uint8BufferAttribute([0,1,1,0],4));
 g.setAttribute('skinWeight',new T.Uint8BufferAttribute([153,51,51,0],4,true));
 assert.ok(Math.abs(weightForBone(g,0,1)-.4)<1e-9);
 assert.ok(Math.abs(read(g,0).get(1)-.4)<1e-9);
 assert.equal(paint(g,1,new T.Vector3(),1,.6,'replace'),1);
 assert.ok(Math.abs(weightForBone(g,0,1)-.6)<1e-9);
 assert.equal(diagnose(g,['hips','spine']).invalid,0);
});

test('reusable smoothing brush matches independent smoothing stamps exactly',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0, .5,0,0, 0,.5,0],3));
 g.setIndex([0,1,2]);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,1,0,0, 0,1,0,0, 1,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([.9,.1,0,0, .6,.4,0,0, .7,.3,0,0],4));
 const other=g.clone(),brush=createWeightBrush(g);
 for(const x of [0,.5,-.5,.2]){
  const point=new T.Vector3(x,0,0);
  assert.equal(brush(1,point,.8,.5,'smooth'),paint(other,1,point,.8,.5,'smooth'));
 }
 assert.deepEqual(g.attributes.skinIndex.array,other.attributes.skinIndex.array);
 assert.deepEqual(g.attributes.skinWeight.array,other.attributes.skinWeight.array);
 assert.equal(diagnose(g,['hips','spine']).invalid,0);
});
