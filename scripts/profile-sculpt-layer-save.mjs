// Compare the exact layer metadata payload; excludes mesh and textures.
import assert from 'node:assert/strict';
import {packLayers,restoreLayers,compose} from '../app/src/main/assets/js/sculpt-layers.mjs';
const base=new Float32Array(40000*3);
const state={base,active:7,items:Array.from({length:8},(_,layer)=>{
 const delta=base.slice();
 for(let i=0;i<128;i++)delta[(layer*137+i*307)*3+1]=(layer+1)/4096;
 return {delta,name:'Layer '+(layer+1),opacity:1};
})};
const encode=v=>Buffer.from(v.buffer,v.byteOffset,v.byteLength).toString('base64');
const legacy={...state,version:2,base:encode(base),items:state.items.map(i=>({...i,delta:encode(i.delta)}))};
const packed=packLayers(state);
assert.deepEqual(restoreLayers(packed,compose(state)),state);
assert.deepEqual(restoreLayers(legacy,compose(state)),state);
console.log(JSON.stringify({legacyBytes:Buffer.byteLength(JSON.stringify(legacy)),
 sparseBytes:Buffer.byteLength(JSON.stringify(packed)),exact:true}));
