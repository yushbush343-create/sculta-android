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
