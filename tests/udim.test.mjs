import test from 'node:test';
import assert from 'node:assert/strict';
import {tileLayout,moveFaces,tileUV,atlasUV,sourceUV,validateLayout,activeUV} from '../app/src/main/assets/js/udim.mjs';

const raw=Float32Array.from([0,0,1,0,0,1,2,-1,3,-1,2,0,9,-9,10,-9,9,-8]);
test('sparse UDIM coordinates map to numbered pages, with glTF V down and exact tile borders',()=>{
  const l=tileLayout(raw,256);
  assert.deepEqual(l.tiles,[1001,1013,1100]);
  assert.deepEqual(sourceUV(l),raw);
  const atlas=atlasUV(l,256);
  assert.ok(atlas.every(x=>x>0&&x<1));
  for(let i=0;i<atlas.length;i+=2){
    const tile=l.faces[Math.floor(i/6)];
    const [x,y]=tileUV(l,tile,256,atlas[i],atlas[i+1]);
    assert.ok(Math.abs(l.local[i]-x)<1e-6&&Math.abs(l.local[i+1]-y)<1e-6);
  }
  assert.equal(activeUV(l,1013)[0],-4);
  assert.equal(activeUV(l,1013)[6],0);
  assert.doesNotThrow(()=>validateLayout(JSON.parse(JSON.stringify(l)),atlas,256));
});
test('move a whole chart without rescaling, retire empty pages and reject stale project UVs',()=>{
  const l=tileLayout(raw,256);
  const next=moveFaces(l,[1],1021);
  assert.deepEqual(next.tiles,[1001,1021,1100]);
  assert.deepEqual(l.faces,[1001,1013,1100]);
  assert.deepEqual(next.local,l.local);
  assert.deepEqual(sourceUV(next).slice(6,12),Float32Array.of(0,-2,1,-2,0,-1));
  const existing=atlasUV(l,256);
  existing[2]=.6;
  assert.throws(()=>validateLayout(l,existing,256),/changed/);
  assert.throws(()=>moveFaces(l,[0],1000),/1001/);
  assert.throws(()=>validateLayout({...l,tiles:[1001]},existing,256),/invalid/i);
});
test('crossing, unsupported coordinates, large pages and excessive occupancy fail before allocation',()=>{
  assert.throws(()=>tileLayout([0,0,1.1,0,0,.5],256),/crosses/);
  assert.throws(()=>tileLayout([NaN,0,1,0,0,1],256),/invalid/i);
  assert.throws(()=>tileLayout([-2,0,-1,0,-1,1],256),/range/);
  assert.throws(()=>tileLayout(raw,1024),/512/);
  const input=Array.from({length:5},(_,i)=>[i,0,i+1,0,i,1]).flat();
  assert.throws(()=>tileLayout(input,256),/four/);
});
