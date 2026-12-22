import test from 'node:test';
import assert from 'node:assert/strict';
import {mapBytes,studioSize,studioGeometry,bundle} from '../app/src/main/assets/js/surface-roblox.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';

const pair=Uint8Array.of(0,51,105,255,255,255,178,255,0,51,105,255,255,255,178,255);
const white={r:1,g:1,b:1};
const pixel=(name,overrides={},src=pair)=>[...mapBytes(name,src,2,1,{color:white,opacity:1,roughness:.5,metalness:.25,...overrides}).pixels];

test('Studio PNG conversion decodes color before averaging and premultiplies coverage',()=>{
  assert.deepEqual(pixel('ColorMap'),[188,190,147]);
  const halves=Uint8Array.of(255,0,0,0,0,255,0,255,0,255,0,255,255,0,0,0);
  assert.deepEqual(pixel('ColorMap',{opacity:.5},halves),[0,255,0,64]);
  assert.deepEqual(pixel('ColorMap',{color:{r:.5,g:.5,b:.5}},new Uint8Array(16).fill(255)),[188,188,188]);
  assert.deepEqual(pixel('ColorMap',{opacity:0}),[188,190,147,0]);
});

test('Studio maps keep G roughness, B metalness and positive green tangent normals',()=>{
  assert.deepEqual(pixel('RoughnessMap'),[77]);
  assert.deepEqual(pixel('MetalnessMap'),[35]);
  const normal=Uint8Array.of(128,255,128,255,128,128,255,255,128,255,128,255,128,128,255,255);
  const n=pixel('NormalMap',{},normal);
  assert.ok(n[0]>=127&&n[0]<=129&&n[1]===218&&n[2]===218,n);
  assert.deepEqual(pixel('NormalMap',{},null),[128,128,255]);
  assert.deepEqual(pixel('RoughnessMap',{},null),[128]);
  assert.throws(()=>pixel('AO'),/map/i);
  assert.throws(()=>pixel('ColorMap',{},new Uint8Array(4)),/pixel/i);
});

test('Studio budgets avoid enlargement and include non-power-of-two atlas gutters',()=>{
  assert.equal(studioSize(1032,1024),1024);
  assert.equal(studioSize(520,1024),512);
  assert.equal(studioSize(512,256),256);
  assert.equal(studioSize(256,1024),256);
  assert.throws(()=>studioSize(8192,512));
  assert.throws(()=>studioSize(512,42));
  const p=new Uint8Array(3*3*4).fill(255);
  for(let i=0;i<3;i++)p[4*(i*3+1)+1]=0;
  assert.deepEqual([...mapBytes('RoughnessMap',p,3,2,{roughness:1}).pixels],[170,170,170,170]);
});

test('Studio copy computes tangents on an isolated UV0 mesh, rejecting collapsed or repeated UVs',()=>{
  const src=new T.BoxGeometry(),copy=studioGeometry(src);
  assert.ok(!src.attributes.tangent);
  assert.deepEqual(src.attributes.uv.array,copy.attributes.uv.array);
  assert.equal(copy.attributes.tangent.itemSize,4);
  assert.deepEqual(copy.groups,[]);
  src.attributes.uv.setXY(0,-1,1);
  assert.throws(()=>studioGeometry(src),/0.*1/);
  const fold=new T.PlaneGeometry();
  fold.attributes.uv.setXY(3,0,1);
  assert.throws(()=>studioGeometry(fold),/mirrored/);
  src.attributes.uv.array.fill(0);
  assert.throws(()=>studioGeometry(src),/degenerate|collapsed/i);
});

test('Asset archive is deterministic, bounded and never accepts user paths',()=>{
  const files={'Mesh.glb':pair,'ColorMap.png':pair};
  assert.deepEqual(bundle(files),bundle(files));
  assert.throws(()=>bundle({'../path.png':pair}),/name/);
  assert.throws(()=>bundle(files,128),/limit/);
});
