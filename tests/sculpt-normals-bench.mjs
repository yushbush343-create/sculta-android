// Run after vendor setup: node tests/sculpt-normals-bench.mjs
// CPU-only comparison; excludes support-level Android GPU and input costs.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {SculptNormalCache} from '../app/src/main/assets/js/sculpt-normals.mjs';

const segments=256,cached=new PlaneGeometry(4,4,segments,segments),reference=cached.clone();
const moved=new Set();
for(let y=110;y<130;y++)for(let x=110;x<130;x++)moved.add(y*(segments+1)+x);
const cache=new SculptNormalCache(),cold=[],local=[],full=[];
const dab=(g,step)=>{
 const p=g.attributes.position;
 for(const v of moved)p.setZ(v,(step%7-3)*.02);
 p.needsUpdate=true;
};
const measure=(dst,fn)=>{const t=performance.now();fn();dst.push(performance.now()-t);};
for(let i=0;i<5;i++) {
 const fresh=new SculptNormalCache();
 measure(cold,()=>fresh.update(cached,moved));
}
for(let n=0;n<125;n++){
 dab(cached,n);dab(reference,n);
 if(n%2){measure(local,()=>cache.update(cached,moved));measure(full,()=>reference.computeVertexNormals());}
 else {measure(full,()=>reference.computeVertexNormals());measure(local,()=>cache.update(cached,moved));}
}
assert.deepEqual(cached.attributes.normal.array,reference.attributes.normal.array);
const median=series=>series.slice().sort((a,b)=>a-b)[Math.floor(series.length/2)].toFixed(2);
console.log(`${cached.attributes.position.count} vertices · ${cached.index.count/3} triangles · ${moved.size} moved per dab`);
console.log(`CPU-only median: ${median(full.slice(25))} ms full, ${median(local.slice(25))} ms local, ${median(cold)} ms cold; normals identical.`);
