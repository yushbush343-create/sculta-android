// Reference signed sphere shell in voxel units. No meshing or Android claims.
import assert from 'node:assert/strict';
import {SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';

const radius=48,band=1,edge=radius+band,coordinates=[],distances=[];
for(let z=-edge;z<=edge;z++)for(let y=-edge;y<=edge;y++)for(let x=-edge;x<=edge;x++){
 const d=Math.hypot(x,y,z)-radius;
 if(Math.abs(d)<=band){coordinates.push(x,y,z);distances.push(d);}
}
const xyz=Int32Array.from(coordinates),sdf=Float32Array.from(distances);
const ms=[];let field;
for(let i=0;i<12;i++){
 field=new SparseSculptVolume({maxChunks:2048});
 const now=performance.now();field.writeBatch(xyz,sdf);
 if(i>=3)ms.push(performance.now()-now);
}
assert.equal(field.get(47,0,0),-1);
assert.equal(field.get(48,0,0),0);
assert.equal(field.get(49,0,0),1);
assert.equal(field.get(0,0,0),undefined);
assert.equal(field.stats.samples,sdf.length);
console.log(JSON.stringify({radius,band,...field.stats,denseBytes:(2*edge+1)**3*4,
 inputBytes:xyz.byteLength+sdf.byteLength,medianWriteMs:+ms.sort((a,b)=>a-b)[4].toFixed(1)}));
