// Bounded mesh diagnostics and conservative, non-destructive triangle repair.
function check(ok,message){if(!ok)throw Error(message);}
const list=x=>Array.isArray(x)||ArrayBuffer.isView(x);
const edgeKey=(a,b)=>a<b?a+','+b:b+','+a;
function verify({positions,indices}){
  check(list(positions)&&positions.length%3===0&&positions.length<=450000&&Array.from(positions).every(Number.isFinite),'Mesh positions must be finite XYZ (150k vertex limit).');
  check(list(indices)&&indices.length%3===0&&indices.length<=450000&&Array.from(indices).every(i=>Number.isInteger(i)&&i>=0&&i<positions.length/3),'Mesh index data invalid or over 150k triangles.');
}
function cross(p,a,b,c){
  const ux=p[3*b]-p[3*a],uy=p[3*b+1]-p[3*a+1],uz=p[3*b+2]-p[3*a+2];
  const vx=p[3*c]-p[3*a],vy=p[3*c+1]-p[3*a+1],vz=p[3*c+2]-p[3*a+2];
  return [uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx];
}
const magnitude=v=>Math.hypot(...v);
function threshold(p){
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<p.length;i++){const k=i%3;lo[k]=Math.min(lo[k],p[i]);hi[k]=Math.max(hi[k],p[i]);}
  const scale=p.length?Math.hypot(...hi.map((v,k)=>v-lo[k])):1;
  return Math.max(Number.MIN_VALUE,scale*scale*1e-12);
}
class DSU{
  constructor(n){this.p=Int32Array.from({length:n},(_,i)=>i);}
  find(i){let p=this.p;while(p[i]!==i){p[i]=p[p[i]];i=p[i];}return i;}
  join(a,b){a=this.find(a);b=this.find(b);if(a!==b)this.p[b]=a;}
}
const minus=(a,b)=>a.map((v,i)=>v-b[i]);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cp=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function intersectTriangles(a,b){
  const ae=a.map((p,i)=>minus(a[(i+1)%3],p)),be=b.map((p,i)=>minus(b[(i+1)%3],p));
  const an=cp(ae[0],ae[1]),bn=cp(be[0],be[1]);
  // Separating axes: each face normal, crossed edges and in-plane edge normals
  // (the latter handle coplanar triangles, including disjoint parallel edges).
  const axes=[an,bn,...ae.flatMap(e=>be.map(f=>cp(e,f))),...ae.map(e=>cp(an,e)),...be.map(e=>cp(bn,e))];
  const aa=a.map(p=>minus(p,a[0])),bb=b.map(p=>minus(p,a[0]));
  const scale=Math.max(...aa.map(magnitude),...bb.map(magnitude),1e-12),eps=scale*1e-9;
  for(const axis of axes){
    const len=magnitude(axis);if(!len)continue;
    const unit=axis.map(v=>v/len),ap=aa.map(p=>dot(p,unit)),bp=bb.map(p=>dot(p,unit));
    if(Math.max(...ap)<Math.min(...bp)-eps||Math.max(...bp)<Math.min(...ap)-eps)return false;
  }
  return true;
}
function intersections(p,ix,valid,total){
  // Report explicit uncertainty on larger meshes rather than silently count zero.
  if(total>2000)return {intersectionsChecked:false,intersectionPairs:null};
  const triangles=valid.map(f=>{
    const ids=Array.from(ix.slice(f*3,f*3+3)),points=ids.map(v=>Array.from(p.slice(v*3,v*3+3)));
    return {ids,points,min:[0,1,2].map(i=>Math.min(...points.map(v=>v[i]))),max:[0,1,2].map(i=>Math.max(...points.map(v=>v[i])))};
  }).sort((a,b)=>a.min[0]-b.min[0]);
  let count=0;
  for(let i=0;i<triangles.length;i++){
    const a=triangles[i];
    for(let j=i+1;j<triangles.length;j++){
      const b=triangles[j];if(b.min[0]>a.max[0])break;
      if([1,2].some(k=>a.max[k]<b.min[k]||b.max[k]<a.min[k])||a.ids.some(v=>b.ids.includes(v)))continue;
      if(intersectTriangles(a.points,b.points))count++;
    }
  }
  return {intersectionsChecked:true,intersectionPairs:count};
}
function topology(data){
  verify(data);
  const {positions:p,indices:ix}=data,n=p.length/3,faces=ix.length/3,eps=threshold(p);
  const edges=new Map(),seen=new Set(),valid=[],used=new Uint8Array(n),
    incident=Array.from({length:n},()=>[]),components=new DSU(faces),degenerate=new Set(),duplicate=new Set();
  for(let f=0;f<faces;f++){
    const a=ix[3*f],b=ix[3*f+1],c=ix[3*f+2],vs=[a,b,c];
    for(const v of vs)used[v]=1;
    const id=vs.slice().sort((a,b)=>a-b).join(',');
    if(seen.has(id))duplicate.add(f);seen.add(id);
    if(a===b||b===c||a===c||magnitude(cross(p,a,b,c))<=eps){degenerate.add(f);continue;}
    valid.push(f);
    for(const v of vs)incident[v].push(f);
    for(const [u,v] of [[a,b],[b,c],[c,a]]){
      const k=edgeKey(u,v);if(!edges.has(k))edges.set(k,[]);
      const list=edges.get(k);if(list.length)components.join(f,list[0].face);
      list.push({face:f,u,v});
    }
  }
  // Count pinched fans by joining incident faces across edges at the shared vertex.
  let fans=0;
  for(let v=0;v<n;v++){
    const pending=new Set(incident[v]);if(!pending.size)continue;
    const seed=pending.values().next().value,queue=[seed],visited=new Set();pending.delete(seed);
    for(let q=0;q<queue.length;q++){
      const f=queue[q];
      for(let k=0;k<3;k++){
        const neighbor=ix[f*3+k];if(v===neighbor)continue;
        const key=edgeKey(v,neighbor);if(visited.has(key))continue;visited.add(key);
        for(const other of edges.get(key)??[])if(pending.delete(other.face))queue.push(other.face);
      }
    }
    if(pending.size)fans++;
  }
  let boundaryEdges=0,nonManifoldEdges=0,windingEdges=0;
  for(const list of edges.values()){
    if(list.length===1)boundaryEdges++;
    else if(list.length>2)nonManifoldEdges++;
    else if(list[0].u===list[1].u)windingEdges++;
  }
  // Non-manifold count should also report degenerate faces sharing an otherwise valid edge
  // through the explicit degeneracy metric rather than overstating edge incidence.
  const m={vertices:n,triangles:faces,degenerateTriangles:degenerate.size,duplicateTriangles:duplicate.size,
    boundaryEdges,nonManifoldEdges,windingEdges,connectedComponents:new Set(valid.map(f=>components.find(f))).size,
    disconnectedVertexFans:fans,isolatedVertices:used.reduce((s,v)=>s+!v,0),...intersections(p,ix,valid,faces)};
  if(data.normals!==undefined){
    check(list(data.normals)&&data.normals.length===p.length,'Normal buffer length invalid.');
    let invalidNormals=0;
    for(let i=0;i<data.normals.length;i+=3){
      const l=Math.hypot(data.normals[i],data.normals[i+1],data.normals[i+2]);
      if(!Number.isFinite(l)||Math.abs(l-1)>.01)invalidNormals++;
    }
    m.invalidNormals=invalidNormals;
  }
  return {metrics:m,edges,degenerate,duplicate};
}
export function diagnoseMesh(data){return topology(data).metrics;}
export function repairMesh(data){
  const t=topology(data),{positions:p,indices:ix}=data;
  const attributes=['colors','uvs','normals'].filter(k=>data[k]!==undefined);
  for(const k of attributes){
    const width=k==='uvs'?2:3;
    check(list(data[k])&&data[k].length===p.length/3*width&&Array.from(data[k]).every(Number.isFinite),'Invalid '+k+' buffer.');
  }
  if(data.materialIndices!==undefined)check(list(data.materialIndices)&&data.materialIndices.length===ix.length/3,'Invalid face materials.');
  const faces=[];
  for(let f=0;f<ix.length/3;f++)if(!t.degenerate.has(f)&&!t.duplicate.has(f))faces.push(f);
  check(faces.length,'Repair would remove every triangle.');
  const used=new Set(faces.flatMap(f=>[ix[3*f],ix[3*f+1],ix[3*f+2]]));
  const map=new Map([...used].sort((a,b)=>a-b).map((v,i)=>[v,i]));
  const compact=(src,width)=>[...map.keys()].flatMap(v=>Array.from(src.slice(v*width,(v+1)*width)));
  const mesh={...data,positions:compact(p,3),indices:faces.flatMap(f=>[map.get(ix[3*f]),map.get(ix[3*f+1]),map.get(ix[3*f+2])])};
  for(const k of attributes)mesh[k]=compact(data[k],k==='uvs'?2:3);
  if(data.materialIndices!==undefined)mesh.materialIndices=faces.map(f=>data.materialIndices[f]);
  const after=diagnoseMesh(mesh);
  return {mesh,before:t.metrics,after,warnings:[
    'Removed degenerate/duplicate triangles and unreferenced vertices only. Material and supported vertex attributes preserved.',
    'No automatic welding, hole fill, intersection removal, or rig modification; inspect remaining issues manually.'
  ]};
}

// Convert one selected static mesh into diagnostic data. Repair copies a bounded
// untextured mesh only; richer editor objects stay on their original native tools.
export function selectedMeshData(mesh,{repair=false}={}){
  check(mesh?.isMesh&&mesh.geometry?.attributes?.position,'Select a mesh first.');
  const g=mesh.geometry,p=g.attributes.position;
  check(p.itemSize===3,'Position attribute must have XYZ coordinates.');
  if(repair){
    check(!mesh.isSkinnedMesh&&!mesh.isInstancedMesh&&!mesh.morphTargetInfluences?.length&&!Object.keys(g.morphAttributes??{}).length,'Rigged, instanced or morph geometry requires the native editor.');
    check(!Array.isArray(mesh.material)&&mesh.material?.color&&!Object.keys(mesh.material).some(k=>mesh.material[k]?.isTexture),'Textured or grouped material geometry requires the native editor.');
    check(Object.keys(g.attributes).every(k=>['position','normal','color','uv'].includes(k)),'Additional attributes require the native editor.');
    const unknown=Object.keys(mesh.userData??{}).filter(k=>!['scultaProvenance','name','scultaAnimationId'].includes(k));
    check(!unknown.length,'Mesh carries editor-specific data ('+unknown.join(', ')+'); repair through the native editor.');
  }
  const copy=(attr,n)=>{check(attr.itemSize===n,'Unexpected attribute dimensions.');const out=[];for(let i=0;i<attr.count;i++)for(let k=0;k<n;k++)out.push(attr.getComponent(i,k));return out;};
  const data={version:1,name:(String(mesh.name||'Mesh').slice(0,108)+' repaired'),positions:copy(p,3),
    indices:g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i)};
  for(const [k,width,name] of [['normal',3,'normals'],['color',3,'colors'],['uv',2,'uvs']]) if(g.attributes[k])data[name]=copy(g.attributes[k],width);
  const material=mesh.material;
  if(!Array.isArray(material)&&material?.color)data.materials=[{name:material.name||'Surface',color:material.color.toArray(),roughness:material.roughness??.8,metalness:material.metalness??0}];
  return data;
}

// Use the editor's well-tested native triangulation, with extra strict AI
// safety constraints. Never guess which of multiple boundaries is a hole.
export async function fillSingleHole(data){
  check(!data.uvs&&!data.skinIndices&&!data.skinWeights&&!data.morphAttributes&&!data.materialIndices,'UV, rig and special face attributes require the native manual repair workflow.');
  const t=topology(data),before=t.metrics;
  check(before.intersectionsChecked&&before.intersectionPairs===0&&before.triangles<=1936,'Hole copy requires a small intersection-checked mesh.');
  check(!before.degenerateTriangles&&!before.duplicateTriangles&&!before.nonManifoldEdges&&!before.windingEdges&&!before.disconnectedVertexFans&&!before.isolatedVertices&&before.connectedComponents===1,'Repair other topology errors first.');
  check(before.boundaryEdges>=3&&before.boundaryEdges<=64,'Select one small boundary loop (3–64 vertices).');
  const rim=[...t.edges.values()].filter(v=>v.length===1).map(v=>v[0]);
  const out=new Map(rim.map(({u,v})=>[u,v])),incoming=new Set(rim.map(({v})=>v));
  check(out.size===rim.length&&incoming.size===rim.length,'Ambiguous rim; select one boundary manually.');
  const ring=[],seen=new Set();let a=rim[0].u;
  while(!seen.has(a)&&out.has(a)){seen.add(a);ring.push(a);a=out.get(a);}
  check(a===ring[0]&&ring.length===rim.length,'Requires exactly one boundary loop.');
  const p=ring.map(i=>Array.from(data.positions.slice(i*3,i*3+3))),o=p[0];
  const offsets=p.map(v=>minus(v,o)),diameter=Math.max(...offsets.map(magnitude));
  const n=offsets.reduce((s,v,i)=>i===0?s:s.map((x,k)=>x+cp(offsets[i-1],v)[k]),[0,0,0]);
  const len=magnitude(n);
  check(diameter>0&&len>diameter*diameter*1e-10,'Rim is degenerate.');
  const normal=n.map(v=>v/len);
  check(offsets.every(v=>Math.abs(dot(v,normal))<=diameter*1e-4),'Hole rim is not planar enough for safe repair.');
  // Strict convex loops only: avoids guessing complex silhouettes or concavities.
  check(offsets.every((v,i)=>dot(cp(minus(offsets[(i+1)%p.length],v),minus(offsets[(i+2)%p.length],offsets[(i+1)%p.length])),normal)>diameter*diameter*1e-10),'Hole boundary must be a simple convex disk.');
  const [{editMesh},{buildMeshTopology}]=await Promise.all([import('./model-tools.mjs'),import('./mesh-edit-core.mjs')]);
  const positions=Float32Array.from(data.positions),indices=Uint32Array.from(data.indices);
  const native=buildMeshTopology(positions,indices);
  const edge=native.edges.findIndex(e=>edgeKey(e.a,e.b)===edgeKey(rim[0].u,rim[0].v));
  check(edge>=0,'Boundary edge is no longer valid.');
  const cap=editMesh({positions,indices},{operation:'fill',ids:[edge],mode:'edge'});
  check(cap.positions.length===positions.length&&cap.positions.every((v,i)=>v===positions[i]),'Native cap changed source points.');
  const mesh={...data,positions:Array.from(data.positions),indices:Array.from(cap.indices)};
  if(data.colors)mesh.colors=Array.from(data.colors);
  delete mesh.normals; // regenerate from repaired geometry at insertion
  const after=diagnoseMesh(mesh);
  check(after.boundaryEdges===0&&after.intersectionsChecked&&after.intersectionPairs===0&&!after.windingEdges&&!after.nonManifoldEdges&&!after.disconnectedVertexFans&&!after.degenerateTriangles&&!after.duplicateTriangles&&after.connectedComponents===1,'Cap would leave invalid topology or intersections.');
  return {mesh,before,after,addedTriangles:after.triangles-before.triangles,
    warnings:['Single explicitly requested convex planar rim capped. Original vertices and colors preserved; normals regenerated. Not suitable for intended open surfaces, UV seams or rigged data.']};
}

// Directional orthographic silhouettes sampled at 64x64 pixel centers. Reuse
// exact source bounds so any change in position or scale cannot be normalized away.
function silhouettes(p,ix,lo,hi){
 const size=64;
 return [[0,1],[0,2],[1,2]].map(([u,v])=>{
  const mask=new Uint8Array(size*size),scaleU=hi[u]-lo[u],scaleV=hi[v]-lo[v];
  if(scaleU<1e-12||scaleV<1e-12)return mask;
  for(let i=0;i<ix.length;i+=3){
   const q=[ix[i],ix[i+1],ix[i+2]].map(j=>[(p[3*j+u]-lo[u])/scaleU*size,(p[3*j+v]-lo[v])/scaleV*size]);
   const [a,b,c]=q,side=(x,y,z)=>(y[0]-x[0])*(z[1]-x[1])-(y[1]-x[1])*(z[0]-x[0]),area=side(a,b,c);
   if(Math.abs(area)<1e-9)continue;
   const x0=Math.max(0,Math.ceil(Math.min(...q.map(t=>t[0]))-.5)),x1=Math.min(size-1,Math.floor(Math.max(...q.map(t=>t[0]))-.5));
   const y0=Math.max(0,Math.ceil(Math.min(...q.map(t=>t[1]))-.5)),y1=Math.min(size-1,Math.floor(Math.max(...q.map(t=>t[1]))-.5));
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const k=y*size+x;if(mask[k])continue;const r=[x+.5,y+.5];
    if([side(a,b,r),side(b,c,r),side(c,a,r)].every(d=>d*Math.sign(area)>=-1e-7))mask[k]=1;
   }
  }
  return mask;
 });
}
export async function makeLodCopy(data,{ratio=.5,maxError=.01}={}){
 check(!data.skinIndices&&!data.skinWeights&&!data.morphAttributes&&!data.materialIndices,'Rigged or grouped LODs require an authored workflow.');
 check(Number.isFinite(ratio)&&ratio>=.2&&ratio<=.9&&Number.isFinite(maxError)&&maxError>0&&maxError<=.1,'LOD ratio or tolerance outside supported limits.');
 verify(data);
 check(data.indices.length/3<=10000,'LOD verification is limited to 10,000 triangles.');
 const before=diagnoseMesh(data);
 check(!before.degenerateTriangles&&!before.duplicateTriangles&&!before.nonManifoldEdges&&!before.windingEdges&&!before.disconnectedVertexFans&&!before.isolatedVertices,'Fix source topology before simplifying.');
 const p=Array.from(data.positions),ix=Array.from(data.indices),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<p.length;i++){const k=i%3;lo[k]=Math.min(lo[k],p[i]);hi[k]=Math.max(hi[k],p[i]);}
 const {simplifyPreview}=await import('./gap18-lod.mjs');
 const {indices,error}=await simplifyPreview({positions:Float32Array.from(p),indices:Uint32Array.from(ix),uv:data.uvs?Float32Array.from(data.uvs):undefined,ratio,maxError});
 check(indices.length<ix.length,'No safe LOD reduction at this tolerance.');
 const used=new Map(),remapped=Array.from(indices,i=>{if(!used.has(i))used.set(i,used.size);return used.get(i);});
 const compact=(src,width)=>[...used.keys()].flatMap(v=>Array.from(src.slice(v*width,(v+1)*width)));
 const mesh={...data,positions:compact(p,3),indices:remapped};
 for(const [name,width] of [['uvs',2],['colors',3],['normals',3]])if(data[name]){
  check(list(data[name])&&data[name].length===p.length/3*width&&Array.from(data[name]).every(Number.isFinite),'Invalid LOD '+name);
  mesh[name]=compact(data[name],width);
 }
 const after=diagnoseMesh(mesh);
 check(!after.degenerateTriangles&&!after.duplicateTriangles&&!after.nonManifoldEdges&&!after.windingEdges&&!after.disconnectedVertexFans&&after.connectedComponents===before.connectedComponents&&
  (before.boundaryEdges!==0||after.boundaryEdges===0)&&(!before.intersectionsChecked||!after.intersectionsChecked||after.intersectionPairs<=before.intersectionPairs),'LOD regressed topology; lower the reduction.');
 const start=silhouettes(p,ix,lo,hi),end=silhouettes(mesh.positions,mesh.indices,lo,hi);
 const silhouetteIoU=start.map((mask,k)=>{let shared=0,union=0;for(let i=0;i<mask.length;i++){shared+=mask[i]&end[k][i];union+=mask[i]|end[k][i];}return union?shared/union:1;});
 check(Math.min(...silhouetteIoU)>=.98,'LOD changed projected silhouettes beyond 2%.');
 let uvOverlapPairs=null;
 if(mesh.uvs){
  const {overlaps}=await import('./uv.mjs'),corners=d=>Float32Array.from(d.indices.flatMap(i=>d.uvs.slice(i*2,i*2+2)));
  const sourceOverlap=overlaps(corners(data));uvOverlapPairs=overlaps(corners(mesh));
  check(uvOverlapPairs<=sourceOverlap,'LOD introduced UV overlap.');
 }
 return {mesh,before,after,error,silhouetteIoU,uvOverlapPairs,actualRatio:after.triangles/before.triangles,
 warnings:['Native meshoptimizer uses retained source vertices. UV and color attribute values copied exactly; shading interpolation between retained vertices can differ. Three axis silhouettes sampled at 64², not arbitrary view or deformation validation.']};
}
