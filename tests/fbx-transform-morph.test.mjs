import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { binaryFbx } from '../app/src/main/assets/js/binary-fbx.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';
function fixture(){const g=new T.PlaneGeometry(1,1);const tex=new T.Texture({width:2,height:2});const m=new T.Mesh(g,new T.MeshStandardMaterial({map:tex}));m.name='Fixture';return {g,tex,m};}
const pre=f=>preflight({modelRoot:f.m,animationTracks:new Map(),riggedMeshes:new Map()},'binaryfbx');
test('FBX preserves finite UV0 transform with center and repeat via exact inverse texture transform',async()=>{
 const f=fixture();f.tex.offset.set(.2,-.1);f.tex.repeat.set(2,3);f.tex.center.set(.4,.6);f.tex.rotation=.37;f.tex.wrapS=f.tex.wrapT=T.RepeatWrapping;
 assert.equal(pre(f).errors.length,0,pre(f).errors.join(' '));
 const {fbxTextureTransform}=await import('../app/src/main/assets/js/fbx-material-uv.mjs');const out=fbxTextureTransform(f.tex);
 f.tex.updateMatrix();const q=new T.Matrix3().setUvTransform(...f.tex.offset.toArray(),...f.tex.repeat.toArray(),f.tex.rotation,...f.tex.center.toArray());
 for(const coords of [[0,0],[.3,.5],[1,1]]){
  const expected=new T.Vector2(...coords).applyMatrix3(q);const actual=new T.Vector2(...coords).sub(new T.Vector2(...out.translation.slice(0,2))).rotateAround(new T.Vector2(),out.rotation[2]).multiply(new T.Vector2(out.scale[0],out.scale[1]));assert.ok(expected.distanceTo(actual)<1e-9,`${expected.toArray()} vs ${actual.toArray()}`);
 }
 f.tex.repeat.x=0;assert.match(pre(f).errors.join(' '),/positive repeat/i);
 f.tex.repeat.x=2;f.tex.wrapS=T.MirroredRepeatWrapping;assert.match(pre(f).errors.join(' '),/wrap/i);
 f.tex.wrapS=T.RepeatWrapping;f.tex.channel=1;assert.match(pre(f).errors.join(' '),/UV0/i);
});
test('FBX writes sparse normal deltas for both position+normal and normal-only vertices, rejecting malformed inputs',()=>{
 const f=fixture();f.m.material.map=null;
 const p=f.g.attributes.position.clone(),n=f.g.attributes.normal.clone();p.name='Bend';p.setZ(0,p.getZ(0)+.5);n.setXYZ(1,.2,0,.98);
 f.g.morphAttributes.position=[p];f.g.morphAttributes.normal=[n];f.m.updateMorphTargets();
 const bytes=Buffer.from(binaryFbx(f.m,[]));
 // Base normal array precedes the shape-specific array. Last Normals marker
 // must be the shape's sparse deltas, aligned to union of moved vertices.
 const marker=bytes.lastIndexOf('Normals')+'Normals'.length,count=bytes.readUInt32LE(marker+1);
 assert.equal(count,6);const values=Array.from({length:count},(_,i)=>bytes.readDoubleLE(marker+13+i*8));assert.ok(Math.abs(values[3]-.2)<1e-6);assert.ok(Math.abs(values[5]+.02)<1e-6);
 n.setX(1,NaN);assert.throws(()=>binaryFbx(f.m,[]),/normal.*delta/i);assert.match(pre(f).errors.join(' '),/normal/i);
});
