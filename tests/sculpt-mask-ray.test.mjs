import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as picking from '../app/src/main/assets/js/sculpt-mask-ray.mjs';

function fixture(){
 const geometry=new T.PlaneGeometry(2,2,80,80);
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({side:T.DoubleSide}));
 mesh.position.set(.2,-.13,.25);mesh.rotation.set(.17,-.2,.09);mesh.scale.set(1.3,.85,1.2);mesh.updateMatrixWorld();
 return mesh;
}
test('warm mask pick matches Three rays, material side, distance clipping and hidden triangle predicates',()=>{
 const mesh=fixture(),pending=[],cache=new picking.SculptMaskRayCache(fn=>pending.push(fn));
 const raycaster=new T.Raycaster(new T.Vector3(.1,.13,4),new T.Vector3(0,0,-1),0,10);
 assert.equal(cache.find(mesh,raycaster),undefined);
 cache.warm(mesh);assert.equal(pending.length,1);
 let slices=0;while(pending.length&&slices++<300)pending.shift()();
 assert.ok(slices>5&&slices<300);
 const first=raycaster.intersectObject(mesh)[0],fast=cache.find(mesh,raycaster);
 assert.equal(fast.faceIndex,first.faceIndex);
 assert.ok(first.point.distanceTo(fast.point)<1e-9);
 assert.ok(first.face.normal.distanceTo(fast.face.normal)<1e-9);
 assert.ok(cache.triangleTests<96);
 const predicate=f=>f!==first.faceIndex;
 assert.equal(cache.find(mesh,raycaster,predicate),null);
 raycaster.far=.5;
 assert.equal(cache.find(mesh,raycaster),null);
 raycaster.far=10;mesh.material.side=T.BackSide;
 assert.equal(cache.find(mesh,raycaster),null);
 mesh.material.side=T.DoubleSide;mesh.geometry.attributes.position.needsUpdate=true;
 assert.equal(cache.find(mesh,raycaster),undefined);
 cache.warm(mesh);cache.clear();pending.shift()();
 assert.equal(cache.find(mesh,raycaster),undefined);
});

test('mask acceleration refuses custom render groups or small geometry',()=>{
 const mesh=fixture(),cache=new picking.SculptMaskRayCache(fn=>fn()),ray=new T.Raycaster();
 mesh.material=[mesh.material];cache.warm(mesh);
 assert.equal(cache.find(mesh,ray),undefined);
 mesh.material=mesh.material[0];mesh.geometry=new T.PlaneGeometry();
 cache.warm(mesh);assert.equal(cache.find(mesh,ray),undefined);
});

test('warm planar picks agree at an almost exact shared grid edge',()=>{
 const mesh=new T.Mesh(new T.PlaneGeometry(2,2,96,96),new T.MeshStandardMaterial({side:T.DoubleSide}));
 mesh.updateMatrixWorld();
 const pending=[],cache=new picking.SculptMaskRayCache(fn=>pending.push(fn));
 cache.warm(mesh);while(pending.length)pending.shift()();
 const ray=new T.Raycaster(new T.Vector3(-4.4e-16,-7.59e-14,3),new T.Vector3(0,0,-1));
 const native=ray.intersectObject(mesh)[0],hit=cache.find(mesh,ray);
 assert.ok(hit&&native);
 assert.equal(hit.faceIndex,native.faceIndex);
 assert.ok(hit.point.distanceTo(native.point)<1e-10);
});

test('refitting moved sculpt vertices updates the next pick and rejects an unrelated version jump',()=>{
 const mesh=new T.Mesh(new T.PlaneGeometry(2,2,80,80),new T.MeshStandardMaterial({side:T.DoubleSide}));
 mesh.updateMatrixWorld();
 const pending=[],cache=new picking.SculptMaskRayCache(fn=>pending.push(fn));
 cache.warm(mesh);while(pending.length)pending.shift()();
 const ray=new T.Raycaster(new T.Vector3(.006,.008,2),new T.Vector3(0,0,-1));
 assert.equal(cache.find(mesh,ray).point.z,0);
 const p=mesh.geometry.attributes.position,center=40*81+40;
 p.setZ(center,.42);p.needsUpdate=true;
 assert.equal(cache.refit(mesh,new Set([center])),true);
 const picked=cache.find(mesh,ray),reference=ray.intersectObject(mesh)[0];
 assert.ok(picked.point.z>.1);
 assert.equal(picked.faceIndex,reference.faceIndex);
 assert.ok(picked.point.distanceTo(reference.point)<1e-9);
 assert.ok(cache.refittedLeaves>0&&cache.refittedLeaves<12);
 p.setZ(center,.25);p.needsUpdate=true;p.needsUpdate=true;
 assert.equal(cache.refit(mesh,new Set([center])),false);
 assert.equal(cache.find(mesh,ray),undefined);
});

test('cold ray index construction keeps all leaf faces and does not copy child triangle partitions',()=>{
 const mesh=fixture(),pending=[],cache=new picking.SculptMaskRayCache(fn=>pending.push(fn));
 const slice=Array.prototype.slice;
 const sizes=[];
 Array.prototype.slice=function(start,end){
  if(this[0]?.mid&&this.length>8)sizes.push(this.length);
  return slice.call(this,start,end);
 };
 try{cache.warm(mesh);while(pending.length)pending.shift()();}
 finally{Array.prototype.slice=slice;}
 assert.deepEqual(sizes,[]);
 const faces=cache.entry.leaves.flatMap(leaf=>leaf.faces);
 assert.deepEqual(faces.slice().sort((a,b)=>a-b),Array.from({length:mesh.geometry.index.count/3},(_,i)=>i));
});
