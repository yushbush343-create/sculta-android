import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {buildSculptConnectivity} from '../app/src/main/assets/js/sculpt-connectivity.mjs';
import * as sparse from '../app/src/main/assets/js/sparse-remesh.mjs';
import {closedShellSignature} from '../app/src/main/assets/js/sparse-adaptive-density.mjs';

function box(){
 const g=new T.BoxGeometry(2,2,2);
 return {positions:g.attributes.position.array,indices:g.index.array};
}

test('sparse remesh welds exact box seams and preserves volume, masks, and face sets',()=>{
 const input=box();
 input.mask=Float32Array.from({length:24},(_,i)=>(input.positions[i*3]+1)/2);
 input.faceIds=Uint8Array.from({length:12},(_,i)=>1+Math.floor(i/2));
 const sourcePositions=input.positions.slice(),sourceIndices=input.indices.slice();
 const result=sparse.runSparseRemesh([input],16,20000,true);
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,0);
 assert.ok(Math.abs(result.originalVolume-8)<1e-6&&Math.abs(result.volume-8)<1e-6);
 assert.equal(result.mask.length,result.positions.length/3);
 assert.ok(result.mask.every((m,i)=>Math.abs(m-(result.positions[i*3]+1)/2)<1e-4));
 assert.equal(result.faceIds.length,result.indices.length/3);
 assert.equal(new Set(result.faceIds).size,6);
 assert.deepEqual(input.positions,sourcePositions);assert.deepEqual(input.indices,sourceIndices);
});

test('mixed sparse remesh refuses to silently discard a small face set',async()=>{
 const g=new T.BoxGeometry(2,2,2,12,12,12),faceIds=new Uint8Array(g.index.count/3).fill(2);
 faceIds[98]=17;
 const input={positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv.array,faceIds};
 const source=faceIds.slice(),options={signMode:'scanline',mixedCells:true};
 await assert.rejects(sparse.runSparsePreviewInWorker([input],16,20000,true,options),/lost a face set.*finer/i);
 assert.deepEqual(faceIds,source);
 for(const [resolution,mixedCells] of [[24,false],[24,true]]){
  const out=await sparse.runSparsePreviewInWorker([input],resolution,20000,true,{...options,mixedCells});
  assert.deepEqual(new Set(out.faceIds),new Set([2,17]));
  assert.ok(Math.abs(out.volume-8)<1e-5);
  assert.equal(out.uv.length,out.positions.length/3*2);
 }
});

test('mixed sparse remesh keeps face-set and material identities paired',async()=>{
 const g=new T.BoxGeometry(2,2,2,12,12,12),faceIds=new Uint8Array(g.index.count/3).fill(2);
 const materialIds=new Uint8Array(faceIds.length).fill(1);
 faceIds[98]=17;faceIds.fill(17,288,576);materialIds.fill(0,0,288);
 const input={positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv.array,
  faceIds,materialIds,materialCount:2};
 const options={signMode:'scanline',mixedCells:true};
 await assert.rejects(sparse.runSparsePreviewInWorker([input],16,20000,true,options),/face set and material pairing/i);
 const out=await sparse.runSparsePreviewInWorker([input],24,20000,true,options);
 const pairs=(labels,materials)=>new Set(labels.map((label,i)=>(label===17?2:0)+materials[i]));
 assert.deepEqual(pairs(out.faceIds,out.materialIds),pairs(faceIds,materialIds));
});

test('a mixed preview keeps fine cells near a small face-set boundary without making the whole grid uniform',async()=>{
 const g=new T.BoxGeometry(2,2,2,8,8,8),faceIds=new Uint8Array(g.index.count/3).fill(2);
 faceIds[34]=17;
 const input={positions:g.attributes.position.array,indices:g.index.array,faceIds};
 const result=await sparse.runSparsePreviewInWorker([input],16,20000,true,{signMode:'scanline',mixedCells:true});
 assert.ok(result.mixedCells.coarseCells>0);
 assert.ok(result.mixedCells.protectedCells>0);
 assert.ok(result.indices.length/3<result.rawTriangles);
 assert.deepEqual(new Set(result.faceIds),new Set([2,17]));
});

test('mixed remesh retains a tiny independent UV island while coarsening other cells',async()=>{
 const g=new T.BoxGeometry(2,2,2,8,8,8),indices=Uint32Array.from(g.index.array);
 const positions=[...g.attributes.position.array],uv=[...g.attributes.uv.array];
 for(let j=102;j<105;j++){
  const v=indices[j];indices[j]=positions.length/3;
  positions.push(...positions.slice(v*3,v*3+3));uv.push(uv[v*2]+2,uv[v*2+1]);
 }
 const part={positions:Float32Array.from(positions),indices,uv:Float32Array.from(uv),
  uvAlt:Float32Array.from(uv,(v,i)=>i%2?v:1-v)};
 const out=await sparse.runSparsePreviewInWorker([part],16,20000,true,{signMode:'scanline',mixedCells:true});
 assert.ok(out.uv.some((v,i)=>i%2===0&&v>1.5),'The independently textured island disappeared.');
 assert.ok(out.uvAlt.some((v,i)=>i%2===0&&v<-.5),'The second UV map must preserve the same island.');
 assert.ok(out.mixedCells.coarseCells>0&&out.mixedCells.protectedCells>0);
 assert.ok(out.indices.length/3<3072);
});

test('sparse option refuses fusion, open meshes, and outputs over the requested count',()=>{
 const input=box();
 assert.throws(()=>sparse.runSparseRemesh([input,input],16,20000),/one closed mesh/i);
 assert.throws(()=>sparse.runSparseRemesh([{...input,indices:input.indices.slice(0,-3)}],16,20000),/closed.*mesh/i);
 assert.throws(()=>sparse.runSparseRemesh([input],16,1000),/triangle budget/i);
});

test('sparse remesh reprojects all four vertex color channels onto the new surface',()=>{
 const input=box(),n=input.positions.length/3;
 input.colors=Float32Array.from({length:4*n},(_,i)=>{
  const j=Math.floor(i/4)*3,k=i%4;
  return k===0?(input.positions[j]+1)/2:k===1?(input.positions[j+1]+1)/2:k===2?.25:.25+.25*(input.positions[j+2]+1);
 });
 input.mask=Float32Array.from({length:n},(_,i)=>(input.positions[i*3]+1)/2);
 const result=sparse.runSparseRemesh([input],16,20000);
 assert.equal(result.colors.length,4*result.positions.length/3);
 assert.equal(result.mask.length,result.positions.length/3);
 for(let i=0;i<result.positions.length/3;i++){
  const [x,y,z]=result.positions.subarray(i*3,i*3+3);
  const expected=[(x+1)/2,(y+1)/2,.25,.25+.25*(z+1)];
  for(let k=0;k<4;k++)assert.ok(Math.abs(result.colors[i*4+k]-expected[k])<1e-4);
 }
 assert.throws(()=>sparse.runSparseRemesh([{...input,colors:new Float32Array(3)}],16,20000),/vertex color/i);
});

test('sparse remesh preserves separate UV0 box islands and shares normals across their geometric seams',()=>{
 const g=new T.BoxGeometry(2,2,2),positions=g.attributes.position.array;
 const uv=Float32Array.from(g.attributes.uv.array,(v,i)=>i%2?v:(Math.floor(i/8)+.08+.84*v)/6);
 const part={positions,indices:g.index.array,uv,
  mask:Float32Array.from({length:g.attributes.position.count},(_,i)=>(positions[i*3]+1)/2)};
 const plain=sparse.runSparseRemesh([{...part,uv:undefined}],16,20000);
 const result=sparse.runSparseRemesh([part],16,20000);
 assert.equal(result.indices.length,plain.indices.length);
 assert.ok(result.positions.length>plain.positions.length,'UV seams must split render vertices.');
 assert.equal(result.uv.length,result.positions.length/3*2);
 assert.equal(result.normals.length,result.positions.length);
 assert.equal(result.mask.length,result.positions.length/3);
 const chartOf=(x,y,z)=>x===1?0:x===-1?1:y===1?2:y===-1?3:z===1?4:5;
 for(let i=0;i<result.indices.length;i+=3){
  const corner=[result.indices[i],result.indices[i+1],result.indices[i+2]];
  const center=[0,1,2].map(k=>corner.reduce((v,id)=>v+result.positions[id*3+k],0)/3);
  const chart=chartOf(...center);
  for(const id of corner)assert.ok(result.uv[id*2]>=chart/6&&result.uv[id*2]<=(chart+1)/6,JSON.stringify({center,chart,uv:result.uv[id*2]}));
 }
 const byPoint=new Map();let seam=0;
 for(let i=0;i<result.positions.length/3;i++){
  const p=result.positions.slice(i*3,i*3+3),n=result.normals.slice(i*3,i*3+3),key=p.join(':');
  if(byPoint.has(key)){assert.deepEqual(n,byPoint.get(key));seam++;}else byPoint.set(key,n);
  assert.ok(Math.abs(result.mask[i]-(p[0]+1)/2)<1e-5);
 }
 assert.ok(seam>0);
 assert.throws(()=>sparse.runSparseRemesh([{...part,uv:new Float32Array(4)}],16,20000),/UV/i);
});

test('auto sparse resolution selects the finest fixed grid that fits the actual budget',()=>{
 const input=box();
 const result=sparse.runSparseAutoRemesh([input],4000);
 assert.deepEqual(result.attemptedResolutions,[40,24,16]);
 assert.equal(result.resolution,16);
 assert.ok(result.indices.length/3<=4000);
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,0);
 assert.throws(()=>sparse.runSparseAutoRemesh([input],1000),/no sparse grid fits/i);
 assert.throws(()=>sparse.runSparseAutoRemesh([{...input,indices:input.indices.slice(0,-3)}],4000),/closed.*mesh/i);
});

test('detail-aware sparse output fits a tight budget on flat areas while preserving volume and mask',async()=>{
 const input=box();
 input.mask=Float32Array.from({length:input.positions.length/3},(_,i)=>(input.positions[i*3]+1)/2);
 await assert.rejects(sparse.runSparsePreviewInWorker([input],16,1000,true),/triangle budget/i);
 const out=await sparse.runSparsePreviewInWorker([input],16,1000,true,{adaptiveDensity:true});
 assert.ok(out.rawTriangles>1000&&out.indices.length/3<=1000);
 assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,0);
 assert.ok(Math.abs(out.volume-8)<1e-5);
 assert.ok(out.mask.every((v,i)=>Math.abs(v-(out.positions[3*i]+1)/2)<1e-4));
});

test('detail-aware output keeps a hollow shell closed',async()=>{
 const shell=box(),inside=box();
 const inner=Float32Array.from(inside.positions,p=>p*.45);
 const joined=Float32Array.from([...shell.positions,...inner]);
 const offset=shell.positions.length/3;
 const idx=Uint32Array.from([...shell.indices,...inside.indices.map((i,k)=>offset+inside.indices[k%3===0?k:k%3===1?k+1:k-1])]);
 const hollow={positions:joined,indices:idx};
 const out=await sparse.runSparsePreviewInWorker([hollow],16,1000,true,{adaptiveDensity:true,signMode:'scanline'});
 const topo=buildSculptConnectivity(out.positions,out.indices);
 assert.equal(topo.boundaryCount,0);
 assert.ok(out.rawTriangles>out.indices.length/3);
 let shells=0;
 const visited=new Set();
 for(let i=0;i<topo.faces.length;i++){
  if(visited.has(i))continue;
  shells++;visited.add(i);
  const queue=[i];
  for(let j=0;j<queue.length;j++)for(let k=0;k<3;k++){
   const f=Math.floor(topo.twin[3*queue[j]+k]/3);
   if(!visited.has(f)){visited.add(f);queue.push(f);}
  }
 }
 assert.equal(shells,2);
 assert.ok(Math.abs(out.volume-(8-.9**3))<1e-5);
});

test('surface deviation checks sampled geometry rather than relying only on simplifier error',async()=>{
 const {validateSurfaceDeviation}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const a={positions:Float32Array.of(0,0,0,1,0,0,0,1,0),indices:Uint32Array.of(0,1,2)};
 const b={...a,positions:a.positions.map((n,i)=>i%3===2?.3:n)};
 assert.ok(Math.abs(validateSurfaceDeviation(a,b,.35)-.3)<1e-6);
 assert.throws(()=>validateSurfaceDeviation(a,b,.2),/surface deviation/i);
});

function pairedBoxes(size,offset){
 const big=new T.BoxGeometry(2,2,2),small=new T.BoxGeometry(size,size,size);
 small.translate(offset,0,0);
 const positions=Float32Array.of(...big.attributes.position.array,...small.attributes.position.array);
 const indices=Uint32Array.of(...big.index.array,...Array.from(small.index.array,id=>id+big.attributes.position.count));
 const mask=Float32Array.from({length:positions.length/3},(_,i)=>i<big.attributes.position.count?.1:.9);
 return {positions,indices,mask};
}

test('separated shells choose distinct voxel sizes without losing a much smaller solid',async()=>{
 const part=pairedBoxes(.25,3),source=part.positions.slice();
 const out=await sparse.runSparsePreviewInWorker([part],16,8000,true,{localShells:true});
 assert.deepEqual(out.shellVoxels,[.125,.015625]);
 assert.ok(out.indices.length/3<=8000);
 assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,0);
 assert.ok(Math.abs(out.volume-(8+.25**3))<1e-5);
 assert.ok(out.mask.some(w=>Math.abs(w-.9)<1e-6)&&out.mask.some(w=>Math.abs(w-.1)<1e-6));
 assert.deepEqual(part.positions,source,'Preview cannot touch the source.');
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,1000,false,{localShells:true}),/triangle budget/i);
});

test('separate grids combine mixed cells under one shared triangle budget',async()=>{
 const part=pairedBoxes(.25,3),options={localShells:true,mixedCells:true};
 const full=await sparse.runSparsePreviewInWorker([part],16,8000,true,{localShells:true});
 const out=await sparse.runSparsePreviewInWorker([part],16,2600,true,options);
 const topology=buildSculptConnectivity(out.positions,out.indices);
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,4);
 assert.deepEqual(out.shellVoxels,[.125,.015625]);
 assert.equal(out.indices.length/3,2328);
 assert.equal(out.rawTriangles,6936);
 assert.equal(full.indices.length/3,6144);
 assert.deepEqual(out.mixedCells,{coarseCells:768,fineCells:400});
 assert.ok(Math.abs(out.volume-(8+.25**3))<1e-5);
 assert.ok(out.mask.some(w=>Math.abs(w-.9)<1e-6)&&out.mask.some(w=>Math.abs(w-.1)<1e-6));
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,2200,false,options),/triangle budget/i);
 await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.25,0)],16,8000,false,options),/separated|overlap|nested/i);
});

test('local shell grids refuse overlapping or nested bounds rather than filling a cavity',async()=>{
 await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.25,0)],16,8000,false,{localShells:true}),/separated|overlap|nested/i);
 await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.25,1.2)],16,8000,false,{localShells:true}),/separated|overlap|nested/i);
});

test('separate sparse grids can reduce surface detail within one shared budget',async()=>{
 const part=pairedBoxes(.25,3);
 const output=await sparse.runSparsePreviewInWorker([part],16,2400,true,{localShells:true,adaptiveDensity:true});
 assert.deepEqual(output.shellVoxels,[.125,.015625]);
 assert.equal(output.rawTriangles,6144);
 assert.ok(output.indices.length/3<=2400&&Number.isFinite(output.sampleDeviation));
 assert.ok(Math.abs(output.volume-(8+.25**3))<1e-5);
 const topology=buildSculptConnectivity(output.positions,output.indices);
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,4);
});

test('separate grid detail reduction retains the UV charts of both detached solids',async()=>{
 const part=pairedBoxes(.25,3);
 part.uv=Float32Array.of(...new T.BoxGeometry(2,2,2).attributes.uv.array,...new T.BoxGeometry(.25,.25,.25).attributes.uv.array);
 part.uvAlt=Float32Array.from(part.uv,(value,i)=>i%2?value:(Math.floor(i/8)+.08+.84*value)/12);
 const options={localShells:true};
 const dense=await sparse.runSparsePreviewInWorker([part],16,8000,true,options);
 const compact=await sparse.runSparsePreviewInWorker([part],16,2600,true,{...options,adaptiveDensity:true});
 assert.ok(compact.indices.length<dense.indices.length&&compact.indices.length/3<=2600);
 assert.deepEqual(compact.shellVoxels,[.125,.015625]);
 function seams({positions,indices,uvAlt}){
  const edges=new Map(),seenCharts=new Set();
  for(let i=0;i<indices.length;i+=3){
   const ids=indices.subarray(i,i+3),chart=Math.floor(uvAlt[2*ids[0]]*12);
   seenCharts.add(chart);
   for(const id of ids){
    assert.equal(Math.floor(uvAlt[2*id]*12),chart);
    assert.equal(positions[3*id]>2,chart>=6);
   }
   for(let j=0;j<3;j++){
    const edge=[ids[j],ids[(j+1)%3]].map(v=>positions.subarray(3*v,3*v+3).join(',')).sort().join('|');
    if(!edges.has(edge))edges.set(edge,[]);
    edges.get(edge).push(chart);
   }
  }
  assert.equal(seenCharts.size,12);
  assert.ok([...edges.values()].every(pair=>pair.length===2));
  return [...edges].filter(([,pair])=>pair[0]!==pair[1]).map(([edge,pair])=>edge+':'+pair.sort().join(',')).sort();
 }
 assert.deepEqual(seams(compact),seams(dense));
 const tight=await sparse.runSparsePreviewInWorker([part],16,1000,true,{...options,adaptiveDensity:true});
 assert.ok(tight.indices.length/3<=1000);
 assert.deepEqual(seams(tight),seams(dense));
});

test('textured detail reduction keeps the exact geometry and labels along projected UV seams',async()=>{
 const part=box(),g=new T.BoxGeometry(2,2,2);
 part.uv=g.attributes.uv.array;
 part.uvAlt=Float32Array.from(part.uv,(v,i)=>i%2?v:(Math.floor(i/8)+.08+.84*v)/6);
 const dense=await sparse.runSparsePreviewInWorker([part],16,8000);
 const out=await sparse.runSparsePreviewInWorker([part],16,1300,false,{adaptiveDensity:true});
 assert.ok(out.indices.length/3<=1300);
 assert.equal(out.rawTriangles,3072);
 assert.equal(out.uvAlt.length,out.uv.length);
 function seams(surface){
  const labels=new Map();
  for(let i=0;i<surface.indices.length;i+=3){
   const vertices=surface.indices.subarray(i,i+3);
   const chart=Math.floor(surface.uvAlt[vertices[0]*2]*6);
   for(const v of vertices)assert.equal(Math.floor(surface.uvAlt[v*2]*6),chart);
   for(let j=0;j<3;j++){
    const a=vertices[j],b=vertices[(j+1)%3];
    const edge=[a,b].map(id=>Array.from(surface.positions.subarray(3*id,3*id+3)).join(',')).sort().join('|');
    if(!labels.has(edge))labels.set(edge,[]);
    labels.get(edge).push(chart);
   }
  }
  assert.ok([...labels.values()].every(chart=>chart.length===2));
  return [...labels].filter(([,labels])=>labels[0]!==labels[1]).map(([edge,ids])=>edge+':'+ids.sort().join(',')).sort();
 }
 assert.ok(seams(dense).length>0);
 assert.deepEqual(seams(out),seams(dense));
});

test('textured detail reduction refuses a wrapped seam it cannot preserve',async()=>{
 const mesh=new T.CylinderGeometry(1,1,2,8);
 const p=mesh.attributes.position.array;
 for(let i=0;i<p.length;i++)if(Math.abs(p[i])<1e-7)p[i]=0;
 const part={positions:p,indices:mesh.index.array,uv:mesh.attributes.uv.array};
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,1300,false,{adaptiveDensity:true}),/wrapped seams/i);
});

test('sparse UV, mask and paint projections reuse one global tree and share a bounded query budget',()=>{
 const part=box(),geometry=new T.BoxGeometry(2,2,2);
 part.uv=geometry.attributes.uv.array;
 part.mask=new Float32Array(part.positions.length/3).fill(.5);
 part.colors=new Float32Array(part.positions.length).fill(.4);
 const out=sparse.runSparseRemesh([part],16,8000);
 assert.equal(out.projectionStats.globalTrees,1);
 assert.ok(out.projectionStats.triangleChecks>0);
 assert.ok(out.mask.every(v=>Math.abs(v-.5)<1e-5));
 assert.ok(out.colors.every(v=>Math.abs(v-.4)<1e-5));
 const source=part.uv.slice();
 assert.throws(()=>sparse.runSparseRemesh([part],16,8000,false,{projectionBudget:10}),/projection work budget/i);
 assert.deepEqual(part.uv,source);
 const {uv,...untextured}=part;
 assert.throws(()=>sparse.runSparseRemesh([untextured],16,8000,false,{projectionBudget:10}),/projection work budget/i);
});

test('sparse remesh labels each face with the nearest source material without changing geometry or face sets',()=>{
 const part=box();
 part.faceIds=Uint8Array.from({length:part.indices.length/3},(_,i)=>1+Math.floor(i/2));
 const basis=sparse.runSparseRemesh([part],16,8000);
 const materialIds=Uint8Array.from(part.faceIds,id=>id%3);
 const result=sparse.runSparseRemesh([{...part,materialIds,materialCount:3}],16,8000);
 assert.deepEqual(result.indices,basis.indices);
 assert.deepEqual(result.positions,basis.positions);
 assert.deepEqual(result.faceIds,basis.faceIds);
 assert.deepEqual(result.materialIds,Uint8Array.from(result.faceIds,id=>id%3));
 for(const invalid of [materialIds.subarray(1),Uint8Array.from(materialIds,()=>3)]){
  assert.throws(()=>sparse.runSparseRemesh([{...part,materialIds:invalid,materialCount:3}],16,8000),/invalid sparse material/i);
 }
});

test('multi-material sparse UV transfer keeps each face in its material chart',()=>{
 const part=box(),g=new T.BoxGeometry(2,2,2);
 part.materialIds=Uint8Array.from({length:part.indices.length/3},(_,i)=>Math.floor(i/2)%2);
 part.materialCount=2;
 part.uv=Float32Array.from(g.attributes.uv.array,(v,i)=>i%2?v:((Math.floor(i/8)%2)+.05+.9*v)/2);
 part.uvAlt=Float32Array.from(part.uv,v=>v*.8+.1);
 const result=sparse.runSparseRemesh([part],16,8000);
 assert.equal(new Set(result.materialIds).size,2);
 assert.equal(result.uvAlt.length,result.uv.length);
 for(let i=0;i<result.indices.length;i++){
  const u=result.uv[result.indices[i]*2];
  assert.equal(Math.floor(u*2),result.materialIds[Math.floor(i/3)]);
 }
});

test('the mixed-cell preview honors its final mesh budget and rejects incompatible density options',async()=>{
 const part=box();
 const result=await sparse.runSparsePreviewInWorker([part],16,1300,true,{mixedCells:true});
 assert.deepEqual(result.mixedCells,{coarseCells:384,fineCells:200});
 assert.equal(result.indices.length/3,1164);
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,0);
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,1000,true,{mixedCells:true}),/exceeds the triangle budget/i);
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,1300,true,{mixedCells:true,adaptiveDensity:true}),/no other density mode/i);
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,1300,true,{mixedCells:true,localShells:true}),/at least two/i);
});

test('hierarchical sampling previews one closed solid and keeps its simplification modes separate',async()=>{
 const part=box();
 const result=await sparse.runSparsePreviewInWorker([part],16,10000,true,{hierarchicalField:true});
 assert.ok(result.hierarchicalStats?.prunedExterior>0&&result.hierarchicalStats?.prunedInterior>0);
 assert.ok(result.hierarchicalStats.samples<33**3/2);
 const ordinary=sparse.runSparseRemesh([part],16,10000,true);
 const pointSet=mesh=>new Set(Array.from({length:mesh.positions.length/3},(_,i)=>
  [...mesh.positions.subarray(3*i,3*i+3)].map(v=>v.toFixed(6)).join(',')));
 assert.equal(result.indices.length,ordinary.indices.length);
 assert.deepEqual(pointSet(result),pointSet(ordinary));
 assert.equal(result.signMode,'scanline');
 assert.equal(result.signingWorkers,1);
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,0);
 assert.ok(Math.abs(result.volume-8)<1e-5);
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,10000,true,{hierarchicalField:true,adaptiveDensity:true}),/choose one|no other|cannot combine/i);
});

test('hierarchical sampling sparsifies each separated solid and retains the mixed output and both masks',async()=>{
 const part=pairedBoxes(.25,3),options={localShells:true,mixedCells:true};
 const full=await sparse.runSparsePreviewInWorker([part],16,2600,true,options);
 const progress=[];
 const out=await sparse.runSparsePreviewInWorker([part],16,2600,true,{...options,hierarchicalField:true,onProgress:event=>progress.push(event)});
 assert.deepEqual(progress.filter(e=>e.stage==='sample'&&e.completed===1).map(e=>[e.shell,e.shellCount,e.resolution]),[[1,2,16],[2,2,16]]);
 assert.equal(out.signMode,'scanline');
 assert.equal(out.hierarchicalStats.samples,18358);
 assert.ok(out.hierarchicalStats.compactedBlocks>0);
 assert.deepEqual(out.shellVoxels,full.shellVoxels);
 assert.deepEqual(out.mixedCells,full.mixedCells);
 const coords=list=>Array.from({length:list.length/3},(_,i)=>Array.from(list.subarray(3*i,3*i+3)).join(',')).sort();
 assert.deepEqual(coords(out.positions),coords(full.positions));
 assert.equal(out.indices.length,full.indices.length);
 assert.ok(Math.abs(out.volume-(8+.25**3))<1e-5);
 assert.ok(out.mask.some(w=>Math.abs(w-.9)<1e-6)&&out.mask.some(w=>Math.abs(w-.1)<1e-6));
 await assert.rejects(sparse.runSparsePreviewInWorker([part],16,2200,true,{...options,hierarchicalField:true}),/triangle budget/i);
 await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.25,0)],16,8000,true,{...options,hierarchicalField:true}),/separated|overlap|nested/i);
});

test('the hierarchical preview can feed variable-size output cells in one validated solid',async()=>{
 const part=box();
 const result=await sparse.runSparsePreviewInWorker([part],16,1300,true,{hierarchicalField:true,mixedCells:true});
 const baseline=await sparse.runSparsePreviewInWorker([part],16,1300,true,{mixedCells:true});
 assert.ok(result.hierarchicalStats?.samples>0);
 assert.deepEqual(result.mixedCells,baseline.mixedCells);
 assert.equal(result.indices.length,baseline.indices.length);
 assert.ok(Math.abs(result.volume-baseline.volume)<1e-6);
});

test('the hierarchical and mixed-cell path retains the hole in a curved torus without coarsening it',async()=>{
 const g=new T.TorusGeometry(2,.6,12,16);
 const part={positions:Float32Array.from(g.attributes.position.array,v=>Math.round(v*1e6)/1e6),indices:Uint32Array.from(g.index.array)};
 const result=await sparse.runSparsePreviewInWorker([part],16,15000,true,{hierarchicalField:true,mixedCells:true});
 assert.equal(result.mixedCells.coarseCells,0);
 assert.ok(result.mixedCells.fineCells>350);
 const topology=buildSculptConnectivity(result.positions,result.indices);
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,0);
});

test('wrapped UV charts project shared corners on the side selected by each face',async()=>{
 const {transferSparseUv}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const positions=Float32Array.of(0,0,0, 1,0,0, 0,1,0, 0,0,0, 0,1,0, -1,0,0);
 const part={positions,indices:Uint32Array.of(0,1,2,3,4,5),
   uv:Float32Array.of(0,0, .2,0, 0,1, 1,0, 1,1, .8,0),
   uvAlt:Float32Array.of(1,0, .8,0, 1,1, 0,0, 0,1, .2,0)};
 const output={positions:Float32Array.of(0,0,0, 1,0,0, 0,1,0, -1,0,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 transferSparseUv(part,output,{triangleChart:Uint16Array.of(0,0),chartCount:1,internalSeams:1});
 assert.equal(output.positions.length/3,6);
 const out=Array.from(output.indices,i=>output.uv[2*i]);
 assert.deepEqual(out,[0,Math.fround(.2),0,1,1,Math.fround(.8)]);
 assert.equal(output.uvAlt[output.indices[0]*2],1);
 assert.equal(output.uvAlt[output.indices[3]*2],0);
});

test('wrapped source neighbors preserve a seam jump smaller than half a UV unit',async()=>{
 const {transferSparseUv}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const positions=Float32Array.of(0,0,0,1,0,0,0,1,0,0,0,0,0,1,0,-1,0,0);
 const part={positions,indices:Uint32Array.of(0,1,2,3,4,5),
   uv:Float32Array.of(.1,0,.2,0,.1,1,.4,0,.4,1,.3,0)};
 const output={positions:Float32Array.of(0,0,0,1,0,0,0,1,0,-1,0,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 const info={triangleChart:Uint16Array.of(0,0),chartCount:1,internalSeams:1,seamPairs:Uint32Array.of(0,1)};
 transferSparseUv(part,output,info);
 assert.equal(output.positions.length/3,6);
 assert.equal(output.uv[output.indices[0]*2],Math.fround(.1));
 assert.equal(output.uv[output.indices[3]*2],Math.fround(.4));
});

test('wrapped-chart reduction can reach a tighter budget without changing closed torus topology',async()=>{
 const g=new T.TorusGeometry(.73,.27,12,28);
 const p=Float32Array.from(g.attributes.position.array,v=>Math.abs(v)<1e-7?0:v);
 const uv=g.attributes.uv.array,uvAlt=Float32Array.from(uv,(v,i)=>i%2?v:1-v);
 const out=await sparse.runSparsePreviewInWorker([{positions:p,indices:Uint32Array.from(g.index.array),uv,uvAlt}],16,3000,true,
   {signMode:'scanline',adaptiveDensity:true});
 assert.equal(out.indices.length/3,3000);
 assert.equal(out.uv.length,out.uvAlt.length);
 assert.ok(out.wrappedUvSeams>0);
 assert.ok(Number.isInteger(out.wrappedUvStretchFaces));
 assert.ok(out.wrappedUvStretchFaces>=0&&out.wrappedUvStretchFaces<out.indices.length/3);

 const positions=[],ids=new Map(),indices=Uint32Array.from(out.indices,i=>{
  const point=out.positions.slice(3*i,3*i+3),key=point.join(',');
  if(!ids.has(key)){ids.set(key,ids.size);positions.push(...point);}
  return ids.get(key);
 });
 const topology=buildSculptConnectivity(Float32Array.from(positions),indices);
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,0);
 const input={positions:p,indices:Uint32Array.from(g.index.array),uv,uvAlt};
 await assert.rejects(sparse.runSparsePreviewInWorker([input],16,1800,true,
   {signMode:'scanline',adaptiveDensity:true}),/collapsed UV triangles/i);

});

test('cap pole zero-area faces are skipped only in a closed temporary remesh source',async()=>{
 const g=new T.CapsuleGeometry(.5,1,6,24),positions=Float32Array.from(g.attributes.position.array,v=>Math.abs(v)<1e-7?0:v);
 const indices=Uint32Array.from(g.index.array),uv=g.attributes.uv.array;
 const snapshot=indices.slice();
 const mesh=await sparse.runSparsePreviewInWorker([{positions,indices,uv,uvAlt:uv.slice()}],16,10000,true,{signMode:'scanline'});
 assert.equal(mesh.uv.length,mesh.uvAlt.length);
 assert.ok(mesh.indices.length>0);
 assert.deepEqual(indices,snapshot);
 assert.ok(Math.abs(mesh.volume-mesh.originalVolume)<1e-6);
});

test('sparse preview refuses a closed result that silently drops a detached tiny shell',async()=>{
 const big=new T.BoxGeometry(2,2,2),small=new T.BoxGeometry(.0625,.0625,.0625);
 small.translate(1.5,.217,.387);
 const p=big.attributes.position,positions=Float32Array.of(...p.array,...small.attributes.position.array);
 const indices=Uint32Array.of(...big.index.array,...Array.from(small.index.array,i=>i+p.count)),before=indices.slice();
 await assert.rejects(sparse.runSparsePreviewInWorker([{positions,indices}],16,12000,false,{signMode:'scanline'}),
  /would change the closed shell topology.*Try Separate shell grids/i);
 assert.deepEqual(indices,before);
 const result=await sparse.runSparsePreviewInWorker([{positions,indices}],16,12000,false,{signMode:'scanline',localShells:true});
 assert.equal(closedShellSignature(result.positions,result.indices),'2:1,2:1');
 assert.ok(result.positions.some((value,i)=>i%3===0&&value>1.45));
 assert.ok(result.shellVoxels[1]<result.shellVoxels[0]/20);

});

test('separate shell grids preserve five closed solids under one bounded triangle budget',async()=>{
 const make=count=>{
 const packs=[];
 for(let i=0;i<count;i++){
  const g=new T.BoxGeometry(2,2,2);g.translate(i*3,0,0);
  packs.push({positions:g.attributes.position.array,indices:g.index.array});
 }
 let offset=0;
 const part={positions:Float32Array.of(...packs.flatMap(p=>Array.from(p.positions))),
  indices:Uint32Array.of(...packs.flatMap(p=>{
   const result=Array.from(p.indices,v=>v+offset);offset+=p.positions.length/3;return result;
  }))};
 return part;};
 const part=make(5);
 const result=await sparse.runSparsePreviewInWorker([part],16,18000,true,{signMode:'scanline',localShells:true});
 assert.equal(result.shellVoxels.length,5);
 assert.equal(closedShellSignature(result.positions,result.indices),'2:1,2:1,2:1,2:1,2:1');
 assert.ok(result.indices.length/3<=18000);
 const eight=await sparse.runSparsePreviewInWorker([make(8)],16,26000,true,{signMode:'scanline',localShells:true});
 assert.equal(eight.shellVoxels.length,8);
 assert.equal(closedShellSignature(eight.positions,eight.indices),Array(8).fill('2:1').join(','));
 await assert.rejects(sparse.runSparsePreviewInWorker([make(9)],16,35000,true,
  {signMode:'scanline',localShells:true}),/two to eight/);
});

test('fine scanline remesh keeps a subdivided rectangular solid closed after Float32 rounding',async()=>{
 const g=new T.BoxGeometry(2,1.6,1.5,8,8,8);
 const input={positions:g.attributes.position.array,indices:g.index.array};
 const out=await sparse.runSparsePreviewInWorker([input],40,40000,false,{signMode:'scanline'});
 assert.equal(out.resolution,40);
 assert.equal(closedShellSignature(out.positions,out.indices),'2:1');
 assert.ok(Math.abs(out.volume-4.8)/4.8<.01);
});

test('independent wrapped torus shells reduce without losing either hole or collapsing UVs',async()=>{
 const torus=new T.TorusGeometry(.73,.27,12,28);
 const p=Float32Array.from(torus.attributes.position.array,v=>Math.abs(v)<1e-7?0:v);
 const shifted=p.map((v,i)=>v*.25+(i%3===0?3:0));
 const uv=Float32Array.of(...torus.attributes.uv.array,...torus.attributes.uv.array);
 const input={positions:Float32Array.of(...p,...shifted),uv,uvAlt:uv.map((v,i)=>i%2?v:1-v),
  indices:Uint32Array.of(...torus.index.array,...torus.index.array.map(i=>i+p.length/3))};
 const out=await sparse.runSparsePreviewInWorker([input],16,6000,true,
   {localShells:true,adaptiveDensity:true,signMode:'scanline'});
 assert.ok(out.indices.length/3<=6000&&out.wrappedUvSeams>0);
 assert.deepEqual(out.shellVoxels,[.125,.03125]);
 const coords=[],seen=new Map();
 const triangles=Uint32Array.from(out.indices,i=>{
  const pos=out.positions.subarray(3*i,3*i+3),key=pos.join(',');
  if(!seen.has(key)){seen.set(key,seen.size);coords.push(...pos);}
  return seen.get(key);
 });
 assert.equal(closedShellSignature(Float32Array.from(coords),triangles),'0:1,0:1');
 assert.equal(out.uv.length,out.uvAlt.length);
 const recovered=await sparse.runSparsePreviewInWorker([input],16,3392,true,
   {localShells:true,adaptiveDensity:true,signMode:'scanline'});
 assert.ok(recovered.indices.length/3<=3392);
 assert.deepEqual(recovered.shellVoxels,out.shellVoxels);
 assert.ok(recovered.uvBudgetRetried>0);
});

for(const mode of [{hierarchicalField:true},{mixedCells:true},{hierarchicalField:true,mixedCells:true}]){
 test('shared lattice preserves each detached solid independently '+JSON.stringify(mode),async()=>{
  const part=pairedBoxes(1,3),original=part.positions.slice();
  const out=await sparse.runSparsePreviewInWorker([part],24,10000,true,{...mode,signMode:'scanline'});
  assert.equal(out.sharedShellCount,2);
  assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,0);
  const sums=[0,0];
  for(let i=0;i<out.indices.length;i+=3){
   const [a,b,c]=Array.from(out.indices.slice(i,i+3),id=>new T.Vector3().fromArray(out.positions,id*3));
   const slot=Number(a.x>1.75);
   assert.equal(Number(b.x>1.75),slot);
   assert.equal(Number(c.x>1.75),slot);
   sums[slot]+=a.dot(b.cross(c))/6;
  }
  assert.ok(Math.abs(sums[0]-8)<1e-5&&Math.abs(sums[1]-1)<1e-5,String(sums));
  assert.deepEqual(part.positions,original);
  await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.5,0)],24,10000,true,mode),/nested|separated/);
  await assert.rejects(sparse.runSparsePreviewInWorker([pairedBoxes(.02,3)],16,10000,true,mode),/Separate shell grids/);
 });
}

test('shared hierarchical field supports eight detached solids and refuses a ninth or an inverted island',async()=>{
 const cubes=count=>{
  const positions=[],indices=[];
  for(let i=0;i<count;i++){
   const cube=new T.BoxGeometry(1,1,1);
   cube.translate((i&1)*2,((i>>1)&1)*2,(i>>2)*2);
   const offset=positions.length/3;
   positions.push(...cube.attributes.position.array);
   indices.push(...Array.from(cube.index.array,v=>v+offset));
  }
  return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 };
 const options={hierarchicalField:true,mixedCells:true};
 const preview=part=>sparse.runSparsePreviewInWorker([part],16,12000,true,options);
 const result=await preview(cubes(8));
 assert.equal(result.sharedShellCount,8);
 assert.equal(closedShellSignature(result.positions,result.indices),Array(8).fill('2:1').join(','));
 assert.ok(Math.abs(result.volume-8)<1e-5);
 await assert.rejects(preview(cubes(9)),/two to eight/);
 const inward=cubes(2);
 inward.indices.subarray(36).reverse();
 await assert.rejects(preview(inward),/outward/);
});

test('hierarchical reconstructions report bounded processed-cell progress for each extraction mode',async()=>{
 const part=box();
 for(const mixedCells of [false,true]){
  const options={hierarchicalField:true,mixedCells};
  const snapshot=await sparse.runSparsePreviewInWorker([part],16,10000,true,options);
  const events=[];
  const reported=await sparse.runSparsePreviewInWorker([part],16,10000,true,{...options,onProgress:event=>events.push(event)});
  assert.deepEqual(reported,snapshot);
  const candidateCells=reported.hierarchicalStats.candidateCells;
  const steps=events.filter(event=>event.stage==='surface'&&Number.isInteger(event.processedCells));
  assert.ok(steps.length>=2&&steps.length<=8);
  assert.ok(steps.every((event,i)=>event.totalCells===candidateCells&&
   event.processedCells>(steps[i-1]?.processedCells??0)&&event.processedCells<event.totalCells));
  assert.ok(events.findIndex(event=>event.stage==='surface'&&event.completed===1)>events.indexOf(steps.at(-1)));
 }
});
