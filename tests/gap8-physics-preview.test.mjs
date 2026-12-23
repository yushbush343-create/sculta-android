import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Mesh,MeshBasicMaterial,Group,PerspectiveCamera} from 'three';
import {recipe} from '../app/src/main/assets/js/effects-core.mjs';
import {preparePhysicsPreview} from '../app/src/main/assets/js/effects-film.mjs';
import init from 'jolt-physics/wasm-compat';
import {createWorld} from '../app/src/main/assets/js/physics-core.mjs';
import {parseWav} from '../app/src/main/assets/js/audio-core.mjs';
const J=await init();
const run=async(config,last,fps,captureContacts,captureContactMotion)=>{
 const world=createWorld(J,config,{captureContacts,captureContactMotion}),poses=[],contacts=[];
 try {
 for(let i=0;i<=last;i++){while(world.steps<i*config.fps/fps){world.step();contacts.push(...world.drainContacts());}poses.push(world.transforms().get('Body'));}
 return {poses,contacts,contactEventsSupported:world.contactEventsSupported,step:0};
 }finally{world.dispose();}
};
test('baked Jolt live preview moves the chosen mesh and restores exact original pose; WAV has observed contact',async()=>{
 const mesh=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial()),root=new Group();root.add(mesh);mesh.position.set(0,.5,0);root.updateMatrixWorld(true);
 const camera=new PerspectiveCamera();camera.position.set(0,1,5);camera.updateMatrixWorld(true);
 const o=recipe({collider:'sphere',lift:4,first:0,last:59,contactSound:'surface',contactSurface:'metal',contactMinSpeed:.1});
 const p=await preparePhysicsPreview({camera,studio:{options:{fps:30},floor:{position:{y:0}}}},mesh,o,{simulate:run});
 const start=mesh.position.clone(),rot=mesh.quaternion.clone();assert.ok(p.contacts.some(c=>c.type==='contact'));
 p.pose(0);assert.ok(mesh.position.y>start.y);p.pose(1);assert.ok(mesh.position.y<start.y+3);p.restore();assert.deepEqual(mesh.position.toArray(),start.toArray());assert.deepEqual(mesh.quaternion.toArray(),rot.toArray());
 const wav=parseWav(p.wav);const contact=p.contacts.find(c=>c.type==='contact'),first=Math.round(contact.time*wav.rate);
 assert.ok(wav.channels[0].subarray(0,first).every(x=>x===0));assert.ok(wav.channels[0].subarray(first).some(x=>Math.abs(x)>1e-5));
});
test('motion controls normalized and passed to real Jolt worker config',async()=>{
 const o=recipe({contactFrictionGain:.4,contactRollingGain:.2,contactSlideSpeed:3,contactSpinSpeed:2});
 assert.equal(o.contactFrictionGain,.4);assert.equal(o.contactSlideSpeed,3);assert.equal(o.contactSpinSpeed,2);
 assert.throws(()=>recipe({contactFrictionGain:2}));assert.throws(()=>recipe({contactSlideSpeed:101}));
});
