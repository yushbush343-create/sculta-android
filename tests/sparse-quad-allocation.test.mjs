import test from 'node:test';
import assert from 'node:assert/strict';
import {SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';
import {reconstructSparseQuads} from '../app/src/main/assets/js/sparse-sculpt-surface.mjs';

test('voxel quad reconstruction does not allocate flattened JS copies of its dense output',()=>{
 const field=new SparseSculptVolume();
 for(let z=-4;z<=4;z++)for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++)
  field.set(x,y,z,Math.max(Math.abs(x),Math.abs(y),Math.abs(z))-2.5);
 const canonical=reconstructSparseQuads(field);
 const {flat,flatMap}=Array.prototype;
 let flattenCalls=0;
 try{
  Array.prototype.flat=function(...args){if(typeof this[0]?.[0]==='number')flattenCalls++;return flat.apply(this,args);};
  Array.prototype.flatMap=function(...args){if(this[0]?.length===4)flattenCalls++;return flatMap.apply(this,args);};
  assert.deepEqual(reconstructSparseQuads(field),canonical);
 }finally{Array.prototype.flat=flat;Array.prototype.flatMap=flatMap;}
 assert.equal(flattenCalls,0);
});
