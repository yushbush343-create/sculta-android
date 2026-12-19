import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {closedShellSignature,signatureFromClosedConnectivity} from './sparse-adaptive-density.mjs';
import {validateSurfaceDeviation} from './region-transfer.mjs';
import {SparseSculptVolume,SparseCapacityError,SparseCellVisits,SparseCandidateCells} from './sparse-sculpt-volume.mjs';

// Six tetrahedra around the 0-to-7 diagonal, sharing the same face
// diagonals in neighboring cells. Reference: Doi and Koide, IEICE 1991.
const OFFSETS=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
const TETS=[[0,1,3,7],[0,1,5,7],[0,2,3,7],[0,2,6,7],[0,4,5,7],[0,4,6,7]];
const key=p=>p.join(',');

// A sorted lattice corner and one of its 27 unit offsets identify a crossing
// edge (or an exact-zero lattice point). The normal grid key fits exactly in
// a JS number; unusually distant signed coordinates keep a string fallback.
const GRID_KEY_BASE=32768,GRID_KEY_BIAS=GRID_KEY_BASE/2;
function latticeKey([x,y,z],offset){
 if(x>=-GRID_KEY_BIAS&&x<GRID_KEY_BIAS&&y>=-GRID_KEY_BIAS&&y<GRID_KEY_BIAS&&z>=-GRID_KEY_BIAS&&z<GRID_KEY_BIAS)
  return (((x+GRID_KEY_BIAS)*GRID_KEY_BASE+y+GRID_KEY_BIAS)*GRID_KEY_BASE+z+GRID_KEY_BIAS)*32+offset;
 return x+':'+y+':'+z+':'+offset;
}
export function sparseLatticeCrossingKey(a,b){
 if(a[0]>b[0]||a[0]===b[0]&&(a[1]>b[1]||a[1]===b[1]&&a[2]>b[2]))[a,b]=[b,a];
 return latticeKey(a,13+9*(b[0]-a[0])+3*(b[1]-a[1])+b[2]-a[2]);
}
const NEIGHBORS=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
function gridCheck(p){
 if(p.some(v=>Math.abs(v)>1e9))throw new RangeError('Sparse surface exceeds the grid coordinate range.');
}
function zerosAttachedToInterior(field,maxCells){
 // A zero plateau can be reached from an interior lattice node on an exact
 // grid-aligned face. Do not infer a closed solid from unrelated zeros.
 const attached=new Set(),pending=[];
 const add=p=>{
  const id=key(p);
  if(attached.has(id))return;
  if(attached.size>=maxCells)throw new SparseCapacityError('Sparse surface cell budget exceeded by zero samples.');
  attached.add(id);pending.push(p);
 };
 for(const [x,y,z,d] of field.samples())if(d===0){
  const p=[x,y,z];gridCheck(p);
  if(NEIGHBORS.some(([dx,dy,dz])=>field.get(x+dx,y+dy,z+dz)<0))add(p);
 }
 for(let i=0;i<pending.length;i++){
  const [x,y,z]=pending[i];
  for(const [dx,dy,dz] of NEIGHBORS){
   const p=[x+dx,y+dy,z+dz];
   if(field.get(...p)===0)add(p);
  }
 }
 return attached;
}

// Keep scratch state local to one reconstruction. Allocate corner positions
// only for crossing cells, preserving the difference between absent and zero.
function classifyCell(field,base,zeros,distances,interior){
 field.readCell(base[0],base[1],base[2],distances);
 let flags=0;
 for(let i=0;i<8;i++){
  const d=distances[i];
  if(d===undefined){flags|=4;interior[i]=false;continue;}
  const inside=d<0||d===0&&zeros.has(key(base.map((v,k)=>v+OFFSETS[i][k])));
  interior[i]=inside;
  flags|=inside?1:2;
 }
 return flags;
}

// Count extracted candidates, not a guessed percentage for final weld and
// topology validation. Keep cross-thread progress bounded at any grid size.
function candidateProgress(candidates,onProgress){
 if(!onProgress||!candidates)return;
 const total=candidates.length,step=Math.max(256,Math.ceil(total/8));
 return processed=>{
   if(processed<total&&processed%step===0)onProgress(processed,total);
 };
}

const MAX_CELLS=200000,MAX_VERTICES=20000,MAX_TRIANGLES=40000;
const subtract=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export function reconstructSparseSurface(field,{voxelSize=1,origin=[0,0,0],
 maxCells=MAX_CELLS,maxVertices=MAX_VERTICES,maxTriangles=MAX_TRIANGLES,candidateCells,onCandidateProgress,includeShellSignature=false}={}){
 if(!(field instanceof SparseSculptVolume))throw new TypeError('Expected a sparse sculpt field.');
 if(!Number.isFinite(voxelSize)||voxelSize<=0||!Array.isArray(origin)||origin.length!==3||
   ![origin[0],origin[1],origin[2]].every(Number.isFinite))throw new RangeError('Invalid sparse surface grid transform.');
 for(const [value,limit,name] of [[maxCells,MAX_CELLS,'cell'],[maxVertices,MAX_VERTICES,'vertex'],[maxTriangles,MAX_TRIANGLES,'triangle']]){
  if(!Number.isInteger(value)||value<1||value>limit)throw new RangeError('Invalid sparse surface '+name+' budget.');
 }
 if(candidateCells!==undefined&&
    (!(Array.isArray(candidateCells)||candidateCells instanceof SparseCandidateCells)||candidateCells.length>maxCells))
   throw new SparseCapacityError('Sparse candidate cell budget exceeded.');
 const cells=new SparseCellVisits(maxCells,'Sparse surface cell budget exceeded.');
 const vertices=[],faces=[],edgeVertices=new Map(),faceKeys=new Set();
 const attachedZeros=zerosAttachedToInterior(field,maxCells),d=new Array(8),interior=new Array(8);
 const isInside=(p,d)=>d<0||d===0&&attachedZeros.has(key(p));
 let mixedCells=0;

 function vertex(a,b,da,db){
  // Multiple sign-changing lattice edges may end at the same exact-zero node.
  const zero=da===0?a:db===0?b:null;
  const id=zero?latticeKey(zero,13):sparseLatticeCrossingKey(a,b);
  const saved=edgeVertices.get(id);
  if(saved!==undefined)return saved;
  if(vertices.length>=maxVertices)throw new SparseCapacityError('Sparse surface vertex budget exceeded.');
  const i=vertices.length,t=zero?0:da/(da-db);
  vertices.push(zero??a.map((p,k)=>p+(b[k]-p)*t));
  edgeVertices.set(id,i);
  return i;
 }
 function emit(a,b,c,outward){
  if(a===b||a===c||b===c)return;
  const normal=cross(subtract(vertices[b],vertices[a]),subtract(vertices[c],vertices[a]));
  const side=dot(normal,outward);
  if(side===0)return; // Exact-zero collapse has no surface area.
  const lo=Math.min(a,b,c),hi=Math.max(a,b,c),identity=(lo*maxVertices+a+b+c-lo-hi)*maxVertices+hi;
  if(faceKeys.has(identity))return;
  if(faces.length/3>=maxTriangles)throw new SparseCapacityError('Sparse surface triangle budget exceeded.');
  faceKeys.add(identity);
  faces.push(a,side>0?b:c,side>0?c:b);
 }
 function sliceTet(tet,points,d,interior){
  const inside=[],outside=[];
  for(const id of tet)(interior[id]?inside:outside).push(id);
  if(!inside.length||!outside.length)return;
  const mean=(list,k)=>list.reduce((sum,id)=>sum+points[id][k],0)/list.length;
  const outward=[0,1,2].map(k=>mean(outside,k)-mean(inside,k));
  const at=(i,j)=>vertex(points[i],points[j],d[i],d[j]);
  if(inside.length===1){emit(...outside.map(o=>at(inside[0],o)),outward);return;}
  if(outside.length===1){emit(...inside.map(i=>at(i,outside[0])),outward);return;}
  const [a,b]=inside,[c,e]=outside;
  const u=at(a,c),v=at(b,c),w=at(b,e),q=at(a,e);
  emit(u,v,w,outward);emit(u,w,q,outward);
 }
 function visitCell(base){
  const flags=classifyCell(field,base,attachedZeros,d,interior);
  if(!(flags&2))return;
  if(flags&4)throw new Error('Incomplete sparse band across the surface. Increase the band width.');
  if(!(flags&1))return;
  const points=OFFSETS.map(offset=>offset.map((o,k)=>o+base[k]));
  mixedCells++;
  for(const tet of TETS)sliceTet(tet,points,d,interior);
 }
 if(candidateCells!==undefined){
  const progress=candidateProgress(candidateCells,onCandidateProgress);
  for(const base of candidateCells){
   if(!Array.isArray(base)||base.length!==3||!Array.from(base).every(Number.isInteger))
    throw Error('Invalid sparse candidate cell.');
   gridCheck(base);
   if(!cells.mark(...base))throw Error('Duplicate sparse candidate cell.');
   visitCell(base);
   progress?.(cells.size);
  }
 }else for(const [x,y,z,value] of field.samples()){
  if(!isInside([x,y,z],value))continue;
  gridCheck([x,y,z]);
  for(const [dx,dy,dz] of OFFSETS){
   const a=x-dx,b=y-dy,c=z-dz;
   if(cells.mark(a,b,c))visitCell([a,b,c]);
  }
 }
 if(!faces.length)throw new Error('No closed sparse surface at this voxel size.');
 // Distinct lattice crossings can round to the same exported Float32 point.
 // Weld only those exact matches and drop collapsed faces before strict
 // connectivity validation. The caller still verifies the source shell shape.
 const used=new Uint8Array(vertices.length),remap=new Uint32Array(vertices.length),positions=[],byPoint=new Map();
 for(const i of faces)used[i]=1;
 for(let i=0;i<vertices.length;i++)if(used[i]){
  const point=vertices[i].map((value,k)=>Math.fround(origin[k]+voxelSize*value));
  const id=key(point);
  if(!byPoint.has(id)){byPoint.set(id,positions.length/3);positions.push(...point);}
  remap[i]=byPoint.get(id);
 }
 const packed=[];
 for(let i=0;i<faces.length;i+=3){
  const a=remap[faces[i]],b=remap[faces[i+1]],c=remap[faces[i+2]];
  if(a!==b&&a!==c&&b!==c)packed.push(a,b,c);
 }
 const p=Float32Array.from(positions),indices=Uint32Array.from(packed);
 const topology=buildSculptConnectivity(p,indices);
 if(topology.boundaryCount)throw new Error('Sparse reconstruction produced an open surface. Increase the band or resolution.');
 return {positions:p,indices,mixedCells,visitedCells:cells.size,
  ...(includeShellSignature?{shellSignature:signatureFromClosedConnectivity(p,topology)}:{})};
}

// One vertex per crossing cell and one quad around each crossed grid edge.
// Keep ambiguous sign configurations out of the editable cage rather than guessing.
const AXES=[1,2,4];
const CELL_EDGES=OFFSETS.flatMap((_,a)=>AXES.filter(bit=>!(a&bit)).map(bit=>[a,a|bit]));
function connectedSigns(signs,inside){
  const queue=[signs.indexOf(inside)],visited=new Set(queue);
  for(let i=0;i<queue.length;i++)for(const bit of AXES){
    const next=queue[i]^bit;
    if(signs[next]===inside&&!visited.has(next)){visited.add(next);queue.push(next);}
  }
  return visited.size===signs.filter(v=>v===inside).length;
}

export class AmbiguousVoxelQuadCellError extends Error {}

function buildSparseQuads(field,{voxelSize=1,origin=[0,0,0],maxCells=40000,maxQuads=4000,onCell,candidateCells,onCandidateProgress}={}){
  if(!(field instanceof SparseSculptVolume))throw new TypeError('Expected a sparse sculpt field.');
  if(!Number.isFinite(voxelSize)||voxelSize<=0||!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite))
    throw new RangeError('Invalid voxel quad grid transform.');
  if(!Number.isInteger(maxCells)||maxCells<1||maxCells>MAX_CELLS||!Number.isInteger(maxQuads)||
     maxQuads<1||maxQuads>10000)throw new RangeError('Invalid voxel quad work limits.');
  if(candidateCells!==undefined&&
     (!(Array.isArray(candidateCells)||candidateCells instanceof SparseCandidateCells)||candidateCells.length>maxCells))
    throw new SparseCapacityError('Voxel quad candidate cell budget exceeded.');
  const zeros=zerosAttachedToInterior(field,maxCells),cellVertices=new Map(),points=[],cuts=new Map(),faces=[];
  const cells=new SparseCellVisits(maxCells,'Voxel quad cell budget exceeded.');
  const values=new Array(8),signs=new Array(8);
  const inside=(p,d)=>d<0||d===0&&zeros.has(key(p));
  function visitCell(base){
    gridCheck(base);
    const flags=classifyCell(field,base,zeros,values,signs);
    if(!(flags&2))return;
    if(flags&4)throw Error('Incomplete sparse band around a voxel quad surface.');
    if(!(flags&1))return;
    const corners=OFFSETS.map(offset=>offset.map((v,k)=>v+base[k]));
    if(!connectedSigns(signs,true)||!connectedSigns(signs,false))
      throw new AmbiguousVoxelQuadCellError('Ambiguous voxel cell. Try a different grid density.');
    if(points.length>=maxQuads)throw new SparseCapacityError('Voxel quad budget exceeded.');
    cellVertices.set(latticeKey(base,13),points.length);
    onCell?.(base);
    const mean=[0,0,0];let count=0;
    for(const [a,b] of CELL_EDGES){
      if(signs[a]===signs[b])continue;
      const axis=AXES.indexOf(a^b),p=corners[a],q=corners[b];
      const t=values[a]===values[b] ? .5 : values[a]/(values[a]-values[b]);
      for(let k=0;k<3;k++)mean[k]+=p[k]+(q[k]-p[k])*t;
      count++;
      const id=latticeKey(p,13+3**(2-axis));
      if(!cuts.has(id))cuts.set(id,{p,axis,outward:signs[a]});
    }
    // Bias very slightly into the owning cell: exact-zero corners cannot
    // leave coincident vertices in two neighboring cell interiors.
    points.push(mean.map((v,k)=>Math.fround(origin[k]+voxelSize*(.99*v/count+.01*(base[k]+.5)))));
  }
  if(candidateCells!==undefined){
    const progress=candidateProgress(candidateCells,onCandidateProgress);
    for(const base of candidateCells){
      if(!Array.isArray(base)||base.length!==3||!Array.from(base).every(Number.isInteger))
        throw Error('Invalid voxel quad candidate cell.');
      gridCheck(base);
      if(!cells.mark(...base))throw Error('Duplicate voxel quad candidate cell.');
      visitCell(base);
      progress?.(cells.size);
    }
  }else for(const [x,y,z,d] of field.samples()){
    if(!inside([x,y,z],d))continue;
    for(const [a,b,c] of OFFSETS){
      const i=x-a,j=y-b,k=z-c;
      if(cells.mark(i,j,k))visitCell([i,j,k]);
    }
  }
  for(const {p,axis,outward} of cuts.values()){
    const u=(axis+1)%3,v=(axis+2)%3;
    const face=[[1,1],[0,1],[0,0],[1,0]].map(([a,b])=>{
      const base=p.slice();base[u]-=a;base[v]-=b;
      return cellVertices.get(latticeKey(base,13));
    });
    if(face.some(id=>id===undefined))throw Error('Voxel quads did not close around a grid edge.');
    if(faces.length>=maxQuads)throw new SparseCapacityError('Voxel quad budget exceeded.');
    faces.push(outward?face:face.reverse());
  }
  if(!faces.length)throw Error('No closed voxel quad surface at this density.');
  const positions=new Float32Array(points.length*3);
  for(let i=0;i<points.length;i++)positions.set(points[i],3*i);
  const indices=new Uint32Array(faces.length*6);
  for(let i=0;i<faces.length;i++){
    const [a,b,c,d]=faces[i],offset=6*i;
    indices[offset]=indices[offset+3]=a;
    indices[offset+1]=b;
    indices[offset+2]=indices[offset+4]=c;
    indices[offset+5]=d;
  }
  const topology=buildSculptConnectivity(positions,indices);
  if(topology.boundaryCount)throw Error('Voxel quads produced an open surface.');
  return {points,faces,baseline:{positions,indices},topology};
}

export function reconstructSparseQuads(field,options){
 const {points,faces}=buildSparseQuads(field,options);
 return {points,edges:[],faces};
}

// One conservative 2:1 surface level. The field remains uniformly sampled:
// merge dual cells only on near-planar patches, not across creases or voids.
export function reconstructSparseMixedCells(field,options={}){
 const {voxelSize=1,includeShellSignature=false,sampleRegion}=options,owners=[];
 const {points,faces,baseline,baseSignature}=(()=>{
  const {points,faces,baseline,topology}=buildSparseQuads(field,{...options,onCell:base=>owners.push(base)});
  return {points,faces,baseline,baseSignature:signatureFromClosedConnectivity(baseline.positions,topology)};
 })();
 const candidates=new Map(),faceNormals=points.map(()=>[]);
 const regionMarks=sampleRegion?new Int32Array(points.length).fill(-1):null;
 const centerOf=(a,b,c)=>[0,1,2].map(k=>(points[a][k]+points[b][k]+points[c][k])/3);
 const mark=(id,label)=>{
  const prior=regionMarks[id];
  if(prior===-1)regionMarks[id]=label;
  else if(prior!==label)regionMarks[id]=-2;
 };
 for(const [a,b,c,d] of faces){
  if(sampleRegion){
   const first=sampleRegion(centerOf(a,b,c)),second=sampleRegion(centerOf(a,c,d));
   for(const id of [a,b,c])mark(id,first);
   for(const id of [a,c,d])mark(id,second);
  }
  const normal=cross(subtract(points[c],points[a]),subtract(points[d],points[b]));
  const length=Math.hypot(...normal);
  if(length)for(const i of [a,b,c,d])faceNormals[i].push(normal.map(v=>v/length));
 }
 for(let i=0;i<owners.length;i++){
  const id=key(owners[i].map(v=>Math.floor(v/2)));
  if(!candidates.has(id))candidates.set(id,[]);
  candidates.get(id).push(i);
 }
 const merged=points.slice(),alias=Uint32Array.from(points,(_,i)=>i);
 let coarseCells=0,fineCells=points.length,protectedCells=0;
 for(const cluster of candidates.values()){
  // A complete four-cell sheet inside a 2^3 parent. Partial sheets
  // and two near-parallel layers remain at the original lattice scale.
  if(cluster.length!==4)continue;
  const normals=cluster.flatMap(i=>faceNormals[i]);
  if(normals.length<12||normals.some(n=>dot(n,normals[0])<.998))continue;
  const normal=normals[0],center=[0,1,2].map(k=>cluster.reduce((t,i)=>t+points[i][k],0)/4);
  if(cluster.some(i=>Math.abs(dot(subtract(points[i],center),normal))>voxelSize*.035))continue;
  const axis=normal.reduce((best,n,k)=>Math.abs(n)>Math.abs(normal[best])?k:best,0);
  if(Math.abs(normal[axis])<.995||cluster.some(i=>owners[i][axis]!==owners[cluster[0]][axis]))continue;
  if(regionMarks&&(regionMarks[cluster[0]]===-2||cluster.some(id=>regionMarks[id]!==regionMarks[cluster[0]]))){
   protectedCells+=cluster.length;continue;
  }
  merged[cluster[0]]=center;
  cluster.forEach(i=>{alias[i]=cluster[0];});
  coarseCells++;fineCells-=4;
 }
 if(!coarseCells)return {...baseline,coarseCells,fineCells,protectedCells,sampleDeviation:0,rawTriangles:baseline.indices.length/3,
  ...(includeShellSignature?{shellSignature:closedShellSignature(baseline.positions,baseline.indices)}:{})};
 const ids=new Map(),position=[],indices=[];
 for(const face of faces){
  const loop=[];
  for(const corner of face){
   const a=alias[corner];
   if(loop.at(-1)!==a)loop.push(a);
  }
  if(loop.length>1&&loop[0]===loop.at(-1))loop.pop();
  if(loop.length<3)continue;
  if(new Set(loop).size!==loop.length)throw Error('Mixed cells would pinch a surface face.');
  const normal=cross(subtract(points[face[2]],points[face[0]]),subtract(points[face[3]],points[face[1]]));
  for(let i=1;i<loop.length-1;i++){
   const tri=[loop[0],loop[i],loop[i+1]];
   if(dot(normal,cross(subtract(merged[tri[1]],merged[tri[0]]),subtract(merged[tri[2]],merged[tri[0]])))<=0)
    throw Error('Mixed cells would fold a surface face.');
   for(const id of tri){
    if(!ids.has(id)){ids.set(id,position.length/3);position.push(...merged[id]);}
    indices.push(ids.get(id));
   }
  }
 }
 const result={positions:Float32Array.from(position),indices:Uint32Array.from(indices)};
 const shellSignature=closedShellSignature(result.positions,result.indices);
 if(shellSignature!==baseSignature)
  throw Error('Mixed cells would change the closed shell topology.');
 const sampleDeviation=validateSurfaceDeviation(baseline,result,voxelSize*.22);
 return {...result,coarseCells,fineCells,protectedCells,sampleDeviation,rawTriangles:baseline.indices.length/3,
  ...(includeShellSignature?{shellSignature}:{})};
}
