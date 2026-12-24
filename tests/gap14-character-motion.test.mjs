import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildAiCharacter,characterRecipe,proposeRig,tools as characterTools} from '../app/src/main/assets/js/ai-character.mjs';
import {motionIntent,validateMotionPayload,prepareMotion,applyAiMotion,swapAiMotionHistory} from '../app/src/main/assets/js/ai-motion.mjs';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
const assets=new URL('../app/src/main/assets/human/',import.meta.url);
const read=async path=>new Uint8Array(await readFile(new URL(path,assets)));
const prepare=async spec=>{await loadHuman(await read('base.bin'));await loadWear(wearNeeds(spec),id=>read('wear/'+id+'.bin'));};
test('character controls validate strict values and preserve editable human/creature recipes',()=>{
 const a=characterRecipe({type:'human',preset:'Investigator',seed:9,controls:JSON.stringify({height:1.9,'face-noseWidth':20,surface:'512'})});
 assert.equal(a.spec.heightMeters,1.9);assert.equal(a.spec.face.noseWidth,.2);assert.equal(a.spec.hair.seed,9);
 assert.ok(a.spec.wear.length);assert.equal(a.motion,'walk');
 assert.throws(()=>characterRecipe({type:'human',controls:'{"height":99}'}),/height/i);
 assert.throws(()=>characterRecipe({type:'human',controls:'{"__proto__":{"bad":1}}'}),/unknown/i);
 const b=characterRecipe({type:'creature',preset:'Hound',controls:'{"legs":120,"head":85}'});
 assert.equal(b.spec.legs,120);assert.equal(b.spec.kind,'Hound');
 assert.throws(()=>characterRecipe({type:'creature',preset:'Hound',controls:'{"legs":151}'}),/legs/i);
});
test('real full-rig character mesh, eyes, mouth and clothing are generated from customized controls',async()=>{
 const draft=characterRecipe({type:'human',preset:'Investigator',seed:12,controls:'{"surface":"0","height":1.82,"rig":"full","hair":"","top":"tee"}'});
 const a=await buildAiCharacter(draft,{prepare,textures:async()=>({})});
 const body=a.root.getObjectByName('Body');assert.ok(body.isSkinnedMesh);assert.ok(body.skeleton.bones.length>17);
 assert.ok(a.root.getObjectByName('Eyes'));assert.ok(a.root.getObjectByName('Teeth'));
 assert.ok(a.clips.length&&a.clips[0].tracks.length>1);assert.equal(body.userData.scultaRecipe.spec.heightMeters,1.82);
});
test('character creation requires explicit replacement approval before work and permission',async()=>{
 const create=characterTools.find(t=>t.name==='ai_create_character');let called=false;
 await assert.rejects(create.run({busy:()=>false,view:()=>({modelRoot:{}})}, {type:'human',replace:false},()=>{called=true;}),/replace/i);
 assert.equal(called,false);
});
const rig=createRig([{id:'hips',position:[0,1,0]},{id:'spine',parentId:'hips',position:[0,.2,0]},{id:'chest',parentId:'spine',position:[0,.2,0]},{id:'neck',parentId:'chest',position:[0,.2,0]},{id:'head',parentId:'neck',position:[0,.15,0]},{id:'shoulder.L',parentId:'chest',position:[.2,.1,0]},{id:'elbow.L',parentId:'shoulder.L',position:[.3,0,0]},{id:'hand.L',parentId:'elbow.L',position:[.3,0,0]},{id:'hip.L',parentId:'hips',position:[.1,0,0]},{id:'knee.L',parentId:'hip.L',position:[0,-.45,0]},{id:'foot.L',parentId:'knee.L',position:[0,-.45,0]}]);
test('text intent is explicit limited grammar, not fictitious diffusion',()=>{
 assert.equal(motionIntent('wave slowly').preset,'wave');assert.equal(motionIntent('walk in place').root,'in-place');
 assert.throws(()=>motionIntent('do a backflip'),/supported|unknown/i);
});
test('motion validation rejects malformed or excessive data',()=>{
 assert.throws(()=>validateMotionPayload({version:1,rig:{bones:rig.bones},fps:30,duration:2,tracks:[]}),/track/i);
 assert.throws(()=>validateMotionPayload({version:1,rig:{bones:rig.bones},fps:100000,duration:2,tracks:[{}]}),/fps|rate/i);
});
test('real procedural motion -> editable bone tracks and main undo/redo rejects stale edits',async()=>{
 const result=await prepareMotion(rig,{prompt:'wave',root:'keep',footLock:false});
 assert.ok(result.tracks.length>=2);assert.ok(result.tracks.some(t=>t.keyframes.some(k=>Math.abs(k.transform.quaternion[2])>.1)));
 const vector=values=>({fromArray(a){values=a.slice();},toArray(){return values.slice();}});
 const mesh={uuid:'character'},state={rig,bones:new Map(rig.bones.map(b=>[b.id,Object.fromEntries(Object.entries(b.restTransform).map(([k,a])=>[k,vector(a)]))])),tracks:new Map()};
 const view={modelRoot:{getObjectById:()=>mesh},riggedMeshes:new Map([[mesh,state]]),selectedObject:mesh,componentMode:'object',editHistory:[],editRedoHistory:[],trimEditHistory(){},applyAnimationPose(){},releaseBakedClip(){},onAnimationChange(){},describeAnimation(){},onEditChange(){},describeEditState(){},hasEdits:false};
 const host={view:()=>view,busy:()=>false,checkpoint(){}};
 let granted=0;applyAiMotion(host,view,mesh,state,result,()=>{granted++;});
 assert.equal(granted,1);assert.ok(state.tracks.size>0);
 const inverse=swapAiMotionHistory(view,view.editHistory[0]);assert.equal(state.tracks.size,0);
 swapAiMotionHistory(view,inverse);assert.ok(state.tracks.size>0);
 state.tracks.clear();assert.throws(()=>swapAiMotionHistory(view,view.editHistory[0]),/changed/i);
});

test('reference motion is really parsed and retargeted, with root extraction and planted contact report',async()=>{
 const draft=characterRecipe({type:'human',preset:'default',controls:'{"surface":"0","rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}'});
 const made=await buildAiCharacter(draft,{prepare,textures:async()=>({})});
 const body=made.root.getObjectByName('Body'),target=createRig(body.userData.scultaOriginalRig);
 const {loadMotion}=await import('../app/src/main/assets/js/motion-import.mjs');
 const {worldOf,poseSampler}=await import('../app/src/main/assets/js/motion-core.mjs');
 const source=await loadMotion('walk.bvh',new Uint8Array(await readFile(new URL('./fixtures/gap6-ik-stride.bvh',import.meta.url))),{scale:.01});
 const result=await prepareMotion(target,{reference:source,root:'in-place',footLock:true});
 const sample=poseSampler(result),first=worldOf(target,sample(0)).positions.get('hips'),last=worldOf(target,sample(result.duration)).positions.get('hips');
 assert.ok(Math.hypot(last[0]-first[0],last[2]-first[2])<1e-4);
 assert.ok(result.report.some(x=>x.includes('contacts, slide')));
 assert.ok(result.tracks.length>=10);
});
test('human rig proposal is derived from geometry and accepts explicit joint overrides',async()=>{
 const {createCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {BufferGeometry,BufferAttribute,Mesh}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 await loadHuman(await read('base.bin'));
 const body=createCharacter({detail:'light'}).meshes[0],g=new BufferGeometry();g.setAttribute('position',new BufferAttribute(body.positions,3));g.setIndex(new BufferAttribute(body.indices,1));const mesh=new Mesh(g);
 const draft=proposeRig(mesh,{type:'human'}),joint=draft.public.joints['hand.L'];
 assert.equal(Object.keys(draft.public.joints).length,17);
 assert.equal(draft.public.issues.length,0);
 const overridden=proposeRig(mesh,{type:'human',landmarks:JSON.stringify({'hand.L':[joint[0]-.02,joint[1],joint[2]]})});
 assert.equal(overridden.public.joints['hand.L'][0],joint[0]-.02);
});

test('fitted canonical walk uses project IK gait with finite tracks and optional in-place root',async()=>{
 const draft=characterRecipe({type:'human',controls:'{"surface":"0","rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}'});
 const made=await buildAiCharacter(draft,{prepare,textures:async()=>({})});
 const target=createRig(made.root.getObjectByName('Body').userData.scultaOriginalRig);
 const out=await prepareMotion(target,{prompt:'walk in place',footLock:true});
 assert.ok(out.report[0].includes('fitted IK gait'));
 assert.ok(out.tracks.length>=8);
 assert.ok(out.tracks.every(t=>t.keyframes.every(k=>k.transform.position.every(Number.isFinite)&&k.transform.quaternion.every(Number.isFinite))));
 const track=out.tracks.find(t=>t.objectId==='hips');
 assert.ok(Math.abs(track.keyframes.at(-1).transform.position[2]-track.keyframes[0].transform.position[2])<1e-5);
});
test('saved AI human appearance recipe maps all generator controls back without dropping face, eyes, mouth, hair or clothing',async()=>{
 const {fromSpec}=await import('../app/src/main/assets/js/person-controls.mjs');
 const draft=characterRecipe({type:'human',preset:'Investigator',controls:JSON.stringify({'face-noseWidth':30,'face-lipFullness':25,iris:'#297aae',teeth:55,hair:'hair-bob','hair-color':'#6a3520',top:'sweater','top-color':'#395c68',surface:'512'})});
 const values=fromSpec(draft.spec);
 assert.deepEqual(Object.fromEntries(['face-noseWidth','face-lipFullness','iris','teeth','hair','hair-color','top','top-color'].map(id=>[id,values[id]])),{'face-noseWidth':30,'face-lipFullness':25,iris:'#297aae',teeth:55,hair:'hair-bob','hair-color':'#6a3520',top:'sweater','top-color':'#395c68'});
});
test('deferred facial fitting cannot mutate a changed mesh, geometry, project or recipe',async()=>{
 const {faceFitSelection}=await import('../app/src/main/assets/js/acting.mjs');
 const body={geometry:{},userData:{scultaRecipe:{spec:{base:'human'}}}},root={},v={selectedObject:body,modelRoot:root};
 let selected=v;const capture=()=>faceFitSelection(()=>selected);
 let a=capture();assert.equal(a.spec.base,'human');assert.equal(a.current(),true);
 v.selectedObject={};assert.equal(a.current(),false);v.selectedObject=body;
 a=capture();body.geometry={};assert.equal(a.current(),false);
 a=capture();body.userData.scultaRecipe={spec:{base:'human'}};assert.equal(a.current(),false);
 a=capture();v.modelRoot={};assert.equal(a.current(),false);
 a=capture();selected={...v};assert.equal(a.current(),false);
});

test('AI motion enforces explicitly configured editor joint limits on authored keys, not only display',async()=>{
 const {Quaternion,Euler}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const normal=await prepareMotion(rig,{prompt:'wave'}), constrained=await prepareMotion(rig,{prompt:'wave',jointLimits:{'shoulder.L':20,'elbow.L':0}});
 const shoulder=constrained.tracks.find(t=>t.objectId==='shoulder.L');
 const angle=k=>new Euler().setFromQuaternion(new Quaternion().fromArray(k.transform.quaternion)).toArray().slice(0,3);
 assert.ok(Math.max(...normal.tracks.find(t=>t.objectId==='shoulder.L').keyframes.map(k=>Math.abs(angle(k)[2])))>.5);
 assert.ok(shoulder.keyframes.every(k=>angle(k).every(v=>Math.abs(v)<=20*Math.PI/180+1e-7)));
 assert.ok(constrained.tracks.find(t=>t.objectId==='elbow.L').keyframes.every(k=>angle(k).every(v=>Math.abs(v)<1e-7)));
 assert.deepEqual(constrained.tracks.find(t=>t.objectId==='head'),normal.tracks.find(t=>t.objectId==='head'));
 assert.ok(constrained.report.some(x=>x.includes('Joint limits')&&x.includes('shoulder.L')));
 await assert.rejects(prepareMotion(rig,{prompt:'wave',jointLimits:{'shoulder.L':-1}}),/joint limit/i);
 await assert.rejects(prepareMotion(rig,{prompt:'wave',jointLimits:{'wrong':20}}),/joint limit/i);
});

test('actual reference motion reports post-constraint contact drift and rejects an impossible strict foot bound',async()=>{
 const {loadMotion}=await import('../app/src/main/assets/js/motion-import.mjs');
 const draft=characterRecipe({type:'human',controls:'{"surface":"0","rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}'});
 const made=await buildAiCharacter(draft,{prepare,textures:async()=>({})});
 const target=createRig(made.root.getObjectByName('Body').userData.scultaOriginalRig);
 const source=await loadMotion('walk.bvh',new Uint8Array(await readFile(new URL('./fixtures/gap6-ik-stride.bvh',import.meta.url))),{scale:.01});
 const original=await prepareMotion(target,{reference:source,footLock:true});
 const clamped=await prepareMotion(target,{reference:source,footLock:true,jointLimits:{'hip.L':0,'knee.L':0}});
 assert.ok(clamped.contactAudit.feet.some(f=>f.contacts>0));
 assert.ok(clamped.contactAudit.maxDrift>original.contactAudit.maxDrift+.01);
 console.log('POST-CONSTRAINT CONTACT AUDIT', {original:original.contactAudit,clamped:clamped.contactAudit});
 assert.equal(clamped.contactAudit.referenceFrame,'travelling');
 assert.ok(clamped.report.some(r=>r.startsWith('Final sampled foot contact')));
 await assert.rejects(prepareMotion(target,{reference:source,footLock:true,jointLimits:{'hip.L':0,'knee.L':0},maxFootDrift:.01}),/drift.*bound/i);
 const inplace=await prepareMotion(target,{reference:source,footLock:true,root:'in-place'});
 assert.equal(inplace.contactAudit.referenceFrame,'in-place');
 // Relocate the same travelling BVH around a small collider initially at its hips.
 const {worldOf,poseSampler}=await import('../app/src/main/assets/js/motion-core.mjs');
 const {Matrix4}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const hip=worldOf(target,poseSampler(original)(0)).positions.get('hips');
 const scene={bodies:[{id:'obstacle',mode:'static',shape:'box',position:hip,size:[.07,.07,.07]}],colliders:[]};
 const relocated=await prepareMotion(target,{reference:source,footLock:true,maxFootDrift:.02,maxFootPenetration:.01,sceneCollision:{scene,worldMatrix:new Matrix4().toArray(),reject:true,radius:0,maxRootShift:1}});
 assert.ok(relocated.collisionAudit.beforeHits>0);assert.equal(relocated.collisionAudit.hits,0);
 assert.ok(Math.abs(relocated.contactAudit.maxDrift-original.contactAudit.maxDrift)<1e-7);
 assert.ok(Math.abs(relocated.contactAudit.maxPenetration-original.contactAudit.maxPenetration)<1e-7);
 console.log('BVH RELOCATION preserved contact',relocated.collisionAudit,relocated.contactAudit.maxDrift);

 await assert.rejects(prepareMotion(target,{reference:source,footLock:true,root:'in-place',maxFootDrift:.1}),/travelling motion/i);
 await assert.rejects(prepareMotion(target,{reference:source,footLock:true,jointLimits:{'hip.L':0,'knee.L':0},maxFootPenetration:.01}),/penetration bound/i);
 await assert.rejects(prepareMotion(target,{prompt:'wave',footLock:true,maxFootPenetration:.01}),/supported foot-lock motion/i);
});

test('sampled authored skeleton segment intersects real static collider bounds, respects world transform and strict rejection',async()=>{
 const {Matrix4}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const scene={bodies:[{id:'wall',mode:'static',position:[2.5,1.5,0],rotation:[0,0,0,1]},{id:'moving',mode:'dynamic',position:[2.5,1.5,0]}],colliders:[{id:'solid',bodyId:'wall',shape:'box',halfExtents:[.1,.2,.1]},{id:'ignored',bodyId:'moving',shape:'box',halfExtents:[5,5,5]}]};
 const worldMatrix=new Matrix4().makeTranslation(2,0,0).toArray();
 const hit=await prepareMotion(rig,{prompt:'wave',sceneCollision:{scene,worldMatrix,radius:0}});
 assert.ok(hit.collisionAudit.hits>0);
 assert.equal(hit.collisionAudit.first.colliderId,'solid');
 const clean=await prepareMotion(rig,{prompt:'wave',sceneCollision:{scene,worldMatrix:new Matrix4().makeTranslation(-2,0,0).toArray(),radius:0,reject:true}});
 assert.equal(clean.collisionAudit.hits,0);
 await assert.rejects(prepareMotion(rig,{prompt:'wave',sceneCollision:{scene,worldMatrix,radius:0,reject:true}}),/collider.*solid/i);
 const sensor={...scene,colliders:[{...scene.colliders[0],sensor:true}]};
 const ignored=await prepareMotion(rig,{prompt:'wave',sceneCollision:{scene:sensor,worldMatrix,radius:0,reject:true}});
 assert.equal(ignored.collisionAudit.hits,0);
});

test('bounded horizontal root relocation clears static collision without changing other joint tracks',async()=>{
 const {Matrix4}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const scene={bodies:[{id:'wall',mode:'static',position:[.5,1.5,0],rotation:[0,0,0,1]}],colliders:[{id:'solid',bodyId:'wall',shape:'box',halfExtents:[.1,.2,.1]}]};
 const options={scene,worldMatrix:new Matrix4().toArray(),radius:0,reject:true,maxRootShift:.5};
 const original=await prepareMotion(rig,{prompt:'wave'});
 const fixed=await prepareMotion(rig,{prompt:'wave',sceneCollision:options});
 assert.ok(fixed.collisionAudit.beforeHits>0);assert.equal(fixed.collisionAudit.hits,0);
 assert.ok(Math.hypot(...fixed.collisionAudit.rootShift)>0&&Math.hypot(...fixed.collisionAudit.rootShift)<=.500001);
 assert.deepEqual(fixed.tracks.filter(t=>t.objectId!==rig.rootId),original.tracks);
 await assert.rejects(prepareMotion(rig,{prompt:'wave',sceneCollision:{...options,maxRootShift:.001}}),/collider.*solid/i);
});

test('static collision audit refuses animated root ancestors instead of checking stale world placement',async()=>{
 const {tools}=await import('../app/src/main/assets/js/ai-motion.mjs');
 const {Group,Bone,VectorKeyframeTrack,AnimationClip}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const modelRoot=new Group(),parent=new Group(),mesh=new Group(),bone=new Bone();
 parent.name='MovingParent';modelRoot.add(parent);parent.add(mesh);mesh.add(bone);
 const state={rig,bones:new Map([[rig.rootId,bone]]),tracks:new Map()};
 const v={modelRoot,selectedObject:mesh,riggedMeshes:new Map([[mesh,state]]),componentMode:'object',animationTracks:new Map([['parent',{keyframes:[{time:0},{time:1}]}]]),animationObjectId:o=>o===parent?'parent':null};
 const previous=globalThis.__gap7Physics;globalThis.__gap7Physics={host:{getScene:()=>({bodies:[],colliders:[]})}};
 const preview=tools.find(t=>t.name==='ai_motion_preview'),host={view:()=>v,busy:()=>false};
 try{
  await assert.rejects(preview.run(host,{prompt:'wave',checkStaticCollision:true}),/animated.*ancestor/i);
  v.animationTracks.clear();
  v.importedAction={getClip:()=>new AnimationClip('move',1,[new VectorKeyframeTrack('MovingParent.position',[0,1],[0,0,0,1,0,0])])};
  await assert.rejects(preview.run(host,{prompt:'wave',checkStaticCollision:true}),/animated.*ancestor/i);
  delete v.importedAction;
  const result=await preview.run(host,{prompt:'wave',checkStaticCollision:true});assert.equal(result.collisionAudit.hits,0);
 }finally{globalThis.__gap7Physics=previous;}
});

test('local grammar rejects conflicting modifiers and keeps in-place intent explicit',async()=>{
 assert.throws(()=>motionIntent('walk slowly quickly'),/conflict|duplicate/i);
 assert.throws(()=>motionIntent('walk in place in place'),/duplicate/i);
 assert.throws(()=>motionIntent('wave in place'),/walk/i);
 const draft=characterRecipe({type:'human',controls:'{"surface":"0","rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}'});
 const made=await buildAiCharacter(draft,{prepare,textures:async()=>({})});
 const target=createRig(made.root.getObjectByName('Body').userData.scultaOriginalRig);
 const out=await prepareMotion(target,{prompt:'wave right quickly'});
 assert.ok(out.tracks.some(t=>t.objectId==='shoulder.R'));assert.ok(!out.tracks.some(t=>t.objectId==='shoulder.L'));
 assert.ok(out.duration<2);
});

test('explicit stationary local action sequence creates editable contiguous timeline with rest joins',async()=>{
 const {poseSampler}=await import('../app/src/main/assets/js/motion-core.mjs');
 const intent=motionIntent('wave left then breathe slowly then wave left');
 assert.equal(intent.sequence.length,3);
 const wave=await prepareMotion(rig,{prompt:'wave left'}),idle=await prepareMotion(rig,{prompt:'breathe slowly'});
 const seq=await prepareMotion(rig,{prompt:'wave left then breathe slowly then wave left'});
 assert.ok(Math.abs(seq.duration-(wave.duration*2+idle.duration))<1e-8);
 const at=poseSampler(seq),rest=rig.bones.find(b=>b.id==='shoulder.L').restTransform;
 assert.ok(Math.abs(at(wave.duration).get('shoulder.L').quaternion[2]-rest.quaternion[2])<1e-7);
 assert.ok(Math.abs(at(wave.duration+idle.duration+1).get('shoulder.L').quaternion[2])>.2);
 assert.ok(seq.tracks.every(t=>t.keyframes.every((k,i)=>!i||k.time>t.keyframes[i-1].time)));
 assert.throws(()=>motionIntent('walk then wave'),/stationary|walk/i);
 assert.throws(()=>motionIntent('wave then then wave'),/supported/i);
});
