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

test('export copies can separate opposite UV handedness without changing corners or source vertices',()=>{
  const src=new T.PlaneGeometry();
  src.attributes.uv.setXY(3,0,1);
  const before=src.index.array.slice();
  const result=studioGeometry(src,{splitMirrors:true});
  assert.deepEqual(src.index.array,before);
  assert.equal(src.attributes.position.count,4);
  assert.equal(result.attributes.position.count,6);
  const t=result.attributes.tangent;
  for(let i=0;i<before.length;i++){
    const target=result.index.getX(i);
    for(const key of ['uv','position','normal']){
      const a=src.attributes[key],b=result.attributes[key];
      for(let n=0;n<a.itemSize;n++)assert.equal(a.getComponent(before[i],n),b.getComponent(target,n));
    }
    assert.equal(t.getW(target),i<3?1:-1);
  }
  src.attributes.uv.array.fill(0);
  assert.throws(()=>studioGeometry(src,{splitMirrors:true}),/collapsed/i);
});

test('export copies reject invalid indices, zero-length normals and incomplete faces',()=>{
  for(const kind of ['index','normal','incomplete']){
    const src=new T.PlaneGeometry();
    if(kind==='index')src.index.setX(1,12);
    if(kind==='normal')src.attributes.normal.setXYZ(0,0,0,0);
    if(kind==='incomplete')src.setIndex([0,1,2,3]);
    assert.throws(()=>studioGeometry(src,{splitMirrors:true}),/index|normal|triangle/i,kind);
  }
});

test('scene export only gathers visible, authored parts, enforces limits and catches stale edits',async()=>{
  const {paintedParts,partGuard}=await import('../app/src/main/assets/js/surface-roblox.mjs');
  const data=new WeakMap(),group=new T.Group(),sub=new T.Group();
  function box(parent,authored=true){
    const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:new T.Texture()}));
    parent.add(mesh);
    if(authored)data.set(mesh.material.map,{});
    return mesh;
  }
  group.add(sub);sub.visible=false;
  box(sub);box(group,false);
  assert.throws(()=>paintedParts(group,data),/paint/i);
  const a=box(group),b=box(group);
  assert.deepEqual(paintedParts(group,data),[a,b]);
  for(const change of [()=>a.position.x++,()=>b.geometry.attributes.uv.needsUpdate=true,
    ()=>a.material.map.needsUpdate=true,()=>b.material.color.set('#131b25'),
    ()=>sub.visible=true,()=>b.material.map=new T.Texture()]){
    const check=partGuard(paintedParts(group,data),()=>paintedParts(group,data));
    check();change();
    assert.throws(check,/changed/i);
  }
  for(let i=0;i<8;i++)box(group);
  assert.throws(()=>paintedParts(group,data),/eight|8/);
});

test('batch conversion observes cancellation before loading Three export resources',async()=>{
  const {studioParts}=await import('../app/src/main/assets/js/surface-roblox.mjs');
  const material=new T.MeshStandardMaterial({map:new T.Texture()});
  const mesh=new T.Mesh(new T.BoxGeometry(),material);
  const aborted=AbortSignal.abort(new DOMException('Cancel export','AbortError'));
  await assert.rejects(studioParts(mesh,new WeakMap([[material.map,{}]]),256,aborted),/Cancel export/);
});

test('constant vertex colors on imported parts fold into linear material factors without modifying paint',async()=>{
  const {studioMaterial}=await import('../app/src/main/assets/js/surface-roblox.mjs');
  const mesh=new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial({vertexColors:true,opacity:.75}));
  mesh.material.color.setRGB(.4,.5,1);
  const rgba=new T.Uint8BufferAttribute([128,51,255,170,128,51,255,170,128,51,255,170,128,51,255,170],4,true);
  mesh.geometry.setAttribute('color',rgba);
  const copy=studioMaterial(mesh);
  assert.equal(copy.vertexColors,false);
  assert.ok(Math.abs(copy.color.r-.4*128/255)<1e-6&&Math.abs(copy.color.g-.1)<1e-6&&copy.color.b===1);
  assert.equal(copy.opacity,.5);
  assert.equal(mesh.material.color.g,.5);
  assert.equal(mesh.material.opacity,.75);
  assert.ok(mesh.material.vertexColors);
  rgba.setX(0,.1);
  assert.throws(()=>studioMaterial(mesh),/varying vertex/i);
  mesh.geometry.deleteAttribute('color');
  assert.throws(()=>studioMaterial(mesh),/vertex color/i);
});

test('two-pass transparent rendering can refresh GPU programs during export, edits still invalidate it',async()=>{
  const {partGuard}=await import('../app/src/main/assets/js/surface-roblox.mjs');
  const m=new T.MeshPhysicalMaterial({map:new T.Texture(),side:T.DoubleSide,transparent:true});
  const mesh=new T.Mesh(new T.PlaneGeometry(),m);
  const check=partGuard([mesh],()=>[mesh]);
  for(const side of [T.BackSide,T.FrontSide]){
    m.side=side;
    m.needsUpdate=true;
  }
  m.side=T.DoubleSide;
  check();
  m.transmission=.9;
  assert.throws(check,/changed/i);
});
