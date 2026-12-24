import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {visibleArchivePages,ArchiveVisibilityCache} from '../app/src/main/assets/js/gap18-visible-archive-pages.mjs';
const m={id:'a',version:1,pages:Array.from({length:5},(_,i)=>({key:'p'+i,bytes:100,bounds:[i*3-.5,-.5,-.5,i*3+.5,.5,.5]}))};
const camera=new T.PerspectiveCamera(60,1,.1,50);camera.position.set(3,2,12);camera.lookAt(3,0,0);camera.updateMatrixWorld(true);
const pageRoot=()=>{const root=new T.Group();root.add(new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()));return root;};
test('frustum neighbors are budgeted by serialized bytes, nearest first, excluding active page',()=>{
 assert.deepEqual(visibleArchivePages(T,m,camera,[3,0,0],1,{maxPages:2,maxBytes:200}),[0,2]);
 assert.deepEqual(visibleArchivePages(T,m,camera,[3,0,0],1,{maxPages:2,maxBytes:99}),[]);
});
test('visible cache reads bounded pages, renders transient groups only, evicts and releases old GPU leases',async()=>{
 const reads=[],roots=[];const cache=new ArchiveVisibilityCache(T,{maxPages:2,maxBytes:200,load:async(i)=>{reads.push(i);const root=pageRoot();roots.push(root);return {root,bytes:100};}}),scene=new T.Scene(),authored=pageRoot();scene.add(authored);
 await cache.update(m,camera,[3,0,0],1);assert.deepEqual(reads,[0,2]);assert.equal(cache.stats().bytes,200);assert.equal(scene.children.length,1);
 let disposed=0;roots[0].children[0].geometry.addEventListener('dispose',()=>disposed++);
 assert.throws(()=>cache.render(scene,()=>{assert.equal(scene.children.length,3);throw Error('draw');}),/draw/);assert.equal(scene.children.length,1);
 camera.position.set(12,2,4);camera.lookAt(12,0,0);camera.updateMatrixWorld(true);await cache.update(m,camera,[12,0,0],4);
 assert.equal(disposed,1);assert.ok(cache.stats().bytes<=200);cache.clear();assert.equal(cache.stats().bytes,0);
});
test('stale async page is never attached, pending load cancellation does not publish',async()=>{
 let resolve;const cache=new ArchiveVisibilityCache(T,{maxPages:1,maxBytes:100,load:()=>new Promise(r=>resolve=r)});camera.position.set(3,2,12);camera.lookAt(3,0,0);camera.updateMatrixWorld(true);
 const loading=cache.update(m,camera,[3,0,0],1);await Promise.resolve();const root=pageRoot();let disposed=0;root.children[0].geometry.addEventListener('dispose',()=>disposed++);cache.clear();resolve({root,bytes:100});await loading;assert.equal(disposed,1);assert.equal(cache.stats().pages,0);
});
test('active-page identity switch fences old pending context and refreshes newest visible set',async()=>{
 let resolve;const roots=[];const cache=new ArchiveVisibilityCache(T,{maxPages:1,maxBytes:100,load:(i)=>{const root=pageRoot();roots.push(root);if(roots.length===1)return new Promise(r=>resolve=()=>r({root,bytes:100}));return Promise.resolve({root,bytes:100});}});
 camera.position.set(3,2,12);camera.lookAt(3,0,0);camera.updateMatrixWorld(true);const old=cache.update(m,camera,[3,0,0],1);await Promise.resolve();await cache.update(m,camera,[0,0,0],0);resolve();await old;await new Promise(r=>setImmediate(r));assert.equal(cache.stats().pages,1);assert.ok(!cache.entries.has(0));cache.dispose();
});
