import test from 'node:test';
import assert from 'node:assert/strict';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import {outfit,fit,advance,detach,reset,defaults,resolveCollision} from '../app/src/main/assets/js/wardrobe.mjs';
import {Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
test('ellipsoid collision projects out and leaves exterior alone',()=>{
 const center=new Vector3(),radius=new Vector3(1,2,1);
 const p=new Vector3(0,1,0);
 resolveCollision(p,center,radius);
 assert.equal(p.y,2);
 p.y=4;
 resolveCollision(p,center,radius);
 assert.equal(p.y,4);
});
for(const kind of ['human','stylized','creature']) test(kind+' fitting survives repeated playback',()=>{
 const mesh=baseMesh({kind,width:125,legs:75,head:125});
 const state=fit(mesh,{...defaults,hair:kind==='stylized'?'curves':'cards',wind:80});
 assert.equal(outfit(mesh),state);
 assert.equal(state.parts.length,2);
 const arrays=state.parts.map(p=>p.mesh.geometry.attributes.position.array);
 const original=arrays.map(a=>a.slice());
 for(let i=0;i<240;i++){
   mesh.position.x=.2*Math.sin(i*.14);
   advance(mesh,state,1/60,true);
 }
 state.parts.forEach((part,i)=>{
   assert.equal(arrays[i],part.mesh.geometry.attributes.position.array);
   assert.ok(arrays[i].every(x=>Number.isFinite(x)&&Math.abs(x)<8));
   assert.notDeepEqual(arrays[i],original[i]);
   assert.ok(part.pins.every(j=>part.points[j].distanceTo(part.rest[j])<1e-6));
   assert.ok(part.mesh.geometry.index.count>0);
 });
 reset(mesh,state);
 assert.deepEqual(arrays,original);
 assert.throws(()=>fit(mesh,{...defaults,length:Infinity}));
 assert.equal(outfit(mesh),state);
 detach(mesh);
 assert.equal(outfit(mesh),undefined);
});

test('film simulation restores the exact live drape',async()=>{
 const {saveDrape}=await import('../app/src/main/assets/js/wardrobe.mjs');
 const mesh=baseMesh({kind:'human'}),state=fit(mesh,defaults);
 advance(mesh,state,.05,true);
 const position=state.parts[1].mesh.geometry.attributes.position.array;
 const before=position.slice(),time=state.time;
 const restore=saveDrape(mesh,state);
 advance(mesh,state,.05,true);
 assert.notDeepEqual(position,before);
 restore();
 assert.equal(state.time,time);
 assert.deepEqual(position,before);
});
