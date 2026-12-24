import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {FileSceneArchive,MemorySceneArchiveBackend,packStaticPage,unpackStaticPage} from '../app/src/main/assets/js/gap18-file-scene.mjs';
const make=(n=20)=>{const root=new T.Group(),g=new T.BoxGeometry(),m=new T.MeshStandardMaterial({color:0x995533});for(let i=0;i<n;i++){const o=new T.Mesh(g.clone(),m.clone());o.name='Building'+i;o.position.set(i,0,0);root.add(o);}return root;};
test('archive creates private bounded pages, reads only requested page, commits edited page and restores full scene exactly',async()=>{
 const root=make(),backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:4,maxPageBytes:32768,maxArchiveBytes:1024*1024});
 const manifest=await archive.create(root,'Town');assert.equal(manifest.pages.length,5);assert.equal(backend.reads,0);assert.ok(manifest.pages.every(p=>p.bytes<=32768));
 const page=await archive.load(manifest.id,2);assert.equal(backend.reads,1);assert.equal(page.root.children.length,4);assert.equal(page.root.children[0].name,'Building8');
 page.root.children[0].position.x+=.25;const next=await archive.commitPage(manifest.id,2,page.root,manifest.version);assert.equal(next.version,2);
 const full=await archive.materialize(manifest.id,{maxResidentBytes:1024*1024});assert.equal(full.root.children.length,20);assert.equal(full.root.children[8].position.x,8.25);
 assert.deepEqual(full.root.children[0].geometry.attributes.uv.array,root.children[0].geometry.attributes.uv.array);
 await assert.rejects(archive.commitPage(manifest.id,2,page.root,1),/conflict/i);
 await assert.rejects(archive.materialize(manifest.id,{maxResidentBytes:100}),/budget/i);
});
test('abort/corrupt/oversize pages cannot publish or mutate existing archive',async()=>{
 const root=make(),backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:4,maxPageBytes:32768});
 const ctl=new AbortController();await assert.rejects(archive.create(root,'Abort',{signal:ctl.signal,onProgress:()=>ctl.abort()}),{name:'AbortError'});assert.equal(backend.manifests.size,0);assert.equal(backend.staged.size,0);
 const m=await archive.create(root,'Keep');const old=await archive.load(m.id,0);old.root.children[0].material.map=new T.Texture();await assert.rejects(archive.commitPage(m.id,0,old.root,m.version),/unsupported/i);
 const current=await archive.load(m.id,0);assert.equal(current.root.children[0].material.map,null);assert.equal((await backend.manifest(m.id)).version,1);
 backend.pages.get(m.pages[0].key)[20]^=255;await assert.rejects(archive.load(m.id,0),/hash/i);
});
test('static page roundtrip preserves original typed geometry, per-instance transforms and material color exactly',async()=>{
 const root=make(3);root.children[0].geometry=root.children[1].geometry;root.children[1].scale.set(-2,1,1);root.children[1].rotation.z=.3;
 const {bytes}=packStaticPage(T,root.children),out=unpackStaticPage(T,bytes);assert.equal(out.children.length,3);assert.equal(out.children[0].geometry,out.children[1].geometry,'shared buffers preserved');
 assert.deepEqual(out.children[1].quaternion.toArray(),root.children[1].quaternion.toArray());assert.deepEqual(out.children[1].scale.toArray(),[-2,1,1]);
 assert.deepEqual(out.children[1].material.color.toArray(),root.children[1].material.color.toArray());
 assert.deepEqual(out.children[1].geometry.index.array,root.children[1].geometry.index.array);
});
test('archive rejects unsupported authoring data, bounded page grouping backs off, stale capture does not publish',async()=>{
 const root=make(12),backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:12,maxPageBytes:4096,maxArchiveBytes:32768});
 const m=await archive.create(root,'Bounded');assert.ok(m.pages.length>1);assert.ok(m.pages.every(p=>p.bytes<=4096));
 root.children[0].userData.scultaMask=new Float32Array(24);await assert.rejects(archive.create(root,'Invalid'),/unsupported/i);delete root.children[0].userData.scultaMask;
 let progress=false;await assert.rejects(archive.create(root,'Stale',{onProgress:()=>progress=true,current:()=>{if(progress)throw Error('stale');}}),/stale/);
 assert.equal(backend.manifests.size,1);assert.equal(backend.staged.size,0);
});
test('spatial archive groups nearby meshes, exposes verified bounds and updates bounds on commit',async()=>{
 const root=make(8);[7,0,6,1,5,2,4,3].forEach((x,i)=>root.children[i].position.x=x*10);
 const backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:2,maxPageBytes:32768});
 const m=await archive.create(root,'Spatial',{spatial:true});assert.ok(m.pages.every(p=>Array.isArray(p.bounds)&&p.bounds.length===6&&p.bounds[3]-p.bounds[0]<12));
 const p=await archive.load(m.id,0);assert.ok(Math.abs(p.root.children[0].position.x-p.root.children[1].position.x)<=10);
 p.root.children[0].position.x=1000;const edited=await archive.commitPage(m.id,0,p.root,m.version);assert.ok(edited.pages[0].bounds[3]>1000);
});
test('nested static hierarchy preserves local transforms, group visibility, shared typed textures and exact material channels',async()=>{
 const root=new T.Group(),group=new T.Group();group.name='House';group.position.set(10,2,3);group.rotation.y=.3;root.add(group);
 const rooms=new T.Group();rooms.name='Rooms';rooms.scale.set(2,1,.75);group.add(rooms);
 const pixels=Uint8Array.of(255,0,0,255,0,255,0,255,0,0,255,255,120,30,8,255),tex=new T.DataTexture(pixels,2,2,T.RGBAFormat,T.UnsignedByteType);tex.colorSpace=T.SRGBColorSpace;tex.repeat.set(2,3);tex.wrapS=T.RepeatWrapping;tex.needsUpdate=true;
 const geo=new T.BoxGeometry(),mat=new T.MeshStandardMaterial({map:tex,roughness:.6});for(let i=0;i<3;i++){const mesh=new T.Mesh(geo,mat);mesh.name='Part'+i;mesh.position.x=i;rooms.add(mesh);}rooms.children[2].visible=false;
 const backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:4,maxPageBytes:32768});const m=await archive.create(root,'House',{spatial:true});assert.equal(m.pages.length,1);assert.equal(m.pages[0].meshes,3);
 const p=await archive.load(m.id,0),out=p.root.children[0];assert.equal(out.name,'House');assert.deepEqual(out.position.toArray(),group.position.toArray());assert.deepEqual(out.quaternion.toArray(),group.quaternion.toArray());
 const restored=out.children[0];assert.deepEqual(restored.scale.toArray(),rooms.scale.toArray());assert.equal(restored.children.length,3);assert.equal(restored.children[2].visible,false);assert.equal(restored.children[0].geometry,restored.children[1].geometry);assert.equal(restored.children[0].material.map,restored.children[1].material.map);
 const map=restored.children[0].material.map;assert.deepEqual(map.image.data,pixels);assert.deepEqual(map.repeat.toArray(),[2,3]);assert.equal(map.colorSpace,T.SRGBColorSpace);assert.equal(map.wrapS,T.RepeatWrapping);
});
test('archive deduplicates image source bytes while preserving independent sampler objects; rejects nonopaque texture payloads',async()=>{
 const root=make(2),pixels=new Uint8Array(4*4*4).fill(255),a=new T.DataTexture(pixels,4,4),b=a.clone();b.repeat.set(3,2);
 root.children[0].material.map=a;root.children[1].material.map=b;
 const backend=new MemorySceneArchiveBackend(),archive=new FileSceneArchive(T,backend,{pageMeshes:2,maxPageBytes:32768});const m=await archive.create(root,'Aliased image');const page=await archive.load(m.id,0),x=page.root.children[0].material.map,y=page.root.children[1].material.map;
 assert.notEqual(x,y);assert.equal(x.image.data,y.image.data);assert.deepEqual(y.repeat.toArray(),[3,2]);
 pixels[3]=1;await assert.rejects(archive.create(root,'Alpha'),/texture alpha/i);
 assert.equal(backend.manifests.size,1);
});
