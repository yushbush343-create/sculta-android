import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bend} from '../app/src/main/assets/js/guided.mjs';

const cage={points:[[-1,-1,0],[1,-1,0],[1,1,0],[-1,1,0]],edges:[],faces:[[0,1,2,3]]};
test('retopology stress preview can twist a selected axis and return precisely to neutral',()=>{
 const geometry=new BoxGeometry(2,2,2),original=structuredClone(cage);
 const zero=bend(cage,geometry,0,{mode:'twist',degrees:0});
 assert.deepEqual(zero,{peak:0,hot:[],points:cage.points});
 const twist=bend(cage,geometry,0,{mode:'twist',degrees:90});
 assert.deepEqual(twist.points[0],cage.points[0]);
 assert.ok(Math.abs(twist.points[1][1])<1e-6&&Math.abs(twist.points[1][2]+1)<1e-6);
 assert.ok(twist.peak>0&&twist.hot.length>0);
 assert.deepEqual(cage,original);
 assert.throws(()=>bend(cage,geometry,0,{mode:'twist',degrees:160}),/angle/i);
});

test('stress scan locates the highest strain over both motions without editing the cage',async()=>{
 const {scanStress}=await import('../app/src/main/assets/js/guided.mjs');
 const geometry=new BoxGeometry(2,2,2),original=structuredClone(cage);
 const result=scanStress(cage,geometry,0);
 const cases=['bend','twist'].flatMap(mode=>Array.from({length:24},(_,i)=>{
  const degrees=(i+1)*5;
  return {mode,degrees,peak:bend(cage,geometry,0,{mode,degrees}).peak};
 }));
 assert.deepEqual(result,cases.sort((a,b)=>b.peak-a.peak)[0]);
 assert.deepEqual(cage,original);
});
