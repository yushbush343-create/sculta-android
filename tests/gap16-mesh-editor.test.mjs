import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {packSharedMesh,prepareSharedMesh,installSharedMesh} from '../app/src/main/assets/js/gap16-mesh.mjs';
import {sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
function fixture(){
 const mesh=new Mesh(new BoxGeometry(),new MeshBasicMaterial());const root=new Group();root.add(mesh);
 const v={modelRoot:root,modifierStacks:new Map(),riggedMeshes:new Map(),componentMode:'object',swaps:[],swapSurfaces(next){this.swaps.push(mesh.geometry);mesh.geometry=next[0].geometry;}};
 return {v,mesh};
}
test('collaborative position payload applies indexed static mesh exactly with existing UV, material and undo geometry preserved',async()=>{
 const a=fixture(),b=fixture(),source=a.mesh.geometry;
 for(let i=0;i<source.attributes.position.count;i++)source.attributes.position.setX(i,source.attributes.position.getX(i)+.25);
 const bytes=await packSharedMesh(a.v,a.mesh),hash=await sha256(bytes),original=b.mesh.geometry,mat=b.mesh.material;
 const next=await prepareSharedMesh(b.v,b.mesh,bytes,hash);installSharedMesh(b.v,b.mesh,next,original);
 assert.deepEqual(b.mesh.geometry.attributes.position.array,source.attributes.position.array);
 assert.deepEqual(b.mesh.geometry.attributes.uv.array,original.attributes.uv.array);
 assert.deepEqual(b.mesh.geometry.index.array,original.index.array);
 assert.equal(b.mesh.material,mat);assert.equal(b.v.swaps[0],original);
 assert.equal(b.mesh.geometry.boundingBox.min.x,-.25);
});
test('different topology, corrupted content, or protected/layered geometry cannot swap',async()=>{
 const a=fixture(),b=fixture(),bytes=await packSharedMesh(a.v,a.mesh),hash=await sha256(bytes);
 b.mesh.geometry.index.array[0]=1;
 await assert.rejects(prepareSharedMesh(b.v,b.mesh,bytes,hash),/topology/i);
 b.mesh.geometry.index.array[0]=0;
 await assert.rejects(prepareSharedMesh(b.v,b.mesh,bytes,'f'.repeat(64)),/hash/i);
 b.mesh.userData.scultaMask=new Float32Array(b.mesh.geometry.attributes.position.count);
 await assert.rejects(packSharedMesh(b.v,b.mesh),/mask/i);
 assert.equal(b.v.swaps.length,0);
});

test('changing positions during asynchronous hash validation refuses a stale replacement',async()=>{
 const a=fixture(),b=fixture(),bytes=await packSharedMesh(a.v,a.mesh),hash=await sha256(bytes);
 const candidate=prepareSharedMesh(b.v,b.mesh,bytes,hash);
 b.mesh.geometry.attributes.position.setX(0,123);
 await assert.rejects(candidate,/changed/i);
 assert.equal(b.mesh.geometry.attributes.position.getX(0),123);
 assert.equal(b.v.swaps.length,0);
});
