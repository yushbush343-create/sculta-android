// CPU-only: measure unsigned field sampling and print a stable sample digest.
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {prepareSparseField} from '../app/src/main/assets/js/sparse-mesh-field.mjs';

const g=new BoxGeometry(1.8,1.6,1.5,4,4,4),src=g.attributes.position;
const p=[],ids=new Map(),remap=Uint32Array.from({length:src.count},(_,i)=>{
 const a=[src.getX(i),src.getY(i),src.getZ(i)],key=a.join(',');
 if(!ids.has(key)){ids.set(key,p.length/3);p.push(...a);}
 return ids.get(key);
});
const mesh={positions:Float32Array.from(p),indices:Uint32Array.from(g.index.array,v=>remap[v])};
const settings={band:2,voxelSize:.065,origin:[.014,-.021,.031],signMode:'scanline'};
let plan;
for(let i=0;i<10;i++)plan=prepareSparseField(mesh,settings);
const ms=[];
for(let i=0;i<30;i++){
 const t=performance.now();plan=prepareSparseField(mesh,settings);ms.push(performance.now()-t);
}
ms.sort((a,b)=>a-b);
const hash=createHash('sha256');
for(const sample of plan.field.samples())hash.update(JSON.stringify(sample)+'\n');
console.log(JSON.stringify({visits:plan.triangleVisits,samples:plan.field.stats.samples,
 medianMs:+((ms[14]+ms[15])/2).toFixed(2),sha256:hash.digest('hex')}));
