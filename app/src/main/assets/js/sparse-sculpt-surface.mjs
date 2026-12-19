import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseSculptVolume,SparseCapacityError} from './sparse-sculpt-volume.mjs';

// Six tetrahedra around the 0-to-7 diagonal, sharing the same face
// diagonals in neighboring cells. Reference: Doi and Koide, IEICE 1991.
const OFFSETS=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
const TETS=[[0,1,3,7],[0,1,5,7],[0,2,3,7],[0,2,6,7],[0,4,5,7],[0,4,6,7]];
const key=p=>p.join(',');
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

const MAX_CELLS=200000,MAX_VERTICES=20000,MAX_TRIANGLES=40000;
const subtract=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export function reconstructSparseSurface(field,{voxelSize=1,origin=[0,0,0],
 maxCells=MAX_CELLS,maxVertices=MAX_VERTICES,maxTriangles=MAX_TRIANGLES}={}){
 if(!(field instanceof SparseSculptVolume))throw new TypeError('Expected a sparse sculpt field.');
 if(!Number.isFinite(voxelSize)||voxelSize<=0||!Array.isArray(origin)||origin.length!==3||
   ![origin[0],origin[1],origin[2]].every(Number.isFinite))throw new RangeError('Invalid sparse surface grid transform.');
 for(const [value,limit,name] of [[maxCells,MAX_CELLS,'cell'],[maxVertices,MAX_VERTICES,'vertex'],[maxTriangles,MAX_TRIANGLES,'triangle']]){
  if(!Number.isInteger(value)||value<1||value>limit)throw new RangeError('Invalid sparse surface '+name+' budget.');
 }
 const cells=new Set(),vertices=[],faces=[],edgeVertices=new Map(),faceKeys=new Set();
 const attachedZeros=zerosAttachedToInterior(field,maxCells);
 const isInside=(p,d)=>d<0||d===0&&attachedZeros.has(key(p));
 let mixedCells=0;

 function vertex(a,b,da,db){
  // Multiple sign-changing lattice edges may end at the same exact-zero node.
  const zero=da===0?a:db===0?b:null;
  const ka=key(a),kb=key(b),id=zero?'v:'+key(zero):ka<kb?ka+'|'+kb:kb+'|'+ka;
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
  const identity=[a,b,c].sort((x,y)=>x-y).join(':');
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
 for(const [x,y,z,value] of field.samples()){
  if(!isInside([x,y,z],value))continue;
  gridCheck([x,y,z]);
  for(const [dx,dy,dz] of OFFSETS){
   const base=[x-dx,y-dy,z-dz],id=key(base);
   if(cells.has(id))continue;
   if(cells.size>=maxCells)throw new SparseCapacityError('Sparse surface cell budget exceeded.');
   cells.add(id);
   const points=OFFSETS.map(offset=>offset.map((o,k)=>o+base[k])),d=points.map(p=>field.get(...p));
   const interior=d.map((v,i)=>isInside(points[i],v));
   if(!d.some((v,i)=>v!==undefined&&!interior[i]))continue;
   if(d.includes(undefined))throw new Error('Incomplete sparse band across the surface. Increase the band width.');
   mixedCells++;
   for(const tet of TETS)sliceTet(tet,points,d,interior);
  }
 }
 if(!faces.length)throw new Error('No closed sparse surface at this voxel size.');
 // Exact-zero cases can create unused vertices while dropping empty triangles.
 const used=new Uint8Array(vertices.length),remap=new Uint32Array(vertices.length),positions=[];
 for(const i of faces)used[i]=1;
 for(let i=0;i<vertices.length;i++)if(used[i]){
  remap[i]=positions.length/3;
  for(let k=0;k<3;k++)positions.push(origin[k]+voxelSize*vertices[i][k]);
 }
 const p=Float32Array.from(positions),indices=Uint32Array.from(faces,i=>remap[i]);
 const topology=buildSculptConnectivity(p,indices);
 if(topology.boundaryCount)throw new Error('Sparse reconstruction produced an open surface. Increase the band or resolution.');
 return {positions:p,indices,mixedCells,visitedCells:cells.size};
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

export function reconstructSparseQuads(field,{voxelSize=1,origin=[0,0,0],maxCells=40000,maxQuads=4000,onCell}={}){
  if(!(field instanceof SparseSculptVolume))throw new TypeError('Expected a sparse sculpt field.');
  if(!Number.isFinite(voxelSize)||voxelSize<=0||!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite))
    throw new RangeError('Invalid voxel quad grid transform.');
  if(!Number.isInteger(maxCells)||maxCells<1||maxCells>MAX_CELLS||!Number.isInteger(maxQuads)||
     maxQuads<1||maxQuads>10000)throw new RangeError('Invalid voxel quad work limits.');
  const zeros=zerosAttachedToInterior(field,maxCells),cells=new Map(),points=[],cuts=new Map(),faces=[];
  const inside=(p,d)=>d<0||d===0&&zeros.has(key(p));
  for(const [x,y,z,d] of field.samples()){
    if(!inside([x,y,z],d))continue;
    for(const [a,b,c] of OFFSETS){
      const base=[x-a,y-b,z-c],id=key(base);
      if(cells.has(id))continue;
      gridCheck(base);
      if(cells.size>=maxCells)throw new SparseCapacityError('Voxel quad cell budget exceeded.');
      cells.set(id,-1);
      const corners=OFFSETS.map(offset=>offset.map((v,k)=>v+base[k]));
      const values=corners.map(p=>field.get(...p)),signs=values.map((v,i)=>inside(corners[i],v));
      if(!values.some((v,i)=>v!==undefined&&!signs[i]))continue;
      if(values.includes(undefined))throw Error('Incomplete sparse band around a voxel quad surface.');
      if(!connectedSigns(signs,true)||!connectedSigns(signs,false))
        throw new AmbiguousVoxelQuadCellError('Ambiguous voxel cell. Try a different grid density.');
      if(points.length>=maxQuads)throw new SparseCapacityError('Voxel quad budget exceeded.');
      cells.set(id,points.length);
      onCell?.(base);
      const mean=[0,0,0];let count=0;
      for(const [a,b] of CELL_EDGES){
        if(signs[a]===signs[b])continue;
        const axis=AXES.indexOf(a^b),p=corners[a],q=corners[b];
        const t=values[a]===values[b] ? .5 : values[a]/(values[a]-values[b]);
        for(let k=0;k<3;k++)mean[k]+=p[k]+(q[k]-p[k])*t;
        count++;
        cuts.set(key(p)+':'+axis,{p,axis,outward:signs[a]});
      }
      // Bias very slightly into the owning cell: exact-zero corners cannot
      // leave coincident vertices in two neighboring cell interiors.
      points.push(mean.map((v,k)=>Math.fround(origin[k]+voxelSize*(.99*v/count+.01*(base[k]+.5)))));
    }
  }
  for(const {p,axis,outward} of cuts.values()){
    const u=(axis+1)%3,v=(axis+2)%3;
    const face=[[1,1],[0,1],[0,0],[1,0]].map(([a,b])=>{
      const base=p.slice();base[u]-=a;base[v]-=b;
      return cells.get(key(base));
    });
    if(face.some(id=>id===undefined||id<0))throw Error('Voxel quads did not close around a grid edge.');
    if(faces.length>=maxQuads)throw new SparseCapacityError('Voxel quad budget exceeded.');
    faces.push(outward?face:face.reverse());
  }
  if(!faces.length)throw Error('No closed voxel quad surface at this density.');
  const positions=Float32Array.from(points.flat());
  const indices=Uint32Array.from(faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]));
  const topology=buildSculptConnectivity(positions,indices);
  if(topology.boundaryCount)throw Error('Voxel quads produced an open surface.');
  return {points,edges:[],faces};
}
