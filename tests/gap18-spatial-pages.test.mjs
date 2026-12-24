import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ScenePageIndex} from '../app/src/main/assets/js/gap18-spatial-pages.mjs';
function fixture(n=128){const root=new T.Group(),geometry=new T.BoxGeometry(),material=new T.MeshStandardMaterial();for(let i=0;i<n;i++){const o=new T.Mesh(geometry,material);o.position.set((i%16)-8,0,-Math.floor(i/16)*4);root.add(o);}const camera=new T.PerspectiveCamera(45,1,.1,50);camera.position.set(0,2,6);camera.lookAt(0,0,-8);camera.updateMatrixWorld(true);return {root,camera,geometry,material};}
test('spatial pages select bounded nearest visible meshes; never hide selected or unsupported authored data',async()=>{
 const {root,camera}=fixture(),index=new ScenePageIndex(T,{pageSize:8,batchSize:16,yieldFrame:()=>Promise.resolve()});
 const selected=root.children[100],unsafe=root.children[101];unsafe.material=new T.MeshStandardMaterial({transparent:true});
 await index.prepare(root);const stats=index.stats();assert.equal(stats.indexed,127);assert.ok(stats.pages>1);
 let visible;index.render(root,camera,selected,{triangles:12*8},()=>{visible=root.children.filter(o=>o.visible);assert.ok(visible.includes(selected));assert.ok(visible.includes(unsafe));});
 assert.ok(visible.length<=10);assert.ok(root.children.every(o=>o.visible));assert.ok(index.stats().hidden>100);
 assert.throws(()=>index.render(root,camera,selected,{triangles:12},()=>{throw Error('render failure');}),/render failure/);assert.ok(root.children.every(o=>o.visible));
});
test('moved or replaced geometry is not hidden based on a stale page; page build cancels and source stays visible',async()=>{
 const {root,camera}=fixture(),index=new ScenePageIndex(T,{pageSize:8,batchSize:10,yieldFrame:()=>Promise.resolve()});await index.prepare(root);
 const changed=root.children[120];changed.position.set(0,0,0);changed.updateMatrixWorld(true);
 index.render(root,camera,null,{triangles:0},()=>assert.ok(changed.visible,'stale transform cannot remain culled'));
 index.clear();let release;const waiting=new ScenePageIndex(T,{batchSize:8,yieldFrame:()=>new Promise(r=>release=r)});
 const pending=waiting.prepare(root);await new Promise(r=>setImmediate(r));waiting.clear();release();await pending;
 waiting.render(root,camera,null,{triangles:0},()=>assert.ok(root.children.every(o=>o.visible)));assert.equal(waiting.stats().indexed,0);
});
