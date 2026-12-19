import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

test('adaptive capture borrows packed float attributes and uint32 indices without conversion',()=>{
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 g.setIndex(new THREE.Uint32BufferAttribute([0,1,2],1));
 for(const [key,width] of [['color',4],['uv',2],['uv1',2]])
  g.setAttribute(key,new THREE.BufferAttribute(new Float32Array(3*width).fill(.5),width));
 const mesh=new THREE.Mesh(g);
 const data=ScultaViewport.prototype.adaptiveMeshData(mesh);
 for(const [src,key] of [['position','positions'],['color','colors'],['uv','uv'],['uv1','uv1']])
  assert.strictEqual(data[key],g.attributes[src].array);
 assert.strictEqual(data.indices,g.index.array);
});

test('adaptive capture unpacks normalized colors, strided UV and 16-bit indices',()=>{
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 g.setIndex(new THREE.Uint16BufferAttribute([0,1,2],1));
 g.setAttribute('color',new THREE.Uint8BufferAttribute([255,128,0,255,0,0,255,128,0,255,0,255],4,true));
 const interleaved=new THREE.InterleavedBuffer(new Float32Array([9,0,0,9,1,0,9,0,1]),3);
 g.setAttribute('uv',new THREE.InterleavedBufferAttribute(interleaved,2,1));
 const mesh=new THREE.Mesh(g);
 const data=ScultaViewport.prototype.adaptiveMeshData(mesh);
 assert.deepEqual(data.indices,new Uint32Array([0,1,2]));
 const wire=ScultaViewport.prototype.adaptiveMeshData(mesh,{packed:true});
 assert.equal(wire.indices,g.index.array);
 assert.deepEqual(data.colors,Float32Array.from([1,128/255,0,1,0,0,1,128/255,0,1,0,1]));
 assert.deepEqual(data.uv,new Float32Array([0,0,1,0,0,1]));
});

test('neighbor data are reused through position edits but invalidated after index edits and swaps',()=>{
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));
 g.setIndex([0,1,2,1,3,2]);
 const mesh=new THREE.Mesh(g),view=Object.assign(Object.create(ScultaViewport.prototype),{topologyByObject:new Map()});
 const first=view.getSculptNeighbors(mesh);
 assert.deepEqual(first,[[1,2],[0,2,3],[1,0,3],[1,2]]);
 g.attributes.position.setZ(1,.4);g.attributes.position.needsUpdate=true;
 assert.equal(view.getSculptNeighbors(mesh),first);
 g.index.array.set([0,1,3,0,3,2]);g.index.needsUpdate=true;
 const second=view.getSculptNeighbors(mesh);
 assert.notEqual(second,first);
 assert.ok(second[0].includes(3)&&!second[1].includes(2));
 g.setIndex([0,2,3,0,3,1]);
 assert.notEqual(view.getSculptNeighbors(mesh),second);
});

test('viewport adaptive history evicts oldest entries at an 8 MiB aggregate payload',()=>{
 const state={sculptUndoHistory:[],sculptRedoHistory:[],clearAdaptiveTopology(){},recordAction(){}};
 for(let i=0;i<10;i++){
  const run={before:new Uint8Array(512*1024),after:new Uint8Array(512*1024)};
  ScultaViewport.prototype.recordSculptEdit.call(state,{id:i,mesh:{},adaptiveDelta:[['fixture',{runs:[run]}]]});
 }
 assert.deepEqual(state.sculptUndoHistory.map(entry=>entry.id),[2,3,4,5,6,7,8,9]);
});
