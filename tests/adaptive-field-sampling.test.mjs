import test from 'node:test';
import assert from 'node:assert/strict';
import * as adaptive from '../app/src/main/assets/js/adaptive-field-sampling.mjs';

const OFFSETS=Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,(i>>2)&1]);
function uniformLeafCrossings(sdf,origin,size){
 const found=[];
 for(let z=0;z<size;z++)for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const p=[origin[0]+x,origin[1]+y,origin[2]+z];
  const signs=OFFSETS.map(([a,b,c])=>sdf(p[0]+a,p[1]+b,p[2]+c)<0);
  if(signs.some(Boolean)&&!signs.every(Boolean))found.push(p.join(','));
 }
 return found.sort();
}

test('adaptive range pruning keeps all fine sphere crossings with fewer exact distance queries',()=>{
 const sdf=(x,y,z)=>Math.hypot(x-.15,y+.27,z-.14)-5.35,origin=[-16,-16,-16],size=32;
 const expected=uniformLeafCrossings(sdf,origin,size);
 const actual=adaptive.sampleAdaptiveCrossings(sdf,{origin,size});
 assert.deepEqual(actual.cells.map(p=>p.join(',')).sort(),expected);
 assert.ok(actual.stats.samples<(size+1)**3*.2);
 assert.ok(actual.stats.prunedInterior>0&&actual.stats.prunedExterior>0);
 assert.deepEqual(adaptive.sampleAdaptiveCrossings(sdf,{origin,size}),actual);
});

test('adaptive traversal reports bounded intermediate progress without changing its output',()=>{
 const sdf=(x,y,z)=>Math.hypot(x-.15,y+.27,z-.14)-5.35,origin=[-16,-16,-16],size=32;
 const progress=[];
 const traced=adaptive.sampleAdaptiveCrossings(sdf,{origin,size,onProgress:p=>progress.push(p)});
 assert.deepEqual(traced,adaptive.sampleAdaptiveCrossings(sdf,{origin,size}));
 assert.equal(progress.length>2,true);
 assert.ok(progress.length<=65);
 assert.deepEqual(progress[0],{stage:'sample',completed:0,total:1,visited:0});
 assert.deepEqual(progress.at(-1),{stage:'sample',completed:1,total:1,visited:traced.stats.visited});
 assert.ok(progress.slice(1).every((p,i)=>p.visited>=progress[i].visited));
 assert.ok(progress.slice(1,-1).every(p=>p.completed===0&&p.visited>0));
});

test('adaptive range checks keep a thin signed shell and refuse invalid or over-budget samplers',()=>{
 const sdf=(x,y,z)=>Math.abs(Math.hypot(x-.2,y-.3,z-.05)-4.1)-.43,origin=[-8,-8,-8],size=16;
 const expected=uniformLeafCrossings(sdf,origin,size);
 assert.ok(expected.length>0);
 assert.deepEqual(adaptive.sampleAdaptiveCrossings(sdf,{origin,size}).cells.map(p=>p.join(',')).sort(),expected);
 assert.throws(()=>adaptive.sampleAdaptiveCrossings(sdf,{origin,size:14}),/power of two/i);
 assert.throws(()=>adaptive.sampleAdaptiveCrossings(()=>NaN,{origin,size}),/finite distance/i);
 assert.throws(()=>adaptive.sampleAdaptiveCrossings(sdf,{origin,size,maxSamples:8}),/sample budget/i);
});

test('the exact mesh-distance oracle reconstructs the same fractional cube crossings as a full geometric scan',async()=>{
 const {BoxGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new BoxGeometry(3.4,4.3,5.1);
 const p=g.attributes.position,points=[],lookup=new Map(),remap=Uint32Array.from({length:p.count},(_,i)=>{
  const point=[p.getX(i)+.17,p.getY(i)+.23,p.getZ(i)-.13],key=point.join(',');
  if(!lookup.has(key)){lookup.set(key,points.length/3);points.push(...point);}
  return lookup.get(key);
 });
 const mesh={positions:Float32Array.from(points),indices:Uint32Array.from(g.index.array,i=>remap[i])};
 const sdf=(x,y,z)=>{
  const d=[Math.abs(x-.17)-1.7,Math.abs(y-.23)-2.15,Math.abs(z+.13)-2.55];
  return Math.hypot(...d.map(v=>Math.max(0,v)))+Math.min(0,Math.max(...d));
 };
 const result=adaptive.sampleAdaptiveMesh(mesh,{voxelSize:1,origin:[0,0,0],size:16});
 assert.deepEqual(result.cells.map(p=>p.join(',')).sort(),uniformLeafCrossings(sdf,[-8,-8,-8],16));
 assert.ok(result.stats.samples<1500&&result.stats.rayTriangleTests>0);
 assert.ok(result.field.stats.samples>0);
 for(const [x,y,z,d] of result.field.samples())assert.ok(Math.abs(d-sdf(x,y,z))<1e-5);
 assert.throws(()=>adaptive.sampleAdaptiveMesh({...mesh,indices:mesh.indices.slice(3)},{size:16}),/closed/i);
});

test('adaptive mesh crossings alone reconstruct the same closed fractional solid as a full-band field',async()=>{
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 const {reconstructSparseSurface}=await import('../app/src/main/assets/js/sparse-sculpt-surface.mjs');
 const {voxelizeSparseMesh}=await import('../app/src/main/assets/js/sparse-mesh-field.mjs');
 const positions=Float32Array.of(-1.85,-1.87,-2.25,2.15,-1.87,-2.25,2.15,2.13,-2.25,-1.85,2.13,-2.25,
  -1.85,-1.87,1.75,2.15,-1.87,1.75,2.15,2.13,1.75,-1.85,2.13,1.75);
 const indices=Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5);
 const mesh={positions,indices},resolution={voxelSize:.5,origin:[.019,.041,-.037]};
 const band=adaptive.sampleAdaptiveMesh(mesh,{...resolution,size:16}),full=voxelizeSparseMesh(mesh,resolution);
 const a=reconstructSparseSurface(band.field,{...resolution,candidateCells:band.cells});
 const b=reconstructSparseSurface(full.field,resolution);
 const vertices=surface=>new Set(Array.from({length:surface.positions.length/3},(_,i)=>[0,1,2].map(k=>
  surface.positions[3*i+k].toFixed(5)).join(',')));
 assert.deepEqual(vertices(a),vertices(b));
 assert.equal(a.indices.length,b.indices.length);
 assert.equal(buildSculptConnectivity(a.positions,a.indices).boundaryCount,0);
 assert.throws(()=>reconstructSparseSurface(band.field,{...resolution,candidateCells:[band.cells[0],band.cells[0]]}),/duplicate/i);
});

test('mixed-size extraction from compact hierarchical crossings keeps the same watertight cube',async()=>{
 const {reconstructSparseMixedCells}=await import('../app/src/main/assets/js/sparse-sculpt-surface.mjs');
 const {voxelizeSparseMesh}=await import('../app/src/main/assets/js/sparse-mesh-field.mjs');
 const positions=Float32Array.of(-1,-1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,-1,1,1,-1,1,1,1,1,-1,1,1);
 const indices=Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5);
 const mesh={positions,indices},settings={voxelSize:.125};
 const reduced=adaptive.sampleAdaptiveMesh(mesh,settings);
 const uniform=voxelizeSparseMesh(mesh,settings);
 const a=reconstructSparseMixedCells(reduced.field,{...settings,candidateCells:reduced.cells});
 const b=reconstructSparseMixedCells(uniform.field,settings);
 assert.equal(a.coarseCells,b.coarseCells);assert.equal(a.fineCells,b.fineCells);
 assert.equal(a.indices.length,b.indices.length);
 const geometry=cage=>new Set(Array.from({length:cage.positions.length/3},(_,i)=>
  [...cage.positions.subarray(3*i,3*i+3)].map(v=>v.toFixed(6)).join(',')));
 assert.deepEqual(geometry(a),geometry(b));
 assert.throws(()=>reconstructSparseMixedCells(reduced.field,{...settings,candidateCells:[reduced.cells[0],reduced.cells[0]]}),/duplicate/i);
});

test('compacting adaptive blocks reduces field bytes without changing any sampled corner or mesh',()=>{
 const positions=Float32Array.of(-1,-1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,-1,1,1,-1,1,1,1,1,-1,1,1);
 const indices=Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5);
 const mesh={positions,indices},settings={voxelSize:.125,certifiedPlanes:true,mergeCoplanarPairs:true};
 const raw=adaptive.sampleAdaptiveMesh(mesh,settings),compact=adaptive.sampleAdaptiveMesh(mesh,{...settings,compactBlocks:true});
 assert.ok(compact.stats.compactedBlocks>0);
 assert.ok(compact.stats.fieldBytes<raw.stats.fieldBytes*.7);
 assert.equal(compact.stats.rawFieldBytes,raw.stats.fieldBytes);
 assert.deepEqual(compact.cells,raw.cells);
 assert.deepEqual([...compact.field.samples()],[...raw.field.samples()]);
});

test('packed hierarchical cell chunks retain exact extraction order and bound coordinate storage',async()=>{
 const {reconstructSparseSurface,reconstructSparseMixedCells}=await import('../app/src/main/assets/js/sparse-sculpt-surface.mjs');
 const mesh={
  positions:Float32Array.of(-1,-1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,-1,1,1,-1,1,1,1,1,-1,1,1),
  indices:Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5)
 };
 const options={voxelSize:.125,certifiedPlanes:true,mergeCoplanarPairs:true,compactBlocks:true};
 const raw=adaptive.sampleAdaptiveMesh(mesh,options),packed=adaptive.sampleAdaptiveMesh(mesh,{...options,packCells:true});
 assert.equal(Array.isArray(packed.cells),false);
 assert.ok(raw.cells.length>512);
 assert.deepEqual([...packed.cells],raw.cells);
 assert.equal(packed.cells.length,raw.cells.length);
 assert.ok(packed.stats.candidateCellBytes>=4*raw.cells.length);
 assert.ok(packed.stats.candidateCellBytes<4*(raw.cells.length+512));
 assert.deepEqual([...packed.field.samples()],[...raw.field.samples()]);
 for(const reconstruct of [reconstructSparseSurface,reconstructSparseMixedCells]){
  assert.deepEqual(reconstruct(packed.field,{...options,candidateCells:packed.cells}),
   reconstruct(raw.field,{...options,candidateCells:raw.cells}));
  assert.throws(()=>reconstruct(packed.field,{...options,maxCells:32,candidateCells:packed.cells}),/candidate cell budget/i);
 }
});
