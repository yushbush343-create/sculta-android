import test from 'node:test';
import assert from 'node:assert/strict';
import {CameraPageFollower,nearestArchivePage} from '../app/src/main/assets/js/gap18-camera-pages.mjs';
const manifest={id:'town',version:1,pages:[{bounds:[0,0,0,5,5,5]},{bounds:[10,0,0,15,5,5]},{bounds:[20,0,0,25,5,5]}]};
test('nearest page is deterministic and hysteresis holds adjacent current page near boundary',()=>{
 assert.equal(nearestArchivePage(manifest,[23,0,0],0),2);
 assert.equal(nearestArchivePage(manifest,[7.6,0,0],0),0);
 assert.equal(nearestArchivePage(manifest,[9,0,0],0),1);
});
test('follower deduplicates loads, pins selection/dirty, aborts stale camera requests and keeps newest target',async()=>{
 let current=0,position=[11,0,0],pinned=false;const requests=[];
 const follow=new CameraPageFollower({manifest:()=>manifest,current:()=>current,target:()=>position,pinned:()=>pinned,load:(i,{signal,validate})=>new Promise((resolve,reject)=>requests.push({i,signal,validate,finish:()=>{if(signal.aborted||!validate())return reject(new DOMException('Aborted','AbortError'));current=i;resolve();}}))});
 const first=follow.tick();await Promise.resolve();assert.equal(requests[0].i,1);await follow.tick();assert.equal(requests.length,1);
 position=[23,0,0];await follow.tick();assert.equal(requests[0].signal.aborted,true);requests[0].finish();await first;
 await Promise.resolve();const latest=follow.tick();await Promise.resolve();requests[1].finish();await latest;await new Promise(r=>setImmediate(r));assert.equal(current,2);
 pinned=true;position=[1,0,0];await follow.tick();assert.equal(requests.length,2);follow.dispose();
});
