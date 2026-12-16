import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3,Triangle,Quaternion} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {baseMesh,baseBinding} from '../app/src/main/assets/js/bases.mjs';
import {normalizeSkinWeights} from '../app/src/main/assets/js/rigging-core.mjs';
for(const kind of ['human','stylized','creature']) test(kind+' proportions keep valid faces and moving joints',()=>{
 for(const [head,width,arms,legs] of [[75,125,75,125],[125,75,125,75],[75,75,75,75],[125,125,125,125]]){
   const mesh=baseMesh({kind,head,width,arms,legs});
   const g=mesh.geometry,p=g.attributes.position;
   const {rig,weights}=baseBinding(mesh,kind==='creature'?'quad':'human');
   const rows=normalizeSkinWeights(weights,rig);
   assert.equal(rows.length,p.count);
   const elbow=rig.bones.findIndex(b=>b.id==='elbow.L');
   const origin=new Vector3();
   for(let b=rig.bones[elbow];b;b=rig.bones.find(parent=>parent.id===b.parentId))
     origin.add(new Vector3(...b.restTransform.position));
   const turn=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2);
   let moved=0;
   const posed=rows.map((row,i)=>{
     const v=new Vector3().fromBufferAttribute(p,i);
     const slot=row.boneIndices.findIndex(j=>j===elbow||rig.bones[j].parentId==='elbow.L');
     if(slot>=0){
       const dest=v.clone().sub(origin).applyQuaternion(turn).add(origin);
       v.lerp(dest,row.weights[slot]);
       if(row.weights[slot]>.5) moved++;
     }
     return v;
   });
   assert.ok(moved>20);
   for(let i=0;i<g.index.count;i+=3){
     const ids=g.index.array.slice(i,i+3);
     for(const points of [Array.from(ids,j=>new Vector3().fromBufferAttribute(p,j)),Array.from(ids,j=>posed[j])])
       assert.ok(new Triangle(...points).getArea()>1e-10);
   }
   assert.ok(g.index.count/3<30000);
 }
});
test('ignore stale binding metadata after geometry changes',()=>{
 const mesh=baseMesh({kind:'human'});
 mesh.geometry.attributes.position.setX(0,99);
 assert.equal(baseBinding(mesh,'human'),null);
 assert.throws(()=>baseMesh({kind:'human',head:Infinity}));
});
