import test from 'node:test';
import assert from 'node:assert/strict';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
test('binary 7400 signature, version, and invalid scale rejection',()=>{
 const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 const bytes=binaryFbx(mesh,[]);
 assert.equal(new TextDecoder().decode(bytes.slice(0,20)),'Kaydara FBX Binary  ');
 assert.equal(new DataView(bytes.buffer).getUint32(23,true),7400);
 assert.throws(()=>binaryFbx(mesh,[],{scale:Infinity}));
});
test('multiple takes survive and a renamed subset excludes other clips',()=>{
 const m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 const track=new T.VectorKeyframeTrack(m.uuid+'.position',[0,1],[0,0,0,1,0,0]);
 const clips=['Walk','Run'].map(name=>new T.AnimationClip(name,1,[track]));
 const read=options=>new TextDecoder().decode(binaryFbx(m,clips,options));
 assert.match(read({}),/Walk\x00\x01AnimStack/);
 assert.match(read({}),/Run\x00\x01AnimStack/);
 const one=read({selected:'Walk',rename:'Stroll'});
 assert.ok(one.includes("T\x00\x01AnimCurveNode"));
 assert.match(one,/Stroll\x00\x01AnimStack/);
 assert.doesNotMatch(one,/Run\x00\x01AnimStack/);
 assert.throws(()=>read({selected:'Missing'}));
 assert.throws(()=>read({rename:'Ambiguous'}));
});

test('binary FBX does not duplicate frame-grid keys or quantized ticks',()=>{
 const m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 const track=new T.VectorKeyframeTrack(m.uuid+'.position',[0,1e-13,1/30,2/30],[0,0,0,0,0,0,1,0,0,2,0,0]);
 const bytes=binaryFbx(m,[new T.AnimationClip('Motion',2/30,[track])]);
 const raw=Buffer.from(bytes), key=Buffer.from('KeyTime');
 let search=0, curves=0;
 while((search=raw.indexOf(key,search))!==-1){
  const i=search+key.length;
  assert.equal(raw[i], 'l'.charCodeAt(0));
  const count=raw.readUInt32LE(i+1);
  assert.equal(count,3);
  const ticks=Array.from({length:count},(_,n)=>raw.readBigInt64LE(i+13+n*8));
  assert.ok(ticks.every((v,n)=>!n||v>ticks[n-1]),ticks.join(','));
  curves++;search=i;
 }
 assert.equal(curves,3);
});
