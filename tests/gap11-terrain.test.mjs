import test from 'node:test';
import assert from 'node:assert/strict';
import {heightfield,hydraulicErosion,thermalErosion,drainage,climate,ecosystem,meshTerrain,sampleHeightfield} from '../app/src/main/assets/js/pg-terrain.mjs';
import {terrainNodes} from '../app/src/main/assets/js/pg-terrain-nodes.mjs';

const sum=a=>a.reduce((s,x)=>s+x,0);
const field=(width,height,fn)=>({width,height,origin:[0,0],spacing:1,heights:Float32Array.from({length:width*height},(_,i)=>fn(i%width,Math.floor(i/width))),fields:{}});
test('height generation and ridged controls use global deterministic sample coordinates',()=>{
 const p={width:17,height:17,originX:0,originZ:0,spacing:1,amplitude:4};
 const a=heightfield(p,42), b=heightfield({...p,originX:16},42);
 assert.deepEqual(a,heightfield(p,42));
 assert.notDeepEqual(a.heights,heightfield(p,43).heights);
 assert.notDeepEqual(a.heights,heightfield({...p,ridge:1},42).heights);
 for(let j=0;j<17;j++)assert.equal(a.heights[j*17+16],b.heights[j*17]);
 assert.throws(()=>heightfield({...p,width:2049},42),/width/);
 assert.equal(sampleHeightfield(a,0,0),a.heights[0]);
 assert.equal(sampleHeightfield(a,-1,0),null);
});
test('hydraulic erosion conserves sediment/terrain and water accounting; no source mutation',()=>{
 const f=field(25,25,(x,z)=>6-x*.15+Math.sin(z*.4)), before=f.heights.slice();
 const e=hydraulicErosion(f,{steps:32,rain:.025,evaporation:.02,closed:true});
 assert.deepEqual(f.heights,before);assert.notDeepEqual(e.heights,before);
 assert.ok(e.fields.waterDepth.every(x=>x>=0&&Number.isFinite(x)));
 assert.ok(e.fields.sediment.every(x=>x>=0&&Number.isFinite(x)));
 assert.ok(Math.abs(sum(e.heights)+sum(e.fields.sediment)-sum(before))<.002);
 assert.ok(Math.abs(sum(e.fields.waterDepth)-e.metrics.rain+e.metrics.evaporated+e.metrics.outflow)<.002);
 const c=new AbortController();c.abort();assert.throws(()=>hydraulicErosion(f,{},c.signal),/abort|cancel/i);
});
test('thermal transport reduces a peak without creating mass',()=>{
 const f=field(17,17,(x,z)=>x===8&&z===8?12:0);
 const e=thermalErosion(f,{steps:30,talus:.3,rate:.75});
 assert.ok(e.heights[144]<4);
 assert.ok(Math.abs(sum(e.heights)-sum(f.heights))<1e-4);
 assert.ok(e.heights.every(x=>x>=0));
});
test('priority flood connects depressions and flats to outlets and conserves runoff',()=>{
 const f=field(9,9,(x,z)=>x===0||z===0||x===8||z===8?0:5-(x===4&&z===4?4:0));
 const d=drainage(f,{seaLevel:0,riverThreshold:3});
 assert.ok(d.fields.lakeDepth[40]>=4);
 const q=d.downstream;
 for(let i=0;i<81;i++){let seen=new Set(),j=i;while(j>=0){assert.ok(!seen.has(j));seen.add(j);j=q[j];}}
 assert.equal(sum(d.fields.flow.filter((_,i)=>q[i]<0)),81);
});
test('climate uses elevation, transitions normalized, deterministic ecosystem with competition',()=>{
 const f=field(33,33,(x,z)=>x*.3);
 const c=climate(f,{baseTemperature:.8,lapseRate:.04,seaLevel:-1},7);
 assert.ok(c.fields.temperature[0]>c.fields.temperature[32]);
 const weights=['biomeWater','biomeGrass','biomeForest','biomeDesert','biomeSnow','biomeRock'];
 for(let i=0;i<c.heights.length;i++)assert.ok(Math.abs(weights.reduce((s,k)=>s+c.fields[k][i],0)-1)<1e-6);
 const e=ecosystem(c,{spacing:2,density:.8,years:20},7);
 assert.deepEqual(e,ecosystem(c,{spacing:2,density:.8,years:20},7));
 assert.ok(e.placements.length>3);
 for(let i=0;i<e.placements.length;i++){const a=e.placements[i];for(let j=0;j<i;j++){const b=e.placements[j];assert.ok(Math.hypot(a.x-b.x,a.z-b.z)>=2-1e-6);}}
});
test('chunk mesh normals agree on shared seams, geometry finite and indexed',()=>{
 const f=climate(heightfield({width:33,height:17},5),{},5);
 const m=meshTerrain(f,{chunkSize:16});
 assert.ok(m.parts.length>=2);
 const seen=new Map();
 for(const p of m.parts.filter(p=>p.material==='terrain')) {
   assert.ok(p.positions.every(Number.isFinite));assert.ok(p.indices.every(i=>i<p.positions.length/3));assert.ok(p.normals.every(Number.isFinite));
   for(let i=0;i<p.positions.length;i+=3){const key=Array.from(p.positions.slice(i,i+3)).join(',');const n=Array.from(p.normals.slice(i,i+3));if(seen.has(key))assert.deepEqual(n,seen.get(key));else seen.set(key,n);}
 }
 assert.ok(seen.size===f.width*f.height);
});
test('terrain node chain can build actual geometry, not metadata-only',()=>{
 const f=terrainNodes.terrainHeightfield.run({params:{width:17,height:17},inputs:{},seed:4}).heightfield;
 const e=terrainNodes.terrainThermal.run({params:{steps:4},inputs:{heightfield:f},seed:4}).heightfield;
 const m=terrainNodes.terrainMesh.run({params:{},inputs:{heightfield:e},seed:4}).geometry;
 assert.ok(m.parts[0].indices.length===16*16*6);
});
test('water polygons are clipped to wet cells, with no full dry-corner overlay',()=>{
 const f=field(3,3,(x,z)=>x);
 f.fields.waterDepth=Float32Array.from(f.heights,h=>Math.max(0,.6-h));
 const {parts}=meshTerrain(f,{chunkSize:4});
 const water=parts.find(p=>p.material==='water');
 assert.ok(water.indices.length>0);
 for(let i=0;i<water.positions.length;i+=3){assert.ok(water.positions[i]<1);assert.ok(water.positions[i+1]>=water.positions[i]);}
 assert.equal(meshTerrain(f,{water:false}).parts.length,1);
});
test('open hydraulic boundaries preserve measurable outgoing mass and malformed fields rejected',()=>{
 const f=field(13,13,(x,z)=>x*.3+Math.sin(z*.5));
 const e=hydraulicErosion(f,{closed:false,steps:25});
 assert.ok(e.metrics.outflow>0);
 assert.ok(Math.abs(sum(e.heights)+sum(e.fields.sediment)+e.metrics.sedimentOut-sum(f.heights))<.001);
 assert.throws(()=>meshTerrain({...f,fields:{waterDepth:new Float32Array(1)}}),/field/i);
});
test('transient erosion water can be inspected without flooding baked dry mountain terrain',()=>{
 const f=field(9,9,(x,z)=>5+x*.1);
 const e=hydraulicErosion(f,{steps:4,rain:.05});
 const c=climate(e,{seaLevel:-1},17);
 assert.ok(c.fields.biomeWater.every(v=>v===0));
 assert.ok(meshTerrain(c).parts.every(p=>p.material==='terrain'));
 assert.ok(meshTerrain(c,{simulationWater:true}).parts.some(p=>p.material==='water'));
});
test('independently evaluated adjacent source tiles share terrain gradient and blend weights at every border vertex',()=>{
 const p={width:17,height:17,originX:-8,originZ:-8,spacing:1,amplitude:8,warp:1.5,detailRoughness:.6};
 const a=climate(heightfield(p,12),{},12),b=climate(heightfield({...p,originX:8},12),{},12);
 const ma=meshTerrain(a,{water:false}),mb=meshTerrain(b,{water:false});
 for(let z=0;z<17;z++){
  const i=z*17+16,j=z*17;
  assert.equal(a.heights[i],b.heights[j]);
  for(const k of ['slope','temperature','moisture','biomeRock','biomeGrass','biomeForest'])assert.equal(a.fields[k][i],b.fields[k][j],k);
  const p=ma.parts[0],q=mb.parts[0];
  for(const [key,n] of [['positions',3],['normals',3],['colors',3],['uv',2]])assert.deepEqual(p[key].slice(i*n,i*n+n),q[key].slice(j*n,j*n+n),key);
 }
});
test('one mesh tile can be generated without allocating all geometry chunks',()=>{
 const f=climate(heightfield({width:65,height:65},8),{},8);
 const full=meshTerrain(f,{chunkSize:16,water:false});
 const tile=meshTerrain(f,{chunkSize:16,tileX:2,tileZ:1,singleTile:true,water:false});
 assert.equal(tile.parts.length,1);
 assert.deepEqual(tile.parts[0],full.parts[6]);
 assert.throws(()=>meshTerrain(f,{chunkSize:16,tileX:20,singleTile:true}),/tile/i);
});
test('terrain bake maintains subtle but meaningful physically constrained color variation',()=>{
 const f=heightfield({width:33,height:33,originX:0,originZ:0,amplitude:0,seaLevel:5},7);
 const c=climate(f,{seaLevel:0,baseTemperature:.9,moisture:.12,lapseRate:0},7);
 const m=meshTerrain(c,{water:false});
 const p=m.parts[0];
 assert.deepEqual(p.color,[1,1,1]);
 assert.equal(p.colors.length,p.positions.length);
 assert.ok(p.colors.every(x=>Number.isFinite(x)&&x>=0&&x<=1));
 const range=Math.max(...p.colors.filter((_,i)=>i%3===0))-Math.min(...p.colors.filter((_,i)=>i%3===0));
 assert.ok(range>.02&&range<.25);
});
test('dry biome mode never colors bare lowland as water while optional ocean and lakes remain explicit',()=>{
 const f=field(13,13,(x,z)=>x===6&&z===6?0:2+x*.1);
 const dry=climate(f,{seaLevel:3},5);
 assert.ok(dry.fields.biomeWater.every(v=>v===0));
 assert.equal(meshTerrain(dry).parts.filter(p=>p.material==='water').length,0);
 const d=drainage(f,{seaLevel:3,ocean:false});
 assert.equal(d.fields.waterDepth[0],0);assert.ok(d.fields.lakeDepth[84]>1);
 assert.ok(climate(d,{},5).fields.biomeWater[84]>.9);
 const ocean=drainage(f,{seaLevel:3,ocean:true});
 assert.ok(ocean.fields.waterDepth[0]>.9);
});
test('dune profiles create coherent oriented ridges and height offset does not change profile',()=>{
 const p={width:17,height:17,originX:0,originZ:0,spacing:1,amplitude:4,dunes:1,duneAngle:0};
 const a=heightfield(p,2),b=heightfield({...p,heightOffset:3},2),c=heightfield({...p,duneAngle:90},2);
 for(let i=0;i<a.heights.length;i++)assert.ok(Math.abs(b.heights[i]-a.heights[i]-3)<1e-6);
 assert.notDeepEqual(a.heights,c.heights);
});
test('river water follows drainage links as bounded-width strips rather than flooding whole grid cells',()=>{
 const f=field(17,17,(x,z)=>z*.2+Math.abs(x-8)*.55);
 const d=drainage(f,{ocean:false,riverThreshold:2,riverDepth:.12});
 const m=meshTerrain(d,{water:true,chunkSize:16});
 const r=m.parts.find(p=>p.material==='river');
 assert.ok(r?.indices.length>0);
 assert.ok(m.parts.every(p=>p.material!=='water'));
 for(let i=0;i<r.positions.length;i+=12){
  const w=Math.hypot(r.positions[i]-r.positions[i+3],r.positions[i+2]-r.positions[i+5]);
  assert.ok(w<=1);
 }
 for(let j=0;j<r.indices.length;j+=3){
  const [a,b,c]=r.indices.slice(j,j+3).map(i=>i*3);
  const cross=(r.positions[b+2]-r.positions[a+2])*(r.positions[c]-r.positions[a])-(r.positions[b]-r.positions[a])*(r.positions[c+2]-r.positions[a+2]);
  assert.ok(cross>0,'river face must point upward');
 }
});
test('streamed region reuses one globally eroded snapshot and exactly matches aggregate mesh',async()=>{
 const {createTerrainRegion,streamTerrainTiles}=await import('../app/src/main/assets/js/pg-terrain.mjs');
 const region=createTerrainRegion({chunksX:3,chunksZ:2,chunkSize:12,spacing:.5,originX:-9,originZ:-6,
   terrain:{amplitude:4,island:.7},hydraulic:{steps:5},thermal:{steps:5},drainage:{},climate:{}},33);
 const all=meshTerrain(region.heightfield,{chunkSize:region.chunkSize});
 const outputs=[];let n=0;
 for await(const tile of streamTerrainTiles(region.heightfield,{chunkSize:region.chunkSize,yieldEvery:1})){
  n++;outputs.push(...tile.parts);
  assert.ok(tile.parts.length>=1);
  assert.equal(tile.tileX,(n-1)%3);
  assert.equal(tile.tileZ,Math.floor((n-1)/3));
 }
 assert.equal(n,6);assert.deepEqual(outputs,all.parts);
 assert.ok(region.heightfield.metrics.rain>0);
 const c=new AbortController(),iterator=streamTerrainTiles(region.heightfield,{chunkSize:12,signal:c.signal});
 await iterator.next();c.abort();
 await assert.rejects(iterator.next(),/cancel/i);
 assert.throws(()=>createTerrainRegion({chunksX:100,chunksZ:100,chunkSize:32},2),/budget|range/i);
});
test('region node produces editable world and async mesh path matches synchronous output',async()=>{
 const n=terrainNodes.terrainRegion;
 const f=n.run({params:{chunksX:2,chunksZ:2,chunkSize:8,spacing:.5,hydraulicSteps:4,thermalSteps:4,drainage:true},seed:9}).heightfield;
 assert.equal(f.width,17);assert.equal(f.height,17);
 assert.ok(f.metrics.rain>0);
 const asyncMesh=terrainNodes.terrainStreamMesh;
 const value=await asyncMesh.run({inputs:{heightfield:f},params:{chunkSize:8,yieldEvery:1},seed:9});
 assert.deepEqual(value.geometry,meshTerrain(f,{chunkSize:8}));
 const c=new AbortController();const work=asyncMesh.run({inputs:{heightfield:f},params:{chunkSize:8,yieldEvery:1},signal:c.signal});
 c.abort();await assert.rejects(work,/cancel/i);
});
test('asynchronous mesher enforces cumulative geometry budget while consuming tiles',async()=>{
 const f=heightfield({width:17,height:17},3);
 const n=terrainNodes.terrainStreamMesh;
 await assert.rejects(n.run({inputs:{heightfield:f},params:{chunkSize:8},budget:{maxVertices:100,maxTriangles:150,maxBytes:100000,maxParts:3}}),/budget/i);
 await assert.rejects(n.run({inputs:{heightfield:f},params:{chunkSize:8},budget:{maxBytes:32}}),/budget/i);
});
test('ecosystem placement respects authored terrain mask without changing the source',()=>{
 const f=field(13,13,()=>3);f.fields.mask=new Float32Array(169);
 const out=ecosystem(f,{density:1,spacing:.5},19);
 assert.equal(out.placements.length,0);
 assert.ok(out.fields.density.every(v=>v===0));
 assert.ok(f.fields.mask.every(v=>v===0));
});
test('terrain region and streaming node enforce remaining nested cumulative budget before allocating heavy results',async()=>{
 const p={chunksX:8,chunksZ:8,chunkSize:32,hydraulicSteps:32,thermalSteps:24};
 const n=terrainNodes.terrainRegion;
 assert.throws(()=>n.run({params:p,seed:12,budget:{maxVertices:500000,maxBytes:6000000},_ledger:{bytes:5800000}}),/budget/i);
 const f=heightfield({width:17,height:17},3);
 await assert.rejects(terrainNodes.terrainStreamMesh.run({inputs:{heightfield:f},params:{chunkSize:8},budget:{maxBytes:50000},_ledger:{bytes:49999}}),/budget/i);
});
test('terrain snapshot placements appear exactly once in streamed metadata including final boundary',async()=>{
 const {streamTerrainTiles}=await import('../app/src/main/assets/js/pg-terrain.mjs');
 const f=field(17,17,()=>2);f.placements=[{x:8,y:2,z:8,index:144,species:'grass',scale:1},{x:16,y:2,z:16,index:288,species:'tree',scale:1},{x:0,y:2,z:2,index:34,species:'shrub',scale:1}];
 const placements=[];
 for await(const tile of streamTerrainTiles(f,{chunkSize:8}))placements.push(...tile.placements);
 assert.deepEqual(placements.sort((a,b)=>a.index-b.index),f.placements.slice().sort((a,b)=>a.index-b.index));
 assert.deepEqual(meshTerrain(f,{chunkSize:8}).metadata.ecosystemPlacements,f.placements);
});
test('real worker supersedes a full-resolution eroded region and completes a fresh small terrain',async()=>{
 const {Worker:Thread}=await import('node:worker_threads');
 const {createPgWorkerClient}=await import('../app/src/main/assets/js/pg-worker-client.mjs');
 let starts=0,stops=0;
 class Worker{
  constructor(url){
   starts++;
   this.thread=new Thread(`
     const {parentPort,workerData}=require('node:worker_threads');
     global.self={postMessage:(d,t)=>parentPort.postMessage(d,t)};
     import(workerData).then(()=>parentPort.on('message',d=>{
      parentPort.postMessage({terrainStarted:true});
      self.onmessage({data:d});
     }));
    `,{eval:true,workerData:String(url)});
   this.thread.on('message',data=>{if(data.terrainStarted){this.started?.();return;}this.onmessage?.({data});});
   this.thread.on('error',e=>this.onerror?.(e));
   Worker.latest=this;
  }
  postMessage(data){this.thread.postMessage(data);}
  terminate(){stops++;this.thread.terminate();}
 }
 const c=createPgWorkerClient({WorkerClass:Worker}),ctrl=new AbortController();
 const g=(count,steps)=>({version:1,seed:8,nodes:[
  {id:'world',type:'terrainRegion',params:{chunksX:count,chunksZ:count,chunkSize:32,hydraulicSteps:steps,thermalSteps:steps}},
  {id:'mesh',type:'terrainStreamMesh',params:{chunkSize:32}}],edges:[{from:['world','heightfield'],to:['mesh','heightfield']}],output:['mesh','geometry']});
 try{
  let progress=0;
  const heavy=c.evaluate(g(8,64),{signal:ctrl.signal,onProgress:()=>progress++});
  const rejected=assert.rejects(heavy,/cancel/i);
  await new Promise(r=>{Worker.latest.started=r;});
  ctrl.abort();await rejected;
  assert.equal(progress,0);assert.equal(stops,1);
  const fresh=await c.evaluate(g(1,1));
  assert.ok(fresh.parts.length>0&&fresh.metadata.width===33);
  assert.equal(starts,2);
 }finally{c.dispose();}
});
test('erosion invalidates derived drainage and ecosystem data but retains source mask',()=>{
 const f=field(13,13,(x,z)=>Math.sin(x)*2+Math.cos(z));
 f.fields.mask=new Float32Array(169).fill(.8);
 const a=ecosystem(climate(drainage(f,{ocean:false}),{},3),{spacing:1,density:1},3);
 const e=thermalErosion(a,{steps:6});
 assert.deepEqual(e.fields.mask,f.fields.mask);
 assert.equal(e.downstream,undefined);
 assert.equal(e.fields.flow,undefined);
 assert.equal(e.fields.biomeGrass,undefined);
 assert.equal(e.placements,undefined);
 assert.equal(e.fields.density,undefined);
 assert.ok(a.fields.flow&&a.placements);
});
