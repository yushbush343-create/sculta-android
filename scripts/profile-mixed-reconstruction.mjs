// Paired CPU benchmark on the same sparse cube; no renderer or device timing.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';
import {reconstructSparseMixedCells as current,reconstructSparseQuads} from '../app/src/main/assets/js/sparse-sculpt-surface.mjs';

const ref=process.argv[2];
if(!ref)throw Error('Usage: node scripts/profile-mixed-reconstruction.mjs <baseline commit>');
const file='app/src/main/assets/js/sparse-sculpt-surface.mjs',url=new URL('../'+file,import.meta.url);
const source=execFileSync('git',['show',ref+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[a-z.-]+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const {reconstructSparseMixedCells:previous}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const torus=process.argv.includes('--torus');
const field=new SparseSculptVolume();
for(let z=-14;z<=14;z++)for(let y=-14;y<=14;y++)for(let x=-14;x<=14;x++){
 const d=torus?Math.hypot(Math.hypot(x-.17,y+.23)-8.1,z-.31)-2.8:
  Math.max(Math.abs(x-.17),Math.abs(y+.23),Math.abs(z-.31))-11.7;
 if(Math.abs(d)<=2)field.set(x,y,z,d);
}
const fine=reconstructSparseQuads(field,{maxQuads:5000});
const duplicateBytes=fine.points.length*3*Float32Array.BYTES_PER_ELEMENT+fine.faces.length*6*Uint32Array.BYTES_PER_ELEMENT;
const calls=[previous,current],runs=[[],[]],out=[];
for(let i=-4;i<13;i++)for(const k of (i%2?[1,0]:[0,1])){
 const time=performance.now();
 out[k]=calls[k](field,{includeShellSignature:true,maxQuads:5000});
 if(i>=0)runs[k].push(performance.now()-time);
}
assert.deepEqual(out[0],out[1]);
const median=values=>values.toSorted((a,b)=>a-b)[values.length>>1];
console.log(JSON.stringify({medianMs:runs.map(median),rawTriangles:out[1].rawTriangles,coarseCells:out[1].coarseCells,
 mixedTriangles:out[1].indices.length/3,duplicateBytes,exact:true}));
