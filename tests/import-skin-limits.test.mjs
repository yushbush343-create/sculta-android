import test from 'node:test';
import assert from 'node:assert/strict';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

function glb(attributes){
 const json=new TextEncoder().encode(JSON.stringify({asset:{version:'2.0'},meshes:[{primitives:[{attributes}]}]}));
 const size=(json.length+3)&~3, out=new Uint8Array(20+size), view=new DataView(out.buffer);
 [0x46546c67,2,out.length,size,0x4e4f534a].forEach((v,i)=>view.setUint32(i*4,v,true));
 out.fill(32,20);out.set(json,20);
 return out;
}
test('unsupported secondary skin sets stop scene import before the loader can discard them',async()=>{
 let attempts=0;
 const existing={name:'existing document'};
 const viewport=Object.assign(Object.create(ScultaViewport.prototype),{modelRoot:existing,loader:{
  parse(_bytes,_base,_resolve,reject){attempts++;reject(Error('fixture reached loader'));}
 }});
 for(const attributes of [{JOINTS_1:1,WEIGHTS_1:2},{WEIGHTS_2:2}]){
  await assert.rejects(()=>viewport.setModel(glb(attributes)),/four.*joint weights/i);
 }
 assert.equal(attempts,0);
 assert.equal(viewport.modelRoot,existing);
 await assert.rejects(()=>viewport.setModel(glb({JOINTS_0:0,WEIGHTS_0:1})),/fixture reached loader/);
 assert.equal(attempts,1);
});
