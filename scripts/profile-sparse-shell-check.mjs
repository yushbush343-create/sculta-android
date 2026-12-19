// Local CPU benchmark: compare the exact standard Sparse worker output.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {runSparsePreviewInWorker} from '../app/src/main/assets/js/sparse-remesh.mjs';

const [commit,mode]=process.argv.slice(2);
const hierarchical=mode==='hierarchical';
if(!commit)throw Error('Usage: node scripts/profile-sparse-shell-check.mjs <baseline commit> [hierarchical]');
const file='app/src/main/assets/js/sparse-remesh.mjs',url=new URL('../'+file,import.meta.url);
const code=execFileSync('git',['show',commit+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[a-z.-]+)'/g,(_,p)=>"from '"+new URL(p,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const g=new BoxGeometry(2,1.6,1.5,8,8,8),part={positions:g.attributes.position.array,indices:g.index.array};
const funcs=[baseline.runSparsePreviewInWorker,runSparsePreviewInWorker];
const data=[[],[]],out=[];
for(let i=-5;i<15;i++)for(const k of (i%2?[1,0]:[0,1])){
 const start=performance.now();
 out[k]=await funcs[k]([part],hierarchical?16:40,hierarchical?15000:40000,false,
  {signMode:'scanline',...(hierarchical?{hierarchicalField:true,mixedCells:true}:{})});
 if(i>=0)data[k].push(performance.now()-start);
}
assert.deepEqual(out[0],out[1]);
console.log(JSON.stringify({triangles:out[1].indices.length/3,exact:true,
 medianMs:data.map(values=>+values.sort((a,b)=>a-b)[7].toFixed(2))}));
