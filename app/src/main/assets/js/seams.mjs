// A UV seam splits one point of a surface into copies. Whatever moves or shades the surface has to treat the copies as one point,
// or the seam opens and shows.
const known=new WeakMap();
const row=(a,i)=>[a[3*i],a[3*i+1],a[3*i+2]];
function alike(normals,i,j){
  const [a,b]=[row(normals,i),row(normals,j)],d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  return d>0&&d*d>.9998*(a[0]**2+a[1]**2+a[2]**2)*(b[0]**2+b[1]**2+b[2]**2);
}

// The first vertex at the same place, for every vertex, or null when no place repeats. With normals, only copies shaded as one
// count, so hard edges stay hard.
export function firstCopies(positions,normals=null){
  const n=positions.length/3,size=2**Math.ceil(Math.log2(2*n+2)),heads=new Int32Array(size).fill(-1),next=new Int32Array(n).fill(-1),first=new Uint32Array(n);
  const bits=new Int32Array(Float32Array.from(positions,v=>v+0).buffer);let found=false;
  for(let i=0;i<n;i++){
    const [x,y,z]=row(bits,i);let h=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);h=(h^h>>>15)&size-1;
    let j=heads[h];
    while(j>=0&&!(bits[3*j]===x&&bits[3*j+1]===y&&bits[3*j+2]===z&&(!normals||alike(normals,i,j)))) j=next[j];
    if(j>=0){first[i]=j;found=true;}else{first[i]=i;next[i]=heads[h];heads[h]=i;}
  }
  return found?first:null;
}

// Every vertex that shares a place with the given ones, and the centre of those places counted once each.
export function withCopies(positions,vertexIds){
  const first=firstCopies(positions),places=new Set(vertexIds.map(v=>first?first[v]:v)),pivot=[0,0,0];
  for(const v of places) for(let axis=0;axis<3;axis++) pivot[axis]+=positions[3*v+axis]/places.size;
  return {pivot,vertexIds:first?Array.from(first.keys()).filter(v=>places.has(first[v])):vertexIds};
}

const plain=a=>a&&!a.isInterleavedBufferAttribute&&!a.normalized&&a.itemSize===3;
// Copies that share one normal. Decided once for a topology, while its normals are the authored ones.
export function softCopies(geometry){
  const {index,attributes:{position,normal}}=geometry;
  if(!index||!plain(position)) return null;
  const saved=known.get(index);
  if(saved&&saved.array===index.array&&saved.version===index.version&&saved.count===position.count) return saved.first;
  const first=plain(normal)&&normal.count===position.count?firstCopies(position.array,normal.array):null;
  return setSoftCopies(geometry,first);
}
export function setSoftCopies({index,attributes:{position}},first){
  known.set(index,{array:index.array,version:index.version,count:position.count,first,lists:null});
  return first;
}
// The copies of every split point, as lists of vertices.
export function copyLists(geometry){
  const first=softCopies(geometry);
  if(!first) return null;
  return known.get(geometry.index).lists??=groupCopies(first);
}
export function groupCopies(first){
  const lists=new Map();
  first.forEach((f,i)=>{if(f!==i){if(!lists.has(f)) lists.set(f,[f]);lists.get(f).push(i);}});
  for(const ids of [...lists.values()]) for(const i of ids) lists.set(i,ids);
  return lists;
}

// Triangles around every vertex, or null for a mesh with broken triangles.
export function incidence(index,count){
  const offsets=new Uint32Array(count+1),triangles=new Uint32Array(index.length);
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    if(a>=count||b>=count||c>=count||a===b||b===c||a===c)return null;
    offsets[a+1]++;offsets[b+1]++;offsets[c+1]++;
  }
  for(let i=1;i<offsets.length;i++)offsets[i]+=offsets[i-1];
  const ends=offsets.slice(0,count);
  for(let i=0;i<index.length;i++)triangles[ends[index[i]]++]=i-i%3;
  return {offsets,triangles};
}
// Area-weighted normal over the triangles of all given copies. Matches Three.js' weighting and Float32 rounding order.
export function sharedNormal(positions,indices,normals,{offsets,triangles},ids){
  let x=0,y=0,z=0;
  for(const v of ids) for(let i=offsets[v];i<offsets[v+1];i++){
    const j=triangles[i],a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2];
    const cx=positions[c]-positions[b],cy=positions[c+1]-positions[b+1],cz=positions[c+2]-positions[b+2];
    const ax=positions[a]-positions[b],ay=positions[a+1]-positions[b+1],az=positions[a+2]-positions[b+2];
    x=Math.fround(x+(cy*az-cz*ay));y=Math.fround(y+(cz*ax-cx*az));z=Math.fround(z+(cx*ay-cy*ax));
  }
  const inv=1/(Math.sqrt(x*x+y*y+z*z)||1);
  for(const v of ids){normals[3*v]=x*inv;normals[3*v+1]=y*inv;normals[3*v+2]=z*inv;}
}

// computeVertexNormals that keeps UV seams smooth.
export function joinedNormals(geometry,around){
  const lists=copyLists(geometry);
  geometry.computeVertexNormals();
  if(!lists) return;
  const {index,attributes:{position,normal}}=geometry,near=around??incidence(index.array,position.count);
  if(near) for(const [v,ids] of lists) if(v===ids[0]) sharedNormal(position.array,index.array,normal.array,near,ids);
}
