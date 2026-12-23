// Compare exact connectivity and adaptive worker output with a Git reference.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSculptConnectivity} from '../app/src/main/assets/js/sculpt-connectivity.mjs';
import {runTopologyJob} from '../app/src/main/assets/js/sculpt-topology-worker.mjs';
const sourceDir='app/src/main/assets/js/',ref=process.argv[2],segments=Number(process.argv[3]??96);
if(!ref||!Number.isInteger(segments)||segments<4||segments>140)
 throw Error('Usage: node tests/sculpt-connectivity-bench.mjs REFERENCE_GIT_REV [SEGMENTS=96]');
const temp=await mkdtemp(join(tmpdir(),'sculta-connectivity-bench-'));
try{
 for(const name of ['sculpt-connectivity.mjs','sculpt-dyntopo.mjs','sculpt-topology-worker.mjs','mesh-edit-core.mjs']){
  const code=execFileSync('git',['show',ref+':'+sourceDir+name],{encoding:'utf8'});
  const local=code.replace(/from '\.\/([^']+)'/g,(match,dep)=>
    ['sculpt-connectivity.mjs','sculpt-dyntopo.mjs','mesh-edit-core.mjs'].includes(dep)?match:
      "from '"+new URL('../'+sourceDir+dep,import.meta.url).href+"'");
  await writeFile(join(temp,name),local);
 }
 const reference=await import(pathToFileURL(join(temp,'sculpt-connectivity.mjs')));
 const worker=await import(pathToFileURL(join(temp,'sculpt-topology-worker.mjs')));
 const n=segments+1,positions=new Float32Array(n*n*3),indices=new Uint32Array(segments*segments*6);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const at=(j*n+i)*3;
  positions[at]=2*i/segments-1;positions[at+1]=2*j/segments-1;
  positions[at+2]=.03*Math.sin(i*.13)*Math.cos(j*.17);
  if(i<segments&&j<segments){
   const v=j*n+i;indices.set([v,v+1,v+n,v+1,v+n+1,v+n],6*(j*segments+i));
  }
 }
 const job={mesh:{positions,indices},options:{center:[0,0,0],radius:.2,targetLength:.055,maxOperations:4}};
 const compare=(before,after)=>{
  assert.deepEqual(after(),before());
  for(let i=0;i<3;i++){before();after();}
  const times=[[],[]];
  for(let i=0;i<16;i++)for(const j of [i%2,1-i%2]){
   const begin=performance.now();[before,after][j]();times[j].push(performance.now()-begin);
  }
  return times.map(a=>+(a.sort((x,y)=>x-y).slice(7,9).reduce((x,y)=>x+y)/2).toFixed(2));
 };
 console.log(JSON.stringify({vertices:n*n,indices:indices.length,
  connectivityMs:compare(()=>reference.buildSculptConnectivity(positions,indices),()=>buildSculptConnectivity(positions,indices)),
  fullJobMs:compare(()=>worker.runTopologyJob(job),()=>runTopologyJob(job))}));
}finally{await rm(temp,{recursive:true,force:true});}
