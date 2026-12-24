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

// Solve the orientation parity constraints across each shared edge. Choose the
// sign that changes the fewest faces per connected component; do not infer
// outward winding from a component whose inside/outside is unknown.
export function repairWinding(data){
  const t=topology(data),before=t.metrics;
  check(before.triangles>0&&!before.nonManifoldEdges&&!before.disconnectedVertexFans&&!before.degenerateTriangles&&!before.duplicateTriangles,'Repair duplicate, degenerate or nonmanifold topology first.');
  check(!data.skinIndices&&!data.skinWeights&&!data.morphAttributes,'Rig or morph geometry requires native tools.');
  const adjacent=Array.from({length:before.triangles},()=>[]);
  for(const edge of t.edges.values())if(edge.length===2){
    const [a,b]=edge,parity=Number(a.u===b.u);
    adjacent[a.face].push([b.face,parity]);adjacent[b.face].push([a.face,parity]);
  }
  const flip=new Int8Array(before.triangles).fill(-1);
  for(let seed=0;seed<flip.length;seed++){
    if(flip[seed]!==-1)continue;
    flip[seed]=0;
    const component=[seed];let sum=0;
    for(let i=0;i<component.length;i++){
      const f=component[i];sum+=flip[f];
      for(const [g,parity] of adjacent[f]){
        const value=flip[f]^parity;
        if(flip[g]===-1){flip[g]=value;component.push(g);}
        else check(flip[g]===value,'Contradictory orientation constraints; nonorientable topology.');
      }
    }
    if(sum>component.length/2)for(const f of component)flip[f]^=1;
  }
  const mesh={...data,positions:Array.from(data.positions),indices:Array.from(data.indices)};
  for(const key of ['colors','uvs','materialIndices','normals'])if(data[key]!==undefined)mesh[key]=Array.from(data[key]);
  let flippedFaces=0;
  for(let f=0;f<flip.length;f++)if(flip[f]){const i=f*3+1;[mesh.indices[i],mesh.indices[i+1]]=[mesh.indices[i+1],mesh.indices[i]];flippedFaces++;}
  if(flippedFaces)delete mesh.normals;
  const after=diagnoseMesh(mesh);
  check(after.windingEdges===0&&after.triangles===before.triangles&&after.boundaryEdges===before.boundaryEdges,'Orientation repair failed verification.');
  return {mesh,before,after,flippedFaces,warnings:['Consistent winding, not guaranteed outward orientation. Original positions and indexed vertex/face data retained; normals regenerated if faces flipped. No repair of crossings or topology beyond winding.']};
}

// Explicit component IDs follow first face order. Never infer which shell
// is unwanted, and never delete an unconfirmed overlapping component.
function closedIntersectingParts(data){
  const t=topology(data),before=t.metrics;
  check(before.intersectionsChecked&&before.triangles<=2000,'Component cleanup requires a bounded intersection scan.');
  check(!before.boundaryEdges&&!before.nonManifoldEdges&&!before.windingEdges&&!before.disconnectedVertexFans&&!before.isolatedVertices&&!before.degenerateTriangles&&!before.duplicateTriangles,'Requires closed manifold components.');
  const parents=new DSU(before.triangles);
  for(const edge of t.edges.values())parents.join(edge[0].face,edge[1].face);
  const parts=new Map();
  for(let f=0;f<before.triangles;f++){const k=parents.find(f);if(!parts.has(k))parts.set(k,[]);parts.get(k).push(f);}
  const groups=[...parts.values()];
  return {before,groups};
}
function subsetMesh(data,faces){
  const {positions,indices}=data,ids=new Set();
  for(const f of faces)for(let k=0;k<3;k++)ids.add(indices[3*f+k]);
  const used=new Map([...ids].sort((a,b)=>a-b).map((id,i)=>[id,i]));
  const next=faces.flatMap(f=>[0,1,2].map(k=>used.get(indices[3*f+k])));
  const compact=(src,width)=>[...used.keys()].flatMap(v=>Array.from(src.slice(v*width,(v+1)*width)));
  const result={...data,positions:compact(positions,3),indices:next};
  for(const [name,width] of [['colors',3],['uvs',2],['normals',3]])if(data[name]){
    check(data[name].length===positions.length/3*width,'Invalid component attribute buffer.');
    result[name]=compact(data[name],width);
  }
  if(data.materialIndices)result.materialIndices=faces.map(f=>data.materialIndices[f]);
  return result;
}
export function intersectingComponents(data){
  const {before,groups}=closedIntersectingParts(data);
  const components=groups.map((faces,id)=>{
    const mesh=subsetMesh(data,faces),metrics=diagnoseMesh(mesh),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<mesh.positions.length;i++){const k=i%3;lo[k]=Math.min(lo[k],mesh.positions[i]);hi[k]=Math.max(hi[k],mesh.positions[i]);}
    return {id,faces:faces.length,bounds:{min:lo,max:hi},internalIntersections:metrics.intersectionPairs};
  });
  return {components,intersectionPairs:before.intersectionPairs};
}
export function removeIntersectingComponent(data,{component}={}){
  check(!data.skinIndices&&!data.skinWeights&&!data.morphAttributes&&!data.materialIndices,'Rigged or material-indexed meshes require native tools.');
  const {before,groups}=closedIntersectingParts(data);
  check(groups.length>1&&Number.isInteger(component)&&component>=0&&component<groups.length,'Select an explicit component ID on a multi-shell mesh.');
  check(before.intersectionPairs>0,'No detected component intersections.');
  // Removing a chosen component is accepted only if all remaining geometry
  // was already clean and all detected intersection pairs are eliminated.
  const removed=diagnoseMesh(subsetMesh(data,groups[component]));
  check(removed.intersectionPairs===0,'Selected component contains internal intersections.');
  const mesh=subsetMesh(data,groups.flatMap((faces,id)=>id===component?[]:faces));
  const after=diagnoseMesh(mesh);
  check(after.intersectionPairs===0&&after.intersectionsChecked&&!after.boundaryEdges&&!after.nonManifoldEdges&&!after.windingEdges&&!after.disconnectedVertexFans&&!after.degenerateTriangles&&!after.duplicateTriangles&&after.connectedComponents===before.connectedComponents-1,'Removing this component does not fully resolve detected intersections.');
  return {mesh,before,after,removedComponent:component,removedTriangles:groups[component].length,warnings:['Only the explicitly chosen closed shell was removed. No inferred Boolean union or connected-surface repair.']};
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
// safety constraints. Caller must explicitly select single or all unintended rims.
export async function fillSingleHole(data){return fillPlanarHoles(data,{maxLoops:1});}

export async function fillPlanarHoles(data,{maxLoops=4,allowMildWarp=false}={}){
  check(Number.isInteger(maxLoops)&&maxLoops>=1&&maxLoops<=4,'1–4 loops supported.');
  check(!data.uvs&&!data.skinIndices&&!data.skinWeights&&!data.morphAttributes&&!data.materialIndices,'UV, rig and special face attributes require the native manual repair workflow.');
  const t=topology(data),before=t.metrics;
  check(before.intersectionsChecked&&before.intersectionPairs===0&&before.triangles<=2000,'Hole copy requires a small intersection-checked mesh.');
  check(!before.degenerateTriangles&&!before.duplicateTriangles&&!before.nonManifoldEdges&&!before.windingEdges&&!before.disconnectedVertexFans&&!before.isolatedVertices&&before.connectedComponents===1,'Repair other topology errors first.');
  check(before.boundaryEdges>=3&&before.boundaryEdges<=64*maxLoops,'Select small boundary loops (3–64 vertices each).');
  const rim=[...t.edges.values()].filter(v=>v.length===1).map(v=>v[0]);
  const out=new Map(rim.map(({u,v})=>[u,v])),incoming=new Set(rim.map(({v})=>v));
  check(out.size===rim.length&&incoming.size===rim.length,'Ambiguous rim; select one boundary manually.');
  const remaining=new Set(out.keys()),rings=[];
  while(remaining.size){
    const start=remaining.values().next().value,ring=[];let a=start;
    while(remaining.delete(a)){ring.push(a);a=out.get(a);}
    check(a===start&&ring.length>=3&&ring.length<=64,'Invalid boundary loop (3–64 vertices).');
    rings.push(ring);
  }
  check(rings.length<=maxLoops,maxLoops===1?'Requires exactly one boundary loop.':'Too many boundary loops.');
  const added=rings.reduce((sum,r)=>sum+r.length-2,0);
  check(before.triangles+added<=2000,'Capped mesh exceeds intersection verification limit.');
  const planes=[];
  for(const ring of rings){
    const p=ring.map(i=>Array.from(data.positions.slice(i*3,i*3+3))),o=p[0];
    const offsets=p.map(v=>minus(v,o)),diameter=Math.max(...offsets.map(magnitude));
    const n=offsets.reduce((s,v,i)=>i===0?s:s.map((x,k)=>x+cp(offsets[i-1],v)[k]),[0,0,0]);
    const len=magnitude(n),epsilon=diameter*diameter*1e-10;
    check(diameter>0&&len>epsilon,'Rim is degenerate.');
    const normal=n.map(v=>v/len);
    const warp=Math.max(...offsets.map(v=>Math.abs(dot(v,normal))))/diameter;
    check(warp<=(allowMildWarp===true?.03:1e-4),'Hole rim is not planar enough for safe repair; exceeds permitted warp.');
    planes.push({normal,warp});
    // Project onto a stable orthonormal basis. Reject crossing/touching
    // nonadjacent edges and zero-length edges, but allow simple concavity.
    const first=offsets[1],firstLen=magnitude(first);
    check(firstLen>diameter*1e-10,'Rim has a coincident edge.');
    const planarFirst=first.map((x,k)=>x-dot(first,normal)*normal[k]),u=planarFirst.map(x=>x/magnitude(planarFirst)),v=cp(normal,u),polygon=offsets.map(x=>[dot(x,u),dot(x,v)]);
    const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    const tol=diameter*1e-10;
    const contains=(a,b,c)=>Math.abs(orient(a,b,c))<=epsilon&&[0,1].every(k=>c[k]>=Math.min(a[k],b[k])-tol&&c[k]<=Math.max(a[k],b[k])+tol);
    for(let i=0;i<polygon.length;i++){
      const a=polygon[i],b=polygon[(i+1)%polygon.length];
      check(Math.hypot(b[0]-a[0],b[1]-a[1])>tol,'Rim has a coincident edge.');
      for(let j=i+2;j<polygon.length;j++){
        if(i===0&&j===polygon.length-1)continue;
        const c=polygon[j],d=polygon[(j+1)%polygon.length];
        const ac=orient(a,b,c),ad=orient(a,b,d),ca=orient(c,d,a),cb=orient(c,d,b);
        const crosses=ac*ad<0&&ca*cb<0;
        check(!crosses&&!contains(a,b,c)&&!contains(a,b,d)&&!contains(c,d,a)&&!contains(c,d,b),'Hole boundary must be a simple planar disk.');
      }
    }
  }
  const [{editMesh},{buildMeshTopology}]=await Promise.all([import('./model-tools.mjs'),import('./mesh-edit-core.mjs')]);
  const positions=Float32Array.from(data.positions);
  let indices=Uint32Array.from(data.indices);
  for(const [r,ring] of rings.entries()){
    const native=buildMeshTopology(positions,indices);
    const edge=native.edges.findIndex(e=>edgeKey(e.a,e.b)===edgeKey(ring[0],ring[1]));
    check(edge>=0,'Boundary edge is no longer valid.');
    const cap=editMesh({positions,indices},{operation:'fill',ids:[edge],mode:'edge'});
    check(cap.positions.length===positions.length&&cap.positions.every((v,i)=>v===positions[i]),'Native cap changed source points.');
    if(allowMildWarp===true){
      const {normal}=planes[r];
      // Native cap must remain a consistently oriented height-field patch:
      // reject grazing triangles and folds out of the projected rim plane.
      for(let j=indices.length;j<cap.indices.length;j+=3){
        const n=cross(positions,cap.indices[j],cap.indices[j+1],cap.indices[j+2]),len=magnitude(n);
        check(len>0&&dot(n,normal)/len<-.8,'Warped cap triangle folds or is too steep.');
      }
    }
    indices=cap.indices;
  }
  const mesh={...data,positions:Array.from(data.positions),indices:Array.from(indices)};
  if(data.colors)mesh.colors=Array.from(data.colors);
  delete mesh.normals; // regenerate from repaired geometry at insertion
  const after=diagnoseMesh(mesh);
  check(after.boundaryEdges===0&&after.intersectionsChecked&&after.intersectionPairs===0&&!after.windingEdges&&!after.nonManifoldEdges&&!after.disconnectedVertexFans&&!after.degenerateTriangles&&!after.duplicateTriangles&&after.connectedComponents===1,'Cap would leave invalid topology or intersections.');
  return {mesh,before,after,closedLoops:rings.length,addedTriangles:after.triangles-before.triangles,
    maxRelativeWarp:Math.max(...planes.map(p=>p.warp)),warnings:['Explicitly requested simple planar or bounded mildly warped rims capped. Original vertices and colors preserved; normals regenerated. Not suitable for intended open surfaces, UV seams or rigged data.']};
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
 return {mesh,before,after,error,silhouetteIoU,uvOverlapPairs,actualRatio:after.triangles/before.triangles,retainedVertices:[...used.keys()],
 warnings:['Native meshoptimizer uses retained source vertices. UV and color attribute values copied exactly; shading interpolation between retained vertices can differ. Three axis silhouettes sampled at 64², not arbitrary view or deformation validation.']};
}

// Inspect the actual selected skin and the current pose using the existing
// Three-compatible deformation kernel. No pose changes or remeshing.
export async function diagnoseRigPose(mesh){
 const {inspectSkinnedPose}=await import('./skinned-pose-diagnostic.mjs');
 check(mesh?.isSkinnedMesh&&mesh.skeleton,'Select a rigged mesh.');
 const g=mesh.geometry,{position:p,skinIndex:si,skinWeight:sw}=g.attributes;
 check(p?.itemSize===3&&p.count>0&&p.count<=10000&&(g.index?.count??p.count)<=30000,'Rig diagnostics support up to 10,000 vertices and triangles.');
 check(si?.itemSize===4&&sw?.itemSize===4&&si.count===p.count&&sw.count===p.count,'Expected four skin influences per vertex.');
 const boneCount=mesh.skeleton.bones.length;
 check(boneCount>0&&mesh.skeleton.boneInverses.length===boneCount,'Missing skeleton bind matrices.');
 let invalidWeightVertices=0,invalidBoneReferences=0;
 for(let i=0;i<p.count;i++){
   const weights=Array.from({length:4},(_,k)=>sw.getComponent(i,k)),ids=Array.from({length:4},(_,k)=>si.getComponent(i,k));
   if(!weights.every(w=>Number.isFinite(w)&&w>=0&&w<=1)||Math.abs(weights.reduce((s,w)=>s+w,0)-1)>.005)invalidWeightVertices++;
   if(!ids.every(id=>Number.isInteger(id)&&id>=0&&id<boneCount))invalidBoneReferences++;
 }
 const morphs=g.morphAttributes.position??[],influences=mesh.morphTargetInfluences??[];
 check(morphs.length<=64&&influences.length===morphs.length,'Unsupported morph target configuration.');
 let invalidMorphTargets=0;
 for(let i=0;i<morphs.length;i++)if(!Number.isFinite(influences[i])||morphs[i].itemSize!==3||morphs[i].count!==p.count||
   !Array.from({length:p.count},(_,v)=>[0,1,2].every(k=>Number.isFinite(morphs[i].getComponent(v,k)))).every(Boolean))invalidMorphTargets++;
 const base=selectedMeshData(mesh),rest=diagnoseMesh(base);
 let pose=null,posedTopology=null;
 if(!invalidWeightVertices&&!invalidBoneReferences&&!invalidMorphTargets){
   const {positions,riskVertices,...metrics}=inspectSkinnedPose(mesh);
   pose={...metrics,riskVertexCount:riskVertices.length};
   posedTopology=diagnoseMesh({positions,indices:base.indices});
 }
 return {boneCount,invalidWeightVertices,invalidBoneReferences,morphTargets:morphs.length,invalidMorphTargets,rest,pose,posedTopology,
  limitations:'Current pose only; rest and pose intersection scans exclude shared-vertex faces and larger meshes. No rig mutations or LOD creation.'};
}

// Read-only LOD candidate assessment in detached geometry. A clone preserves
// original skeleton matrices and remaps every retained source attribute;
// neither candidate nor clone registers in live editor history.
export async function auditRigLodCandidate(mesh,options={}, {forCopy=false,clips=[]}={}){
 const [{inspectSkinnedPose,poseSnapshot},T,{measurePoseGeometry}]=await Promise.all([
   import('./skinned-pose-diagnostic.mjs'),import('../vendor/three/build/three.module.js'),import('./character.mjs')]);
 const diagnosis=await diagnoseRigPose(mesh);
 check(!diagnosis.invalidWeightVertices&&!diagnosis.invalidBoneReferences&&!diagnosis.invalidMorphTargets,'Repair invalid skin or morph data first.');
 const source=selectedMeshData(mesh),g=mesh.geometry;
 check(!Array.isArray(mesh.material)&&!g.groups.length&&!mesh.isInstancedMesh,'Grouped or instanced rigs require authored LOD design.');
 check(Object.keys(g.attributes).every(k=>['position','normal','uv','color','skinIndex','skinWeight'].includes(k))&&Object.keys(g.morphAttributes).every(k=>['position','normal'].includes(k)),'Unsupported rig vertex attributes.');
 const originalSkeleton=mesh.skeleton,sameSource=poseSnapshot(mesh,{world:true});
 const lod=await makeLodCopy(source,options),ids=lod.retainedVertices;
 check(sameSource(),'Rig or pose changed during LOD calculation.');
 // Restrict to bones contained in the selected object's hierarchy.
 const originalNodes=[];mesh.traverse(n=>originalNodes.push(n));
 check(originalSkeleton.bones.every(b=>originalNodes.includes(b)),'External skeleton requires the native rig workflow.');
 const clone=mesh.clone(true),cloneNodes=[];clone.traverse(n=>cloneNodes.push(n));
 clone.geometry=g.clone();
 const candidateGeometry=new T.BufferGeometry();
 let retain=false;
 try{
 const bones=originalSkeleton.bones.map(b=>cloneNodes[originalNodes.indexOf(b)]);
 clone.skeleton=new T.Skeleton(bones,originalSkeleton.boneInverses.map(m=>m.clone()));
 mesh.updateWorldMatrix(true,true);mesh.matrixWorld.decompose(clone.position,clone.quaternion,clone.scale);
 clone.updateMatrixWorld(true);
 const compact=attr=>{
   const buffer=new Float32Array(ids.length*attr.itemSize);
   for(let i=0;i<ids.length;i++)for(let k=0;k<attr.itemSize;k++)buffer[i*attr.itemSize+k]=attr.getComponent(ids[i],k);
   return new T.BufferAttribute(buffer,attr.itemSize);
 };
 for(const [name,attr] of Object.entries(g.attributes))candidateGeometry.setAttribute(name,compact(attr));
 for(const [name,attrs] of Object.entries(g.morphAttributes))candidateGeometry.morphAttributes[name]=attrs.map(compact);
 candidateGeometry.morphTargetsRelative=g.morphTargetsRelative;candidateGeometry.setIndex(lod.mesh.indices);
 const candidate=new T.SkinnedMesh(candidateGeometry,mesh.material);
 candidate.skeleton=clone.skeleton;candidate.bindMode=clone.bindMode;candidate.bindMatrix.copy(clone.bindMatrix);candidate.bindMatrixInverse.copy(clone.bindMatrixInverse);
 candidate.morphTargetInfluences=clone.morphTargetInfluences?.slice();
 const current=inspectSkinnedPose(clone),expected=inspectSkinnedPose(mesh);
 check(current.positions.every((p,i)=>Math.abs(p-expected.positions[i])<=1e-6),'Detached rig differs from source pose.');
 const poses=[],authoredClips=[],joint=bones.find(b=>b.parent?.isBone)??bones[0],original=joint.quaternion.clone();
  const baseline=bones.map(b=>({position:b.position.clone(),quaternion:b.quaternion.clone(),scale:b.scale.clone()}));
  const reset=()=>bones.forEach((bone,i)=>{bone.position.copy(baseline[i].position);bone.quaternion.copy(baseline[i].quaternion);bone.scale.copy(baseline[i].scale);});
  function capture(name){
   clone.updateMatrixWorld(true);candidate.bindMatrixInverse.copy(clone.bindMatrixInverse);
   const {positions:posed,...base}=inspectSkinnedPose(clone);
   const reduced=new Float64Array(ids.length*3),v=new T.Vector3();
   for(let i=0;i<ids.length;i++)candidate.getVertexPosition(i,v).toArray(reduced,i*3);
   let maxRetainedPositionError=0;for(let i=0;i<ids.length;i++)for(let k=0;k<3;k++)maxRetainedPositionError=Math.max(maxRetainedPositionError,Math.abs(reduced[i*3+k]-posed[ids[i]*3+k]));
   const candidateMetrics=measurePoseGeometry(Float64Array.from(lod.mesh.positions),reduced,lod.mesh.indices);
   const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
   for(let i=0;i<posed.length;i++){let k=i%3;lo[k]=Math.min(lo[k],posed[i]);hi[k]=Math.max(hi[k],posed[i]);}
   const a=silhouettes(posed,source.indices,lo,hi),b=silhouettes(reduced,lod.mesh.indices,lo,hi);
   const silhouetteIoU=a.map((mask,k)=>{let shared=0,union=0;for(let i=0;i<mask.length;i++){shared+=mask[i]&b[k][i];union+=mask[i]|b[k][i];}return union?shared/union:1;});
   const {riskVertices,...metrics}=candidateMetrics;
   poses.push({name,maxRetainedPositionError,silhouetteIoU,candidate:metrics,source:{collapsedFaces:base.collapsedFaces,stretchedEdges:base.stretchedEdges,compressedEdges:base.compressedEdges}});
  }
  for(const [name,angle] of [['current',0],['joint +30°',Math.PI/6],['joint -30°',-Math.PI/6]]){
   reset();joint.quaternion.copy(original).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),angle));capture(name);
  }
  check(Array.isArray(clips)&&clips.length<=16,'Rig LOD supports at most 16 authored clips.');
  let keys=0;
  for(const clip of clips){
   const supported=[];
   for(const track of clip.tracks??[]){
    const dot=track.name.lastIndexOf('.'),sourceId=track.name.slice(0,dot),property=track.name.slice(dot+1);
    const id=originalSkeleton.bones.findIndex(b=>sourceId===b.uuid||sourceId===b.name);
    if(id<0)continue;
    check(['position','quaternion','scale'].includes(property),'Unsupported authored rig LOD channel.');
    check(track.times.length>0&&(keys+=track.times.length)<=4096&&Array.from(track.times).every(Number.isFinite)&&Array.from(track.values).every(Number.isFinite),'Invalid or oversized authored rig LOD track.');
    const copy=track.clone();copy.name=bones[id].uuid+'.'+property;supported.push(copy);
   }
   if(!supported.length)continue;
   check(Number.isFinite(clip.duration)&&clip.duration>0&&clip.duration<=120,'Invalid authored rig LOD clip duration.');
   reset();const mixer=new T.AnimationMixer(clone),action=mixer.clipAction(new T.AnimationClip(clip.name,clip.duration,supported)).setLoop(T.LoopOnce,1);action.clampWhenFinished=true;
   try{
    for(let sample=0;sample<5;sample++){const time=clip.duration*sample/4;action.reset().play();mixer.setTime(time);capture(clip.name+' @ '+time.toFixed(3)+'s');}
    authoredClips.push({name:clip.name,samples:5,channels:supported.length});
   }finally{mixer.stopAllAction();mixer.uncacheRoot(clone);}
  }
  const acceptable=poses.every(p=>p.maxRetainedPositionError<=1e-6&&Math.min(...p.silhouetteIoU)>=.98&&p.candidate.collapsedFaces<=p.source.collapsedFaces&&p.candidate.stretchedEdges<=p.source.stretchedEdges&&p.candidate.compressedEdges<=p.source.compressedEdges);
  retain=forCopy&&acceptable;
  return {before:lod.before,after:lod.after,actualRatio:lod.actualRatio,poses,authoredClips,acceptable,...(retain?{candidateGeometry,retainedVertices:ids}:{}),limitations:'Three isolated sampled joint poses, not full animation validation.'};
 }finally{clone.geometry.dispose();if(!retain)candidateGeometry.dispose();}
}

// Reuse the native closed-surface voxel quad generator rather than pairing
// existing triangles. Reject output that changes sampled silhouette or fails
// manifold checks; the caller may then choose another density.
export async function makeVerifiedQuadCage(geometry,{cells=16,maxFaces=2500,minSilhouette=.90}={}){
 check(Number.isFinite(minSilhouette)&&minSilhouette>=.9&&minSilhouette<=1,'Choose silhouette acceptance between 90% and 100%.');
 const position=geometry?.attributes?.position,n=position?.count;
 check(position?.itemSize===3&&n>=3&&n<=30000,'Use a source mesh with up to 30,000 render vertices.');
 const count=geometry.index?.count??n;check(count%3===0&&count<=30000,'Use up to 10,000 source triangles.');
 const positions=Array.from({length:n*3},(_,i)=>position.getComponent(Math.floor(i/3),i%3));
 const indices=Array.from({length:count},(_,i)=>geometry.index?.getX(i)??i);
 verify({positions,indices});
 const [{voxelQuadCage},{quadPanels,inspect},T]=await Promise.all([import('./voxel-quad-cage.mjs'),import('./retopo.mjs'),import('../vendor/three/build/three.module.js')]);
 const detached=new T.BufferGeometry();
 detached.setAttribute('position',new T.Float32BufferAttribute(positions,3));detached.setIndex(indices);
 let cage;
 try{cage=voxelQuadCage(detached,{cells,maxFaces,surfaceFit:true});}finally{detached.dispose();}
 const ix=quadPanels(cage),p=cage.points.flat();
 const m=inspect(cage),after=diagnoseMesh({positions:p,indices:ix});
 check(m.quads===cage.faces.length&&!after.boundaryEdges&&!after.nonManifoldEdges&&!after.windingEdges&&!after.disconnectedVertexFans&&!after.degenerateTriangles&&!after.duplicateTriangles&&after.connectedComponents===1,'Quad cage failed topology verification.');
 check(!after.intersectionsChecked||after.intersectionPairs===0,'Quad cage has detectable intersections.');
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const coords of [positions,p])for(let i=0;i<coords.length;i++){const k=i%3;lo[k]=Math.min(lo[k],coords[i]);hi[k]=Math.max(hi[k],coords[i]);}
 const before=silhouettes(positions,indices,lo,hi),next=silhouettes(p,ix,lo,hi);
 const silhouetteIoU=before.map((a,k)=>{let both=0,either=0;for(let i=0;i<a.length;i++){both+=a[i]&next[k][i];either+=a[i]|next[k][i];}return either?both/either:1;});
 check(Math.min(...silhouetteIoU)>=minSilhouette,'Quad remesh changed sampled silhouette; choose a higher density.');
 const projectedAreaRatio=before.map((mask,k)=>{const a=mask.reduce((sum,v)=>sum+v,0),b=next[k].reduce((sum,v)=>sum+v,0);return a?b/a:b?null:1;});
 return {cage,positions:p,indices:ix,quads:m.quads,after,silhouetteIoU,projectedAreaRatio,sourceTriangles:count/3,limitations:'Closed static surface only, three axis silhouettes at 64². No authored UV or rig transfer.'};
}
