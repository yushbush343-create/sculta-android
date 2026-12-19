// Paired desktop kernel timings. Excludes grid setup, picking and rendering.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as current from '../app/src/main/assets/js/sculpt-core.mjs';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';

const baseline=process.argv[2];
if(!baseline)throw Error('Usage: node scripts/profile-active-brush.mjs BASELINE');
const file='app/src/main/assets/js/sculpt-core.mjs',url=new URL('../'+file,import.meta.url);
const source=execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'})
  .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const reference=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const n=321,base=new Float32Array(n*n*3),radius=.105,dabs=80;
for(let y=0;y<n;y++)for(let x=0;x<n;x++)
  base.set([2*x/(n-1)-1,2*y/(n-1)-1,0],3*(y*n+x));

function run(api,symmetry,center){
  const positions=base.slice(),spatialIndex=new SculptSpatialIndex(positions,radius);
  const query=spatialIndex.query.bind(spatialIndex),stroke=api.beginSculptStroke('active');
  let queries=0,writes=0;
  spatialIndex.query=(...args)=>{queries++;return query(...args);};
  const start=performance.now();
  for(let i=0;i<dabs;i++)writes+=api.applySculptBrushSample({
    positions,spatialIndex,stroke,radius,center:center(i),normal:[0,0,1],
    strength:.15,pressure:.7,geometryRadius:1.415,symmetry
  }).changedCount;
  return {positions,queries,writes,ms:performance.now()-start};
}
for(const [key,symmetry,center] of [
  ['single',[],i=>[-.7+.017*i,.25,0]],
  ['coincidentXY',['x','y'],()=>[0,0,0]]
]){
  const runReference=run(reference,symmetry,center),runCurrent=run(current,symmetry,center);
  assert.ok(runCurrent.writes>0);
  assert.equal(runReference.writes,runCurrent.writes);
  assert.deepEqual(runReference.positions,runCurrent.positions);
  const samples=[[],[]];
  for(let i=0;i<9;i++)for(const j of i%2?[1,0]:[0,1])
    samples[j].push(run([reference,current][j],symmetry,center).ms);
  console.log(JSON.stringify({key,vertices:n*n,dabs,writes:runCurrent.writes,exact:true,
    queries:[runReference.queries,runCurrent.queries],medianMs:samples.map(s=>s.sort((a,b)=>a-b)[4])}));
}
