import test from 'node:test';
import assert from 'node:assert/strict';
import {starter,inspectR15,markers} from '../app/src/main/assets/js/r15.mjs';

for(const kind of ['Harbor','Summit']) test(kind+' shared R15 hierarchy and attachment layout',()=>{
 const {root,animation}=starter(kind,100);
 const r=inspectR15(root);
 assert.deepEqual(r.errors,[]);
 assert.equal(r.missing.length,17);
 assert.equal(r.parts,15);
 assert.equal(markers.length,19);
 assert.equal(animation.rigs[0].bones.length,17);
 const body=root.getObjectByName('LowerTorso_Geo');
 assert.equal(body.skeleton,root.getObjectByName('Head_Geo').skeleton);
 assert.equal(root.getObjectByName('LeftHand').parent.name,'LeftLowerArm');
 assert.ok(r.height>=4&&r.height<=10);
});
test('identify broken weights, naming, scale, attachments, face and parent links',()=>{
 const {root}=starter('Harbor',100);
 const hand=root.getObjectByName('LeftHand_Geo');
 hand.geometry.attributes.skinIndex.setX(0,0);
 hand.geometry.attributes.skinWeight.setX(1,.1);
 root.getObjectByName('RightHand_Geo').name='Wrong';
 root.getObjectByName('Head_Geo').scale.y=12;
 root.getObjectByName('Head_Geo').morphTargetDictionary={LeftEyeClosed:0};
 root.getObjectByName('Root_Att').position.x=.1;
 root.getObjectByName('UpperTorso').add(root.getObjectByName('LeftHand'));
 const report=inspectR15(root),text=report.errors.join(' ');
 for(const key of ['Root influence','weights','RightHand_Geo','scale','Root_Att','LeftHand parent']) assert.ok(text.includes(key),text);
 assert.equal(report.missing.length,17);
 assert.throws(()=>starter('Harbor',Infinity));
});

test('grip travels with hand while rest alignment stays valid and shared joints count once',async()=>{
 const {root}=starter('Harbor',100);
 const grip=root.getObjectByName('LeftGrip_Att');
 const start=grip.getWorldPosition(grip.position.clone());
 root.getObjectByName('LeftUpperArm').rotation.z=Math.PI/3;
 const end=grip.getWorldPosition(grip.position.clone());
 assert.ok(end.x-start.x>.45);
 assert.deepEqual(inspectR15(root).errors,[]);
 const {preflight}=await import('../app/src/main/assets/js/preflight.mjs');
 const report=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
 assert.match(report.rows[0],/17 bones/);
});

test('R15 uses top-level skinned nodes and every cap triangle has usable UVs',()=>{
 const {root}=starter('Summit',125);
 assert.ok(root.isScene);
 for(const m of root.children.filter(o=>o.isSkinnedMesh)){
   const uv=m.geometry.attributes.uv,ids=m.geometry.index.array;
   for(let i=0;i<ids.length;i+=3){
     const a=ids[i],b=ids[i+1],c=ids[i+2];
     const area=(uv.getX(b)-uv.getX(a))*(uv.getY(c)-uv.getY(a))-(uv.getY(b)-uv.getY(a))*(uv.getX(c)-uv.getX(a));
     assert.ok(Math.abs(area)>1e-9);
   }
 }
});

test('raised shoulder keeps contact with the upper torso at 60 degrees',()=>{
 for(const kind of ['Harbor','Summit']){
   const {root}=starter(kind,100);
   root.getObjectByName('LeftUpperArm').rotation.z=Math.PI/3;
   root.updateMatrixWorld(true);
   const arm=root.getObjectByName('LeftUpperArm_Geo');
   arm.computeBoundingBox();
   const torso=root.getObjectByName('UpperTorso_Geo').geometry.boundingBox;
   assert.ok(arm.boundingBox.min.x<torso.max.x-.01);
 }
});

test('empty facial targets do not count as motion and broken outer cages are flagged',()=>{
 const {root}=starter('Harbor',100),head=root.getObjectByName('Head_Geo');
 const attr=head.geometry.attributes.position.clone();
 head.morphTargetDictionary={LeftEyeClosed:0};
 head.geometry.morphTargetsRelative=false;
 head.geometry.morphAttributes.position=[attr];
 assert.ok(inspectR15(root).missing.includes('LeftEyeClosed'));
 attr.setY(0,attr.getY(0)+.01);
 assert.ok(!inspectR15(root).missing.includes('LeftEyeClosed'));
 attr.setX(1,NaN);
 assert.ok(inspectR15(root).missing.includes('LeftEyeClosed'));
 const cage=head.clone();
 cage.name='Head_OuterCage';
 cage.geometry=head.geometry.clone();
 cage.geometry.deleteAttribute('uv');
 root.add(cage);
 const result=inspectR15(root);
 assert.equal(result.outerCages,1);
 assert.ok(result.errors.some(x=>x.includes('Head_OuterCage')&&x.includes('UV')));
});
