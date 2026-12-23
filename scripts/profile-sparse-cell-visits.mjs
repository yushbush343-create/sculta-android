// CPU-only reconstruction benchmark; the bitset payload excludes Map metadata.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {SparseCellVisits,SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';
import * as current from '../app/src/main/assets/js/sparse-sculpt-surface.mjs';

const reference=process.argv[2];
if(!reference)throw Error('Usage: node scripts/profile-sparse-cell-visits.mjs <baseline commit>');
const file='app/src/main/assets/js/sparse-sculpt-surface.mjs',url=new URL('../'+file,import.meta.url);
const text=execFileSync('git',['show',reference+':'+file],{encoding:'utf8'}).replace(/from '(\.\/[a-z.-]+)'/g,(_,path)=>"from '"+new URL(path,url).href+"'");
const baseline=await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
const field=new SparseSculptVolume();
for(let z=-20;z<=20;z++)for(let y=-20;y<=20;y++)for(let x=-20;x<=20;x++){
 const distance=Math.hypot(x-.17,y+.23,z-.31)-16.2;
 if(Math.abs(distance)<=3)field.set(x,y,z,distance);
}
const coverage=new SparseCellVisits(200000,'Coverage fixture exceeded limits.');
for(const [x,y,z,d] of field.samples())if(d<0)
 for(const dx of [0,1])for(const dy of [0,1])for(const dz of [0,1])coverage.mark(x-dx,y-dy,z-dz);
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
function chunkLookups(module,method){
 const get=field.get,readCell=field.readCell;
 let calls=0,oneBlockCells=0;
 field.get=function(...args){calls++;return get.apply(this,args);};
 field.readCell=function(x,y,z,result){
  if([x,y,z].every(v=>(v&7)!==7))oneBlockCells++;
  return readCell.call(this,x,y,z,result);
 };
 try{module[method](field,{maxCells:50000,maxQuads:10000});}
 finally{delete field.get;delete field.readCell;}
 return {scalar:calls,batched:oneBlockCells,total:calls+oneBlockCells};
}
for(const method of ['reconstructSparseSurface','reconstructSparseQuads']){
 const runs=[[],[]],out=[],modules=[baseline,current];
 for(let i=-4;i<13;i++)for(const k of (i%2?[1,0]:[0,1])){
  const start=performance.now();
  out[k]=modules[k][method](field,{maxCells:50000,maxQuads:10000});
  if(i>=0)runs[k].push(performance.now()-start);
 }
 assert.deepEqual(out[0],out[1]);
 if(out[1].visitedCells)assert.equal(out[1].visitedCells,coverage.size);
 console.log(JSON.stringify({method,medianMs:runs.map(median),exact:true,coverage:coverage.stats,
  chunkLookups:modules.map(module=>chunkLookups(module,method)),outputFaces:out[1].faces?.length??out[1].indices.length/3}));
}
