// CPU-only encoding measurement; counts hierarchy metadata, not texture or GLB bytes.
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {startLevels,subdivide,commitDetail,packLevels,unpackLevels} from '../app/src/main/assets/js/multires.mjs';

const state=startLevels(new T.PlaneGeometry(2,2,32,32));
subdivide(state,'smooth');
subdivide(state,'smooth');
const geometry=state.levels.at(-1).geometry;
for(let i=0;i<36;i++){
 const index=geometry.attributes.position.count-1-i*49;
 geometry.attributes.position.setZ(index,.006+i*.0004);
}
commitDetail(state,2);
const samples=[[],[]],serialized=[];
for(let i=-4;i<15;i++)for(const flag of (i%2?[1,0]:[0,1])){
 const start=performance.now();
 serialized[flag]=JSON.stringify(packLevels(state,{compactDetail:!!flag}));
 const ms=performance.now()-start;
 if(i>=0)samples[flag].push(ms);
}
const [dense,compact]=serialized.map(json=>unpackLevels(JSON.parse(json)));
for(let i=0;i<state.levels.length;i++){
 assert.deepEqual(dense.levels[i].detail,compact.levels[i].detail);
 assert.deepEqual(dense.levels[i].geometry.attributes.position.array,compact.levels[i].geometry.attributes.position.array);
}
console.log(JSON.stringify({vertices:geometry.attributes.position.count,triangles:geometry.index.count/3,
 encodedBytes:serialized.map(x=>Buffer.byteLength(x)),medianMs:samples.map(r=>r.sort((a,b)=>a-b)[7]),exact:true}));
