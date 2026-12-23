import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,PlaneGeometry,Mesh} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {capture,bake} from '../app/src/main/assets/js/bake.mjs';
import {cageSnapshot,projectBake} from '../app/src/main/assets/js/bake-projection.mjs';
const plane=(z=0,steps=1)=>new Mesh(new PlaneGeometry(1,1,steps,steps).translate(0,0,z));
const sample=({pixels,size},x=8,y=8)=>[...pixels.slice((y*size+x)*4,(y*size+x+1)*4)];
const box=new Mesh(new BoxGeometry(1,1,.5));
const src=capture(box);
const low=plane(.25);
const run=(mode,options={})=>projectBake(src,low,16,mode,options);

test('known slab reconstructs world bounds, thickness, signed height and flat tangent normals',async()=>{
  assert.deepEqual(sample(await run('position')),[135,135,255,255]);
  assert.deepEqual(sample(await run('thickness')),[85,85,85,255]);
  assert.deepEqual(sample(await run('height')),[128,128,128,255]);
  assert.deepEqual(sample(await run('ray-normal')),[128,128,255,255]);
  for(const [mode,expected] of [['ao',255],['curvature',0],['normal',128]]){
    const pixels=await bake(src,low,16,mode);
    assert.equal(sample({pixels,size:16})[0],expected);
  }
  await assert.rejects(projectBake(capture(low),low,16,'thickness'),/closed|exit/i);
});

test('high relief projects onto a two-face target, freezes source, checks cage and offsets',async()=>{
  const high=plane(.06,32),p=high.geometry.attributes.position;
  for(let i=0;i<p.count;i++)p.setZ(i,.06+.025*Math.sin(p.getY(i)*12));
  high.geometry.computeVertexNormals();
  const target=plane(),source=capture(high);
  high.position.z=10;
  const automatic=await projectBake(source,target,16,'ray-normal',{front:.1});
  assert.ok(sample(automatic)[1]<100);
  assert.ok(sample(automatic,8,12)[1]>150);
  assert.equal(automatic.stats.hits,256);
  await assert.rejects(projectBake(source,target,16,'ray-normal',{front:.01}),/miss/i);
  const mesh=plane(.14);
  const cage=cageSnapshot(mesh);
  mesh.position.z=1;
  const custom=await projectBake(source,target,16,'ray-normal',{cage,front:.01});
  assert.deepEqual(custom.pixels,automatic.pixels);
  await assert.rejects(projectBake(source,target,16,'position',{cage:cageSnapshot(box)}),/topology/i);
  await assert.rejects(projectBake(source,target,16,'position',{cage:cageSnapshot(plane(-.2))}),/inside|inward/i);
  const skew=plane(.1);skew.position.x=.4;
  await assert.rejects(projectBake(source,target,16,'position',{cage:cageSnapshot(skew)}),/skew/i);
});

test('projection measures partial misses, limits repair and dilates only the chosen gutter',async()=>{
  const target=plane(),uv=target.geometry.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,.25+uv.getX(i)*.5,.25+uv.getY(i)*.5);
  const sharp=await projectBake(capture(plane()),target,16,'position',{padding:0});
  assert.equal(sample(sharp,3)[3],0);
  const padded=await projectBake(capture(plane()),target,16,'position',{padding:2});
  assert.equal(sample(padded,2)[3],255);
  assert.equal(sample(padded,1)[3],0);
  const shifted=plane();shifted.position.x=1/16;
  const result=await projectBake(capture(shifted),plane(),16,'ray-normal',{repair:1});
  assert.equal(result.stats.misses,16);
  assert.equal(result.stats.repaired,16);
  assert.equal(sample(result,0)[3],255);
  const raw=await projectBake(capture(shifted),plane(),16,'ray-normal',{repair:0,padding:8});
  assert.equal(sample(raw,0)[3],0);
  await assert.rejects(run('position',{padding:33}),/padding/i);
});

test('reject stale edits, cancellation, overlapping or collapsed charts and unbounded sampling',async()=>{
  const mesh=plane(.25);
  await assert.rejects(projectBake(src,mesh,32,'position',{},()=>{mesh.position.y++;}),/changed/);
  await assert.rejects(run('position',{signal:AbortSignal.abort()}),/abort/i);
  const flat=plane();flat.geometry.attributes.uv.array.fill(0);
  await assert.rejects(projectBake(src,flat,16,'position'),/collapsed/i);
  await assert.rejects(projectBake(src,box,16,'position'),/overlap/i);
  await assert.rejects(run('position',{front:5}),/distance/i);
});

test('four samples crossing the shared diagonal contribute exactly once each',async()=>{
  const result=await run('position',{supersample:true});
  for(let i=0;i<16;i++){
    const v=Math.round(255*(i+.5)/16);
    assert.deepEqual(sample(result,i,i),[v,v,255,255]);
  }
});

test('coincident geometry encodes exact neutral displacement at every pixel',async()=>{
  const high=plane(.25,6),target=plane(.25);
  for(const obj of [high,target]){
    obj.rotation.set(.43,.23,.65);
    obj.position.set(1.12,-2.1,.75);
  }
  const image=await projectBake(capture(high),target,32,'height');
  assert.ok(image.pixels.every((v,i)=>i%4===3?v===255:v===128));
});
