import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {snapshotAddonScene,applyAddonScene,swapAddonHistory,retireAddonHistory} from '../app/src/main/assets/js/gap19-host.mjs';
const vfixture=()=>{const root=new THREE.Group(),material=new THREE.MeshStandardMaterial({color:0x406080,roughness:.5,metalness:.2});
 const a=new THREE.Mesh(new THREE.BoxGeometry(),material),b=new THREE.Mesh(new THREE.BoxGeometry(),material);root.add(a,b);
 const v={modelRoot:root,selectedObject:a,componentMode:'object',modifierStacks:new Map(),editHistory:[],editRedoHistory:[],hasEdits:false,
  describeMaterial(){const m=this.selectedObject.material;return {color:'#'+m.color.getHexString(),roughness:m.roughness,metalness:m.metalness,opacity:m.opacity,transparent:m.transparent,emissive:'#'+m.emissive.getHexString(),emissiveIntensity:m.emissiveIntensity};},trimEditHistory(){},onEditChange(){},describeEditState(){return{};}};
 return {v,a,b,material};};

test('addon undo snapshot is independent of a previously shared material edited later',()=>{
 const {v,a,b,material}=vfixture();const before=snapshotAddonScene(v),next={...before,material:{...before.material,color:'#ff0000'}};
 applyAddonScene(v,next,before,['material']);assert.notEqual(a.material,material);assert.equal(b.material,material);assert.equal(a.material.color.getHex(),0xff0000);
 // Existing material editing can mutate the now-unshared source later.
 b.material.color.setHex(0xabcdef);const entry=v.editHistory.pop(),inverse=swapAddonHistory(v,entry);
 assert.equal(a.material.color.getHex(),0x406080);assert.equal(b.material.color.getHex(),0xabcdef);
 swapAddonHistory(v,inverse);assert.equal(a.material.color.getHex(),0xff0000);
});

test('addon undo history can restore full pose and material, without mutating another mesh',()=>{
 const {v,a,b,material}=vfixture(),before=snapshotAddonScene(v),next={...before,position:[1,2,3],rotation:[0,90,0],scale:[2,2,2],material:{...before.material,color:'#112233'}};
 applyAddonScene(v,next,before,['position','rotation','scale','material']);assert.equal(v.editHistory.length,1);assert.equal(b.material,material);assert.deepEqual(a.position.toArray(),[1,2,3]);
 const inverse=swapAddonHistory(v,v.editHistory.pop());assert.deepEqual(a.position.toArray(),[0,0,0]);assert.deepEqual(a.scale.toArray(),[1,1,1]);assert.equal(a.material.color.getHex(),0x406080);
 swapAddonHistory(v,inverse);assert.deepEqual(a.position.toArray(),[1,2,3]);assert.equal(a.material.color.getHex(),0x112233);
});
