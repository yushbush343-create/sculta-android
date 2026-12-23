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

test('binary FBX writes relative and absolute blend shapes with packed or indexed keys',()=>{
 const m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 for(const relative of [true,false]){
  const g=m.geometry,p=g.attributes.position;
  const delta=relative?new T.Float32BufferAttribute(Array(p.array.length).fill(0),3):p.clone();
  delta.name='Jaw';delta.setY(0,delta.getY(0)+.25);
  const empty=relative?new T.Float32BufferAttribute(Array(p.array.length).fill(0),3):p.clone();
  empty.name='No motion';
  g.morphAttributes.position=[delta,empty]; g.morphTargetsRelative=relative;m.updateMorphTargets();
  const a=new T.NumberKeyframeTrack(m.uuid+'.morphTargetInfluences',[0,1],[0,0, .5,0]);
  const b=new T.NumberKeyframeTrack(m.uuid+'.morphTargetInfluences[Jaw]',[0,1],[0,1],T.InterpolateDiscrete);
  const raw=Buffer.from(binaryFbx(m,[new T.AnimationClip('Packed',1,[a]),new T.AnimationClip('Indexed',1,[b])]));
  assert.match(raw.toString(),/Jaw\x00\x01Geometry/);
  assert.doesNotMatch(raw.toString(),/No motion/);
  const first=raw.indexOf('DeformPercent');
  assert.ok(first>0);
  const marker=raw.indexOf('FullWeights');
  assert.equal(raw.readDoubleLE(marker+'FullWeights'.length+13),100);
  let offset=-1;
  for(const [weight,flag] of [[50,4],[100,2]]) {
   offset=raw.indexOf('KeyValueFloat',offset+1);
   const at=offset+'KeyValueFloat'.length,count=raw.readUInt32LE(at+1);
   assert.equal(raw.readFloatLE(at+13+(count-1)*4),weight);
   const flags=raw.indexOf('KeyAttrFlags',offset)+'KeyAttrFlags'.length;
   assert.equal(raw.readInt32LE(flags+13),flag);
  }
  delta.setX(0,Infinity);
  assert.throws(()=>binaryFbx(m,[]),/shape deltas/);
 }
});

test('binary FBX turns stay true between keys when a bone swings past a right angle',()=>{
 const m=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()),N=12,times=Array.from({length:N+1},(_,k)=>k/30);
 // Past 90 degrees about Y, and right through the pole where X and Z change places.
 for(const [x,z] of [[.4,-.3],[.02,.01],[0,0]]){
  const values=times.flatMap((_,k)=>new T.Quaternion().setFromEuler(new T.Euler(x+.02*k,T.MathUtils.degToRad(43+100*k/N),z)).toArray());
  const track=new T.QuaternionKeyframeTrack(m.uuid+'.quaternion',times,values),raw=Buffer.from(binaryFbx(m,[new T.AnimationClip('Swing',N/30,[track])]));
  const read=(name,size,get)=>{const out=[];let at=0;const key=Buffer.from(name);while((at=raw.indexOf(key,at))!==-1){const i=at+key.length,count=raw.readUInt32LE(i+1);out.push(Array.from({length:count},(_,n)=>get(i+13+n*size)));at=i;}return out;};
  const ticks=read('KeyTime',8,i=>Number(raw.readBigInt64LE(i))/46186158000),curves=read('KeyValueFloat',4,i=>raw.readFloatLE(i));
  assert.equal(curves.length,3);
  const at=(c,t)=>{const T_=ticks[c];let k=1;while(k<T_.length-1&&T_[k]<t) k++;const s=(t-T_[k-1])/(T_[k]-T_[k-1]);return T.MathUtils.degToRad(curves[c][k-1]+(curves[c][k]-curves[c][k-1])*s);};
  const true_=track.createInterpolant();let worst=0;
  for(let t=0;t<N/30;t+=1/240) worst=Math.max(worst,new T.Quaternion().setFromEuler(new T.Euler(at(0,t),at(1,t),at(2,t),'ZYX')).angleTo(new T.Quaternion().fromArray(true_.evaluate(t))));
  assert.ok(worst<T.MathUtils.degToRad(.6),`off by ${T.MathUtils.radToDeg(worst).toFixed(1)} degrees`);
 }
});

test('binary FBX keeps a glowing material glowing',()=>{
 const glow=new T.MeshStandardMaterial({emissive:0x80ffff,emissiveIntensity:.7});
 const text=new TextDecoder().decode(binaryFbx(new T.Mesh(new T.BoxGeometry(),glow),[]));
 assert.match(text,/EmissiveColor/);
 assert.match(text,/EmissiveFactor/);
 const dull=new TextDecoder().decode(binaryFbx(new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()),[]));
 assert.doesNotMatch(dull,/Emissive/);
});
