// Desktop CPU fixture, with exact output checks. Excludes raycasting and WebGL.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as current from '../app/src/main/assets/js/sculpt-core.mjs';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';
const baseline=process.argv[2];
if(!baseline)throw Error('Usage: node scripts/profile-neighbor-brush.mjs BASELINE');
const file='app/src/main/assets/js/sculpt-core.mjs',url=new URL('../'+file,import.meta.url);
const old=execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'})
 .replace(/from '(\.\/[^']+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const reference=await import('data:text/javascript;base64,'+Buffer.from(old).toString('base64'));
const n=320,positions=new Float32Array(n*n*3),neighbors=[],radius=.023;
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const i=y*n+x;
 positions.set([2*x/(n-1)-1,2*y/(n-1)-1,.008*Math.sin(x*.4)*Math.cos(y*.4)],3*i);
 neighbors[i]=[...(x?[i-1]:[]),...(x+1<n?[i+1]:[]),...(y?[i-n]:[]),...(y+1<n?[i+n]:[])];
}
const run=method=>{
 const p=positions.slice(),index=new SculptSpatialIndex(p,radius),stroke=method.beginSculptStroke('smooth');
 let writes=0;
 const start=performance.now();
 for(let j=0;j<100;j++)writes+=method.applySculptBrushSample({
  positions:p,spatialIndex:index,stroke,neighbors,brush:'smooth',
  center:[-.32+j*.006,-.23+j*.004,0],normal:[0,0,1],radius,strength:.6
 }).changedCount;
 return {p,writes,ms:performance.now()-start};
};
const before=run(reference),after=run(current);
assert.deepEqual(before.p,after.p);
assert.equal(before.writes,after.writes);
const samples=[[],[]];
for(let i=0;i<9;i++)for(const j of i%2?[1,0]:[0,1])samples[j].push(run([reference,current][j]).ms);
console.log(JSON.stringify({vertices:n*n,dabs:100,writes:after.writes,exact:true,
  positionSnapshotBytesAvoided:positions.byteLength*100,medianMs:samples.map(s=>s.sort((a,b)=>a-b)[4])}));
