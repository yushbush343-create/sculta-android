import test from 'node:test';
import assert from 'node:assert/strict';
import { SculptSpatialIndex } from '../app/src/main/assets/js/sculpt-spatial.mjs';
test('queries match exhaustive search across negative cells and large radii',()=>{
 const p=Float32Array.from({length:3000},(_,i)=>Math.sin(i*17.13)*10);
 const index=new SculptSpatialIndex(p,0.5);
 for(const c of [[0,0,0],[-5,3,2],[10,10,10]]) for(const r of [.1,2,100]){
 const expected=[]; for(let i=0;i<p.length/3;i++) if(Math.hypot(p[i*3]-c[0],p[i*3+1]-c[1],p[i*3+2]-c[2])<r) expected.push(i);
 assert.deepEqual(index.query(c,r),expected);
 }
});
test('dirty updates relocate vertices and support undo',()=>{
 const p=new Float32Array([0,0,0, 10,0,0, -10,0,0]); const index=new SculptSpatialIndex(p,1);
 p[3]=.2; index.update([1]); assert.deepEqual(index.query([0,0,0],1),[0,1]);
 p[3]=10; index.update([1]); assert.deepEqual(index.query([0,0,0],1),[0]);
});
test('invalid inputs are rejected',()=>{
 assert.throws(()=>new SculptSpatialIndex(new Float32Array([NaN,0,0]),1));
 const index=new SculptSpatialIndex(new Float32Array([0,0,0]),1);
 assert.throws(()=>index.query([0,0,0],0)); assert.throws(()=>index.update([2]));
});
