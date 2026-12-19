import test from 'node:test';
import assert from 'node:assert/strict';
import {SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';
import {buildSculptConnectivity} from '../app/src/main/assets/js/sculpt-connectivity.mjs';
import * as surface from '../app/src/main/assets/js/sparse-sculpt-surface.mjs';
import {closedShellSignature} from '../app/src/main/assets/js/sparse-adaptive-density.mjs';

function volume(sdf,bounds=5){
 const field=new SparseSculptVolume();
 for(let z=-bounds;z<=bounds;z++)for(let y=-bounds;y<=bounds;y++)for(let x=-bounds;x<=bounds;x++){
  const d=sdf(x,y,z);
  if(Math.abs(d)<=2)field.set(x,y,z,d);
 }
 return field;
}
function box(x,y,z){
 const X=Math.abs(x)-1,Y=Math.abs(y)-1,Z=Math.abs(z)-1;
 return Math.hypot(Math.max(X,0),Math.max(Y,0),Math.max(Z,0))+Math.min(Math.max(X,Y,Z),0);
}
function signedVolume({positions:p,indices}){
 let sum=0;
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  sum+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])+
    p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);
 }
 return sum/6;
}

test('sparse surface extraction of a fractional sphere is closed, deterministic, and outward',()=>{
 const r=2.65,origin=[.17,-.23,.31],field=volume((x,y,z)=>Math.hypot(x-origin[0],y-origin[1],z-origin[2])-r);
 const before=field.stats,mesh=surface.reconstructSparseSurface(field);
 const connectivity=buildSculptConnectivity(mesh.positions,mesh.indices);
 assert.equal(connectivity.boundaryCount,0);
 assert.equal(new Set(mesh.indices).size,mesh.positions.length/3);
 assert.ok(mesh.mixedCells>0);
 const exact=4*Math.PI*r**3/3;
 assert.ok(signedVolume(mesh)>exact*.78&&signedVolume(mesh)<exact*1.05);
 assert.deepEqual(surface.reconstructSparseSurface(field),mesh);
 assert.deepEqual(field.stats,before);
});

test('zero-valued cube corners are shared once and output follows origin and voxel size',()=>{
 const field=volume(box);
 const mesh=surface.reconstructSparseSurface(field,{origin:[5,-2,3],voxelSize:.5});
 const p=mesh.positions;
 assert.equal(buildSculptConnectivity(p,mesh.indices).boundaryCount,0);
 assert.equal(new Set(mesh.indices).size,p.length/3);
 const axes=[0,1,2].map(k=>Array.from(p).filter((_,i)=>i%3===k));
 assert.deepEqual(axes.map(a=>Math.min(...a)),[4.5,-2.5,2.5]);
 assert.deepEqual(axes.map(a=>Math.max(...a)),[5.5,-1.5,3.5]);
 assert.equal(signedVolume(mesh),1);
});

test('sparse extraction refuses unknown crossing cells and exceeds no mesh or work cap',()=>{
 const unknown=new SparseSculptVolume();
 unknown.set(0,0,0,-.5);unknown.set(1,0,0,.5);
 assert.throws(()=>surface.reconstructSparseSurface(unknown),/incomplete.*band/i);
 assert.throws(()=>surface.reconstructSparseSurface(new SparseSculptVolume()),/no.*surface/i);
 const field=volume(box);
 assert.throws(()=>surface.reconstructSparseSurface(field,{maxCells:2}),/cell budget/i);
 assert.throws(()=>surface.reconstructSparseSurface(field,{maxTriangles:3}),/triangle budget/i);
 assert.throws(()=>surface.reconstructSparseSurface(field,{maxVertices:3}),/vertex budget/i);
});

test('unattached zero plateaus do not create a second solid',()=>{
 const field=volume(box),expected=surface.reconstructSparseSurface(field);
 for(let z=17;z<=20;z++)for(let y=17;y<=20;y++)for(let x=17;x<=20;x++){
  field.set(x,y,z,x>=18&&x<=19&&y>=18&&y<=19&&z>=18&&z<=19?0:1);
 }
 assert.deepEqual(surface.reconstructSparseSurface(field),expected);
 const zerosOnly=new SparseSculptVolume();
 for(let z=0;z<=2;z++)for(let y=0;y<=2;y++)for(let x=0;x<=2;x++)zerosOnly.set(x,y,z,x===1&&y===1&&z===1?0:1);
 assert.throws(()=>surface.reconstructSparseSurface(zerosOnly),/no.*surface/i);
});

test('fresh voxel quads form a closed outward quad torus without filling its hole',()=>{
 const field=volume((x,y,z)=>Math.hypot(Math.hypot(x-.21,z+.17)-4.6,y-.31)-1.9,9);
 const before=field.stats,cage=surface.reconstructSparseQuads(field),points=Float32Array.from(cage.points.flat());
 assert.ok(cage.faces.length>100&&cage.faces.every(face=>face.length===4));
 const indices=Uint32Array.from(cage.faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]));
 const topo=buildSculptConnectivity(points,indices);
 assert.equal(topo.boundaryCount,0);
 assert.equal(topo.vertexCount-topo.edges.length+topo.faces.length,0);
 assert.ok(signedVolume({positions:points,indices})>200);
 assert.deepEqual(surface.reconstructSparseQuads(field),cage);
 assert.deepEqual(field.stats,before);
});

test('voxel quads reject ambiguous cells, missing crossing samples, and oversize previews',()=>{
 const ambiguous=new SparseSculptVolume();
 for(let x=-1;x<=2;x++)for(let y=-1;y<=2;y++)for(let z=-1;z<=2;z++){
  ambiguous.set(x,y,z,(z===0&&x===y&&(x===0||x===1))?-.5:.5);
 }
 assert.throws(()=>surface.reconstructSparseQuads(ambiguous),/ambiguous.*cell/i);
 const incomplete=new SparseSculptVolume();incomplete.set(0,0,0,-.5);incomplete.set(1,0,0,.5);
 assert.throws(()=>surface.reconstructSparseQuads(incomplete),/incomplete.*band/i);
 assert.throws(()=>surface.reconstructSparseQuads(volume(box),{maxQuads:2}),/quad budget/i);
});

test('mixed-size surface cells coarsen flats while retaining detail on one closed rounded solid',()=>{
 const field=volume((x,y,z)=>{
  const q=[Math.abs(x+.19)-6,Math.abs(y-.13)-5,Math.abs(z+.28)-4];
  return Math.hypot(...q.map(v=>Math.max(0,v)))+Math.min(Math.max(...q),0)-1.35;
 },10);
 const original=surface.reconstructSparseQuads(field);
 const result=surface.reconstructSparseMixedCells(field);
 assert.ok(result.coarseCells>0&&result.fineCells>0);
 assert.ok(result.indices.length<original.faces.length*6*.85);
 const topology=buildSculptConnectivity(result.positions,result.indices);
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,2);
 const reference={positions:Float32Array.from(original.points.flat()),indices:Uint32Array.from(original.faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]))};
 assert.ok(Math.abs(signedVolume(result)-signedVolume(reference))/signedVolume(reference)<.01);
 assert.ok(result.sampleDeviation<=.22);
 assert.deepEqual(surface.reconstructSparseMixedCells(field),result);
});

test('sparse reconstruction marks one bit per cell across block boundaries and distant coordinates',async()=>{
 const {SparseCellVisits}=await import('../app/src/main/assets/js/sparse-sculpt-volume.mjs');
 const marks=new SparseCellVisits(515,'Test cell budget exceeded.');
 for(let z=-8;z<0;z++)for(let y=-8;y<0;y++)for(let x=-8;x<0;x++)assert.equal(marks.mark(x,y,z),true);
 assert.equal(marks.mark(-1,-1,-1),false);
 assert.deepEqual(marks.stats,{cells:512,blocks:1,allocatedBytes:64});
 for(const x of [0,524288,-524289])assert.equal(marks.mark(x,-1,-1),true);
 assert.equal(marks.mark(524288,-1,-1),false);
 assert.throws(()=>marks.mark(1,1,1),/test cell budget/i);
 assert.deepEqual(marks.stats,{cells:515,blocks:4,allocatedBytes:256},'Over-budget marking must not mutate storage.');
});

test('explicit triangle and quad cell lists still reject a duplicate in a negative block',()=>{
 const field=volume(box),candidateCells=[[-1,-1,-1],[-1,-1,-1]];
 assert.throws(()=>surface.reconstructSparseSurface(field,{candidateCells}),/duplicate sparse candidate cell/i);
 assert.throws(()=>surface.reconstructSparseQuads(field,{candidateCells}),/duplicate voxel quad candidate cell/i);
});

test('packed lattice crossing identities agree across shared edges without colliding at distant coordinates',()=>{
 const {sparseLatticeCrossingKey:key}=surface;
 const seen=new Set();
 for(const start of [[0,0,0],[-1,-1,-1],[-16385,0,0],[16383,16383,16383],
   [-16384,-16384,-16384],[16384,0,0],[1000000000,-1000000000,1]]){
  const local=new Set();
  for(let z=-1;z<=1;z++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
   const end=start.map((v,i)=>v+[x,y,z][i]),id=key(start,end);
   assert.equal(id,key(end,start));
   assert.ok(!local.has(id),'Different edges at the same point must keep distinct IDs.');
   local.add(id);
  }
  assert.equal(local.size,27);
  const id=key(start,start);
  assert.ok(!seen.has(id),'Lattice points near key range limits must remain distinct.');
  seen.add(id);
 }
 assert.equal(typeof key([0,0,0],[1,-1,1]),'number');
 assert.equal(typeof key([16384,0,0],[16385,0,0]),'string');
});

test('distant lattice fallback keeps the same triangle and quad reconstruction after recentering',()=>{
 const source=volume((x,y,z)=>Math.hypot(x-.17,y+.23,z-.31)-2.52);
 const distant=new SparseSculptVolume(),offset=[32768,-32768,524288];
 for(const [x,y,z,d] of source.samples())distant.set(x+offset[0],y+offset[1],z+offset[2],d);
 const origin=offset.map(v=>-v);
 for(const reconstruct of [surface.reconstructSparseSurface,surface.reconstructSparseQuads]){
  const a=reconstruct(source),b=reconstruct(distant,{origin});
  assert.deepEqual(a.indices??a.faces,b.indices??b.faces);
  const p=a.positions??a.points.flat(),q=b.positions??b.points.flat();
  assert.equal(p.length,q.length);
  assert.ok(p.every((v,i)=>Math.abs(v-q[i])<3e-7));
 }
});

test('reconstruction can return a shell signature from its strict validation pass',()=>{
 const field=volume((x,y,z)=>Math.max(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))-4.25,
   1.4-Math.max(Math.abs(x),Math.abs(y),Math.abs(z))),7);
 const baseline=surface.reconstructSparseSurface(field);
 const {shellSignature,...mesh}=surface.reconstructSparseSurface(field,{includeShellSignature:true});
 assert.deepEqual(mesh,baseline);
 assert.equal(shellSignature,'2:-1,2:1');
 assert.equal(shellSignature,closedShellSignature(mesh.positions,mesh.indices));
});

test('mixed reconstruction reports the validated final signature with and without merges',()=>{
 const fixtures=[
  [volume((x,y,z)=>Math.hypot(x-.17,y+.23,z-.31)-2.52),false],
  [volume((x,y,z)=>Math.max(Math.abs(x)-4.15,Math.abs(y)-4.23,Math.abs(z)-4.31),7),true]
 ];
 for(const [field,merges] of fixtures){
  const baseline=surface.reconstructSparseMixedCells(field);
  const {shellSignature,...mesh}=surface.reconstructSparseMixedCells(field,{includeShellSignature:true});
  assert.equal(mesh.coarseCells>0,merges);
  assert.deepEqual(mesh,baseline);
  assert.equal(shellSignature,closedShellSignature(mesh.positions,mesh.indices));
 }
});
