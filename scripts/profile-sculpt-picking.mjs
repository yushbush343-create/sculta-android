// CPU-only: warmed exact face/point comparisons on dense sculpt geometry.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {SculptMaskRayCache} from '../app/src/main/assets/js/sculpt-mask-ray.mjs';

const reference=process.argv[2];
const file='app/src/main/assets/js/sculpt-mask-ray.mjs';
const input=new URL('../'+file,import.meta.url);
let Previous;
if(reference){
 const source=execFileSync('git',['show',reference+':'+file],{encoding:'utf8'}).replace(
  /from '(\.\.\/vendor\/three\/build\/three.module.js)'/,(_,path)=>"from '"+new URL(path,input).href+"'");
 Previous=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).SculptMaskRayCache;
}

function profile(geometry,name){
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({side:T.DoubleSide}));
 mesh.rotation.set(.12,-.14,.08);mesh.scale.set(1.07,.94,1.13);mesh.updateMatrixWorld();
 const create=Type=>{
  const pending=[],cache=new Type(fn=>pending.push(fn)),start=performance.now();
  cache.warm(mesh);
  let maxSlice=0;
  for(let i=0;pending.length;i++){
   assert.ok(i<4000);const begin=performance.now();
   pending.shift()();maxSlice=Math.max(maxSlice,performance.now()-begin);
  }
  return {cache,ms:performance.now()-start,maxSlice};
 };
 const {cache,ms:build,maxSlice}=create(SculptMaskRayCache);
 const builds=[[],[]],slices=[[],[]];
 if(Previous)for(let i=-2;i<7;i++)for(const k of (i%2?[1,0]:[0,1])){
  const {ms,maxSlice}=create(k?SculptMaskRayCache:Previous);
  if(i>=0){builds[k].push(ms);slices[k].push(maxSlice);}
 }
 assert.ok(cache.entry);
 const rays=Array.from({length:64},(_,i)=>{
  const x=((i*23)%64+.39)/63*2.6-1.3,y=((i*41)%64+.27)/63*2.6-1.3;
  return new T.Raycaster(new T.Vector3(x,y,4),new T.Vector3(0,0,-1),0,10);
 });
 const allowed=id=>id%7!==0;
 let hits=0,maxTriangles=0;
 for(const ray of rays){
  const a=ray.intersectObject(mesh).find(hit=>allowed(hit.faceIndex)),b=cache.find(mesh,ray,allowed);
  assert.equal(a?.faceIndex,b?.faceIndex);
  if(a){hits++;assert.ok(a.point.distanceTo(b.point)<1e-9);}
  maxTriangles=Math.max(cache.triangleTests,maxTriangles);
 }
 assert.ok(hits>5&&hits<rays.length);
 const functions=[ray=>ray.intersectObject(mesh).find(hit=>allowed(hit.faceIndex)),ray=>cache.find(mesh,ray,allowed)];
 const timings=[[],[]];
 for(let i=-2;i<9;i++)for(const k of (i%2?[1,0]:[0,1])){
  const begin=performance.now();
  for(const ray of rays)functions[k](ray);
  if(i>=0)timings[k].push(performance.now()-begin);
 }
 console.log(JSON.stringify({name,vertices:geometry.attributes.position.count,triangles:geometry.index.count/3,
  hits,misses:rays.length-hits,buildMs:+build.toFixed(2),maxSliceMs:+maxSlice.toFixed(2),
  ...(Previous?{medianBuildMs:builds.map(a=>+a.sort((x,y)=>x-y)[3].toFixed(2)),
   medianLongestSliceMs:slices.map(a=>+a.sort((x,y)=>x-y)[3].toFixed(2))}:{}),maxTriangles,exact:true,
  median64RaysMs:timings.map(a=>+a.sort((x,y)=>x-y)[4].toFixed(2))}));
 mesh.material.dispose();geometry.dispose();
}
profile(new T.PlaneGeometry(2,2,96,96),'plane');
profile(new T.TorusGeometry(.73,.27,72,144),'torus');
profile(new T.SphereGeometry(1,150,125),'sphere');
