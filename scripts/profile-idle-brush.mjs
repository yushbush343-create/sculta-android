// Paired desktop CPU timings. Excludes raycasting, rendering and index creation.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as current from '../app/src/main/assets/js/sculpt-core.mjs';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';

const file='app/src/main/assets/js/sculpt-core.mjs';
const baseline=process.argv[2];
if(!baseline)throw Error('Usage: node scripts/profile-idle-brush.mjs BASELINE');
const url=new URL('../'+file,import.meta.url);
const old=execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'})
  .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const reference=await import('data:text/javascript;base64,'+Buffer.from(old).toString('base64'));
const n=320,positions=new Float32Array(n*n*3),dabs=100;
for(let y=0;y<n;y++)for(let x=0;x<n;x++)positions.set([2*x/(n-1)-1,2*y/(n-1)-1,0],3*(y*n+x));
const radius=.16,spatialIndex=new SculptSpatialIndex(positions,radius);
const query=spatialIndex.query.bind(spatialIndex);
let calls=0;
spatialIndex.query=(...args)=>{calls++;return query(...args);};
const run=method=>{
  calls=0;
  const stroke=method.beginSculptStroke('idle'),start=performance.now();
  for(let i=0;i<dabs;i++)method.applySculptBrushSample({
    positions,spatialIndex,stroke,radius,strength:0,center:[.05+i*.003,0,0],normal:[0,0,1],
    symmetry:['x']
  });
  const ms=performance.now()-start,queries=calls;
  assert.equal(stroke.before.size,0);
  assert.equal(stroke.sampleCount,dabs);
  return {ms,queries};
};
const input=positions.slice(),samples=[[],[]],queries=[0,0];
for(let i=0;i<9;i++)for(const j of i%2?[1,0]:[0,1]){
  const sample=run([reference,current][j]);samples[j].push(sample.ms);queries[j]=sample.queries;
}
assert.deepEqual(positions,input);
assert.deepEqual(queries,[dabs*2,0]);
console.log(JSON.stringify({vertices:n*n,dabs,exact:true,queries,medianMs:samples.map(s=>s.sort((a,b)=>a-b)[4])}));
