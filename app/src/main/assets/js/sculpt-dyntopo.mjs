import { adaptiveMirrorAxes, buildAdaptiveMirror, checkCommutingMirrorMaps, matchValidatedMirrorFaces } from './sculpt-mirror.mjs';
import { buildSculptConnectivity } from './sculpt-connectivity.mjs';

// Transactional reference implementation; only positions, indices and mask are supported.
function validateMesh(mesh) {
  if (!mesh || Object.keys(mesh).some(k=>!['positions','indices','mask'].includes(k))) throw new TypeError('Unsupported topology attributes.');
  const {positions,indices,mask}=mesh;
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array)) throw new TypeError('Expected Float32 positions and Uint32 indices.');
  if(mask!=null && (!(mask instanceof Float32Array)||mask.length!==positions.length/3||!mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1))) throw new TypeError('Invalid mask.');
  return buildSculptConnectivity(positions,indices);
}
// Keep legacy reference operations strict; only stable adaptive edits carry attributes.
function validateAdaptiveMesh(mesh){
 if(!mesh||(!Object.hasOwn(mesh,'colors')&&!Object.hasOwn(mesh,'uv')&&!Object.hasOwn(mesh,'uv1')&&!Object.hasOwn(mesh,'uv2')&&!Object.hasOwn(mesh,'uv3')&&!Object.hasOwn(mesh,'faceIds')&&!Object.hasOwn(mesh,'materialIds')))return validateMesh(mesh);
 const {colors,uv,uv1,uv2,uv3,faceIds,materialIds,...base}=mesh;
 if(Object.hasOwn(mesh,'faceIds')&&(!(faceIds instanceof Uint8Array)||faceIds.length!==base.indices?.length/3))
  throw new TypeError('Invalid face sets for adaptive topology.');
 if(Object.hasOwn(mesh,'materialIds')&&(!(materialIds instanceof Uint8Array)||materialIds.length!==base.indices?.length/3||materialIds.some(id=>id>7)))
  throw new TypeError('Invalid material groups for adaptive topology.');
 const colorWidth=colors?.length/(base.positions?.length/3);
 if(Object.hasOwn(mesh,'colors')&&(!(colors instanceof Float32Array)||![3,4].includes(colorWidth)||
   !colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw new TypeError('Invalid normalized RGB colors or RGBA colors.');
 if(Object.hasOwn(mesh,'uv1')&&!Object.hasOwn(mesh,'uv'))throw new TypeError('UV set 1 requires UV set 0.');
 if(Object.hasOwn(mesh,'uv2')&&!Object.hasOwn(mesh,'uv1'))throw new TypeError('UV set 2 requires UV set 1.');
 if(Object.hasOwn(mesh,'uv3')&&!Object.hasOwn(mesh,'uv2'))throw new TypeError('UV set 3 requires UV set 2.');
 for(const key of ['uv','uv1','uv2','uv3'])if(Object.hasOwn(mesh,key)){
  const values=mesh[key];
  if(!(values instanceof Float32Array)||values.length!==base.positions?.length/3*2||
    !values.every(Number.isFinite))throw new TypeError('Invalid UV coordinates.');
 }
 return validateMesh(base);
}
export function splitSculptEdge(mesh,a,b) { return splitValidated(mesh,a,b,validateMesh(mesh),validateMesh); }
function splitValidated(mesh,a,b,validated,check) {
  const topology=validated, {positions,indices,mask}=mesh;
  if(!Number.isInteger(a)||!Number.isInteger(b)||a===b||!topology.edges.some(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a))) throw new RangeError('Edge does not exist.');
  const m=positions.length/3, nextPositions=new Float32Array(positions.length+3);
  nextPositions.set(positions);
  for(let k=0;k<3;k++) nextPositions[3*m+k]=(positions[3*a+k]+positions[3*b+k])/2;
  const faces=[];
  for(let i=0;i<indices.length;i+=3) {
    const face=Array.from(indices.subarray(i,i+3));
    const k=face.findIndex((x,j)=>(x===a&&face[(j+1)%3]===b)||(x===b&&face[(j+1)%3]===a));
    if(k<0) faces.push(...face);
    else {const x=face[k],y=face[(k+1)%3],z=face[(k+2)%3]; faces.push(x,m,z,m,y,z);}
  }
  const result={positions:nextPositions,indices:Uint32Array.from(faces)};
  if(mask) {result.mask=new Float32Array(m+1);result.mask.set(mask);result.mask[m]=(mask[a]+mask[b])/2;}
  check(result); return result;
}

function faceNormal(p,a,b,c) {
 const u=[0,1,2].map(k=>p[3*b+k]-p[3*a+k]),v=[0,1,2].map(k=>p[3*c+k]-p[3*a+k]);
 return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
}
// Both buffers share indices and a verified unchanged vertex prefix. Only
// faces touching appended vertices can turn over from layer-stack rounding.
export function validateSculptPositionWinding(before,after,indices,firstChanged){
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i],b=indices[i+1],c=indices[i+2];
  if(Math.max(a,b,c)<firstChanged)continue;
  const n=faceNormal(before,a,b,c),m=faceNormal(after,a,b,c);
  if(!(n[0]*m[0]+n[1]*m[1]+n[2]*m[2]>0))
   throw new Error('Layer rounding would flatten or reverse a refined triangle.');
 }
}
export function collapseSculptEdge(mesh,a,b) { return collapseValidated(mesh,a,b,validateMesh(mesh),validateMesh); }
function collapseValidated(mesh,a,b,validated,check) {
 const topology=validated,{positions,indices,mask}=mesh;
 const edge=topology.edges.find(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a));
 if(!Number.isInteger(a)||!Number.isInteger(b)||!edge) throw new RangeError('Edge does not exist.');
 const boundary=new Set(); for(const e of topology.edges) if(e.faces.length===1){boundary.add(e.a);boundary.add(e.b);}
 if(edge.faces.length===2&&(boundary.has(a)||boundary.has(b))) throw new Error('Interior collapse touches boundary.');
 const adjacent=id=>new Set(topology.edges.filter(e=>e.a===id||e.b===id).map(e=>e.a===id?e.b:e.a));
 const na=adjacent(a),nb=adjacent(b),common=[...na].filter(x=>nb.has(x));
 if(common.length!==edge.faces.length) throw new Error('Collapse violates link condition.');
 const removed=new Set(edge.faces);for(const v of new Set(edge.faces.flatMap(i=>topology.faces[i])))if(v!==a&&v!==b&&topology.vertexFaces[v].every(i=>removed.has(i)))throw new Error('Collapse would orphan a vertex.');
 const p=positions.slice(); for(let k=0;k<3;k++) p[3*a+k]=(positions[3*a+k]+positions[3*b+k])/2;
 const faces=[];
 for(let i=0;i<indices.length;i+=3){
  const old=Array.from(indices.subarray(i,i+3)); if(old.includes(a)&&old.includes(b)) continue;
  const next=old.map(x=>x===b?a:x);
  if(old.includes(a)||old.includes(b)){
   const n=faceNormal(positions,...old),m=faceNormal(p,...next),dot=n.reduce((s,x,k)=>s+x*m[k],0);
   if(!(dot>1e-8*Math.hypot(...n)**2)) throw new Error('Collapse would invert or degenerate a face.');
  }
  faces.push(...next.map(x=>x>b?x-1:x));
 }
 if(!faces.length) throw new Error('Collapse removes entire surface.');
 const result={positions:new Float32Array(p.length-3),indices:Uint32Array.from(faces)};
 result.positions.set(p.subarray(0,3*b));result.positions.set(p.subarray(3*b+3),3*b);
 if(mask){const weights=mask.slice();weights[a]=(mask[a]+mask[b])/2;result.mask=new Float32Array(mask.length-1);result.mask.set(weights.subarray(0,b));result.mask.set(weights.subarray(b+1),b);}
 check(result);return result;
}

export function flipSculptEdge(mesh,a,b) { return flipValidated(mesh,a,b,validateMesh(mesh),validateMesh); }
function flipValidated(mesh,a,b,validated,check) {
 const t=validated,{positions:p,indices,mask}=mesh;
 const edge=t.edges.find(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a));
 if(!edge||edge.faces.length!==2) throw new Error('Flip requires an interior edge.');
 const h=Array.from(t.origin).findIndex((x,i)=>x===a&&t.origin[t.next[i]]===b),j=t.twin[h];
 const c=t.origin[t.next[t.next[h]]],d=t.origin[t.next[t.next[j]]];
 if(c===d||t.edges.some(e=>(e.a===c&&e.b===d)||(e.a===d&&e.b===c))) throw new Error('Flip would duplicate an edge.');
 const n=faceNormal(p,a,b,c),m=faceNormal(p,b,a,d),u=faceNormal(p,c,d,b),v=faceNormal(p,d,c,a);
 const dot=(x,y)=>x.reduce((s,z,k)=>s+z*y[k],0);
 for(const old of [n,m]) for(const next of [u,v]) if(!(dot(old,next)>1e-8*Math.hypot(...old)**2)) throw new Error('Flip would invert or degenerate a face.');
 const out={positions:p.slice(),indices:indices.slice()};
 out.indices.set([c,d,b],3*Math.floor(h/3));out.indices.set([d,c,a],3*Math.floor(j/3));if(mask)out.mask=mask.slice();check(out);return out;
}

function pairedMirrorEdge(mesh,a,b,options){
 const mirror=buildAdaptiveMirror(mesh,options);
 if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<0||
   a>=mirror.partner.length||b>=mirror.partner.length||a===b)throw new RangeError('Invalid mirrored edge.');
 const c=mirror.partner[a], d=mirror.partner[b];
 if(mirror.onPlane[a]||mirror.onPlane[b]||new Set([a,b,c,d]).size!==4)
  throw new SculptTopologyRejected('Cannot pair an edge intersecting the mirror plane.');
 return [a,b,c,d];
}

// Reference paired edits; live sculpting still requires pair scheduling and undo tests.
export function splitMirroredSculptEdge(mesh,a,b,options){
 const edges=pairedMirrorEdge(mesh,a,b,options), local=new SculptStableFaces(mesh);
 local.splitPair(...edges);
 const out=local.current();
 buildAdaptiveMirror(out,options);
 return out;
}
export function collapseMirroredSculptEdge(mesh,a,b,options){
 const edges=pairedMirrorEdge(mesh,a,b,options), local=new SculptStableFaces(mesh);
 local.collapsePair(...edges);
 const out=local.current();
 buildAdaptiveMirror(out,options);
 return out;
}

export function relaxSculptMesh(mesh,strength=.5) {
 const t=validateMesh(mesh),{positions:p,indices,mask}=mesh;
 if(!Number.isFinite(strength)||strength<0||strength>1) throw new RangeError('Invalid relaxation strength.');
 const neighbors=Array.from({length:p.length/3},()=>[]),boundary=new Set();
 for(const e of t.edges){neighbors[e.a].push(e.b);neighbors[e.b].push(e.a);if(e.faces.length===1){boundary.add(e.a);boundary.add(e.b);}}
 const normals=t.faces.map(f=>faceNormal(p,...f)),delta=new Float64Array(p.length);
 for(let i=0;i<neighbors.length;i++){
  if(boundary.has(i)||!neighbors[i].length||mask?.[i]===1)continue;
  const n=[0,0,0],d=[0,0,0];for(const f of t.vertexFaces[i])for(let k=0;k<3;k++)n[k]+=normals[f][k];
  const len=Math.hypot(...n);if(!len)continue;for(let k=0;k<3;k++){n[k]/=len;for(const j of neighbors[i])d[k]+=(p[3*j+k]-p[3*i+k])/neighbors[i].length;}
  const dot=d.reduce((s,x,k)=>s+x*n[k],0);for(let k=0;k<3;k++)delta[3*i+k]=(d[k]-dot*n[k])*strength*(1-(mask?.[i]??0));
 }
 for(let scale=1;scale>=1/128;scale/=2){
  const positions=Float32Array.from(p,(x,i)=>x+scale*delta[i]);
  if(t.faces.every((f,i)=>{const n=normals[i],m=faceNormal(positions,...f);return n.reduce((s,x,k)=>s+x*m[k],0)>1e-8*Math.hypot(...n)**2;})){
   const out={positions,indices:indices.slice()};if(mask)out.mask=mask.slice();validateMesh(out);return out;
  }
 }
 throw new Error('Relaxation would invert or degenerate a face.');
}

export const MAX_ADAPTIVE_CENTERS=8;
export function validateAdaptiveCenters(centers){
 if(!Array.isArray(centers)||!centers.length||centers.length>MAX_ADAPTIVE_CENTERS)
  throw new RangeError('Use one to eight finite brush sample centers.');
 for(const p of centers)if(!Array.isArray(p)||p.length!==3||![p[0],p[1],p[2]].every(Number.isFinite))
  throw new RangeError('Use one to eight finite brush sample centers.');
 return centers;
}

// Bounded reference pass. Midpoint locality and conservative mask protection.
export function tessellateSculptRegion(mesh,{center,centers,radius,targetLength,maxOperations=8,maxVertices=Number.MAX_SAFE_INTEGER,maxTriangles=Number.MAX_SAFE_INTEGER,protectedFaceIds,onlySplits=false}={}) {
 if(!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||!Number.isFinite(radius)||radius<=0||!Number.isFinite(targetLength)||targetLength<=0||!Number.isInteger(maxOperations)||maxOperations<0||maxOperations>128) throw new RangeError('Invalid tessellation settings.');
 if(!Number.isSafeInteger(maxVertices)||maxVertices<1||!Number.isSafeInteger(maxTriangles)||maxTriangles<1)
  throw new RangeError('Invalid topology capacity.');
 const samples=centers===undefined?[center]:validateAdaptiveCenters(centers);
 const local=new SculptStableFaces(mesh,{protectedFaceIds}), pending=new Map();
 if(local.vertexCount>maxVertices||local.faceCount>maxTriangles)
  throw new RangeError('Mesh already exceeds topology capacity.');
 const key=({a,b})=>a+':'+b, parents=onlySplits?[]:null;
 let operations=0,candidateEdgesExamined=0,candidateDistanceChecks=0,budgetLimited=false;
 function refresh(vertices){
  const {candidates,examined,distanceChecks}=local.candidates(samples,radius,targetLength,vertices);
  candidateEdgesExamined+=examined;candidateDistanceChecks+=distanceChecks;
  for(const c of candidates)if(!onlySplits||c.split)pending.set(key(c),c);
 }
 if(maxOperations)refresh();
 while(operations<maxOperations&&pending.size){
  const ordered=[...pending.values()].sort((a,b)=>b.score-a.score||a.a-b.a||a.b-b.b);
  let changed;
  for(const {a,b,split} of ordered){
   if(split&&(local.vertexCount>=maxVertices||local.faceCount+local.edgeFaceCount(a,b)>maxTriangles)){
    budgetLimited=true;continue;
   }
   try{
    changed=split?local.split(a,b):local.collapse(a,b,{protectMasked:true});
    parents?.push(a,b);
    break;
   }catch(error){
    if(!(error instanceof SculptTopologyRejected))throw error;
   }
  }
  if(!changed)break;
  if(++operations===maxOperations)break;
  // Only scores and edge existence can go stale; rejected unchanged candidates remain eligible.
  for(const [k,{a,b}] of pending)if(changed.has(a)||changed.has(b))pending.delete(k);
  refresh(changed);
 }
 return {mesh:operations?local.current():mesh,operations,connectivityBuilds:1,candidateEdgesExamined,candidateDistanceChecks,budgetLimited,
  ...(parents?{splitParents:Uint32Array.from(parents)}:{})};
}

// Experimental adaptive scheduler: apply the mirror orbit together or not at all.
export function tessellateMirroredSculptRegion(mesh,{center,centers,radius,targetLength,maxOperations=8,
 maxVertices=Number.MAX_SAFE_INTEGER,maxTriangles=Number.MAX_SAFE_INTEGER,mirror,protectedFaceIds,onlySplits=false}={}){
 if(!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||
   !Number.isFinite(radius)||radius<=0||!Number.isFinite(targetLength)||targetLength<=0||
   !Number.isInteger(maxOperations)||maxOperations<0||maxOperations>128)
  throw new RangeError('Invalid mirrored tessellation settings.');
 if(!Number.isSafeInteger(maxVertices)||maxVertices<1||!Number.isSafeInteger(maxTriangles)||maxTriangles<1)
  throw new RangeError('Invalid topology capacity.');
 const samples=centers===undefined?[center]:validateAdaptiveCenters(centers);
 const local=new SculptStableFaces(mesh,{protectedFaceIds}), info=adaptiveMirrorAxes(mirror).map(axis=>local.matchMirror(axis));
 checkCommutingMirrorMaps(info);
 const maps=info.map(x=>Array.from(x.partner)), pending=new Map(),groupSizes=[],parents=onlySplits?[]:null;
 if(local.vertexCount>maxVertices||local.faceCount>maxTriangles)throw new RangeError('Mesh already exceeds topology capacity.');
 const edge=(a,b)=>Math.min(a,b)+':'+Math.max(a,b);
 let operations=0,budgetLimited=false,candidateEdgesExamined=0,candidateDistanceChecks=0;
 function edgeOrbit(a,b){
  const edges=[[a,b]],byKey=new Map([[edge(a,b),0]]);
  for(const partners of maps){
   for(const [x,y] of edges.slice()){
    const u=partners[x],v=partners[y];
    if(!Number.isInteger(u)||!Number.isInteger(v)||u<0||v<0)return null;
    const key=edge(u,v);
    if(byKey.has(key)){
     const known=edges[byKey.get(key)];
     // Do not collapse or split an edge whose endpoints are exchanged by a mirror.
     if(known[0]!==u||known[1]!==v)return null;
    }else{byKey.set(key,edges.length);edges.push([u,v]);}
   }
  }
  if(new Set(edges.flat()).size!==edges.length*2)return null;
  return {edges,byKey};
 }
 function refresh(vertices){
  const r=local.candidates(samples,radius,targetLength,vertices);
  candidateEdgesExamined+=r.examined;candidateDistanceChecks+=r.distanceChecks;
  for(const c of r.candidates)if(!onlySplits||c.split)pending.set(edge(c.a,c.b),c);
 }
 if(maxOperations)refresh();
 while(operations<maxOperations&&pending.size){
  const seen=new Set(), ordered=[...pending.values()].sort((a,b)=>b.score-a.score||a.a-b.a||a.b-b.b);
  let changed,committedCount;
  for(const {a,b,split} of ordered){
   const orbit=edgeOrbit(a,b);
   if(!orbit)continue;
   const {edges,byKey}=orbit,count=edges.length,keys=[...byKey.keys()];
   if(keys.some(k=>seen.has(k)))continue;
   for(const k of keys)seen.add(k);
   if(operations+count>maxOperations||split&&(local.vertexCount+count>maxVertices||
      local.faceCount+edges.reduce((n,[x,y])=>n+local.edgeFaceCount(x,y),0)>maxTriangles)){
    budgetLimited=true;continue;
   }
   try{
    if(split){
     const v=local.vertexSlots;
     changed=local.splitOrbit(edges);
     if(parents)for(const [x,y] of edges)parents.push(x,y);
     for(const partners of maps)
      for(let i=0;i<count;i++){
       const [x,y]=edges[i];
       partners[v+i]=v+byKey.get(edge(partners[x],partners[y]));
      }
    }else{
     changed=local.collapseOrbit(edges);
     for(const [,removed] of edges)for(const partners of maps)partners[removed]=-1;
    }
    committedCount=count;
    break;
   }catch(error){if(!(error instanceof SculptTopologyRejected))throw error;}
  }
  if(!changed)break;
  operations+=committedCount;groupSizes.push(committedCount);
  if(operations===maxOperations)break;
  for(const [key,{a,b}] of pending)if(changed.has(a)||changed.has(b))pending.delete(key);
  refresh(changed);
 }
 const out=operations?local.current():mesh;
 if(operations){
  const topo=buildSculptConnectivity(out.positions,out.indices);
  checkCommutingMirrorMaps(info.map(({axis,offset,tolerance})=>
   matchValidatedMirrorFaces(out.positions,topo.faces,{axis,offset,tolerance})));
 }
 return {mesh:out,operations,groupSizes,budgetLimited,candidateEdgesExamined,candidateDistanceChecks,connectivityBuilds:operations?2:1,
  ...(parents?{splitParents:Uint32Array.from(parents)}:{})};
}

// Normalized triangle quality: 1 for equilateral, 0 for degenerate.
function triangleQuality(p,a,b,c){
 let sum=0;for(const [x,y] of [[a,b],[b,c],[c,a]])for(let k=0;k<3;k++)sum+=(p[3*x+k]-p[3*y+k])**2;
 return 2*Math.sqrt(3)*Math.hypot(...faceNormal(p,a,b,c))/sum;
}
export function improveSculptEdges(mesh,{center,radius,maxOperations=8}={}){
 const local=new SculptFlipConnectivity(mesh),connectivityBuilds=1;
 if(!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||!Number.isFinite(radius)||radius<=0||!Number.isInteger(maxOperations)||maxOperations<0||maxOperations>128)throw new RangeError('Invalid quality pass settings.');
 let current=mesh,operations=0;
 while(operations<maxOperations){
  const p=mesh.positions,candidates=[],t=local.halfEdges();
  for(let h=0;h<t.origin.length;h++){
   const j=t.twin[h];if(j<h)continue;
   const a=t.origin[h],b=t.origin[t.next[h]],c=t.origin[t.next[t.next[h]]],d=t.origin[t.next[t.next[j]]];
   if([a,b,c,d].some(v=>(current.mask?.[v]??0)>0||Math.hypot(...center.map((x,k)=>p[3*v+k]-x))>radius))continue;
   const gain=Math.min(triangleQuality(p,c,d,b),triangleQuality(p,d,c,a))-Math.min(triangleQuality(p,a,b,c),triangleQuality(p,b,a,d));
   if(gain>1e-5)candidates.push({a,b,gain});
  }
  candidates.sort((a,b)=>b.gain-a.gain||a.a-b.a||a.b-b.b);
  let next=null;for(const c of candidates){try{local.flip(c.a,c.b);next=true;break;}catch(e){if(!(e instanceof Error))throw e;}}
  if(!next)break;operations++;
 }
 return {mesh:operations?local.current():mesh,operations,connectivityBuilds};
}

// Reference snapshot history; bounded by entry count and retained typed-array bytes.
const topologyBytes=mesh=>mesh.positions.byteLength+mesh.indices.byteLength+(mesh.mask?.byteLength??0)+(mesh.colors?.byteLength??0)+(mesh.uv?.byteLength??0)+(mesh.uv1?.byteLength??0)+(mesh.uv2?.byteLength??0)+(mesh.uv3?.byteLength??0)+(mesh.faceIds?.byteLength??0)+(mesh.materialIds?.byteLength??0);
function cloneTopologyMesh(mesh){const out={positions:mesh.positions.slice(),indices:mesh.indices.slice()};if(mesh.mask)out.mask=mesh.mask.slice();if(mesh.colors)out.colors=mesh.colors.slice();if(mesh.uv)out.uv=mesh.uv.slice();if(mesh.uv1)out.uv1=mesh.uv1.slice();if(mesh.uv2)out.uv2=mesh.uv2.slice();if(mesh.uv3)out.uv3=mesh.uv3.slice();if(mesh.faceIds)out.faceIds=mesh.faceIds.slice();if(mesh.materialIds)out.materialIds=mesh.materialIds.slice();return out;}
export class SculptTopologyHistory {
 #past=[]; #future=[]; #mesh; #limit; #maxBytes;
 constructor(mesh,limit=8,maxBytes=64*1024*1024){if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new RangeError('Invalid history byte limit.');if(!Number.isInteger(limit)||limit<1||limit>128)throw new RangeError('Invalid history limit.');validateMesh(mesh);if(topologyBytes(mesh)>maxBytes)throw new RangeError('Mesh exceeds history byte limit.');this.#mesh=cloneTopologyMesh(mesh);this.#limit=limit;this.#maxBytes=maxBytes;}
 get retainedBytes(){return topologyBytes(this.#mesh)+this.#past.reduce((n,m)=>n+topologyBytes(m),0)+this.#future.reduce((n,m)=>n+topologyBytes(m),0);}
 current(){return cloneTopologyMesh(this.#mesh);}
 commit(mesh){validateMesh(mesh);if(topologyBytes(mesh)>this.#maxBytes)throw new RangeError('Mesh exceeds history byte limit.');const next=cloneTopologyMesh(mesh);this.#past.push(this.#mesh);if(this.#past.length>this.#limit)this.#past.shift();this.#mesh=next;this.#future=[];while(this.#past.length&&this.retainedBytes>this.#maxBytes)this.#past.shift();return this.current();}
 undo(){if(!this.#past.length)return null;this.#future.push(this.#mesh);this.#mesh=this.#past.pop();return this.current();}
 redo(){if(!this.#future.length)return null;this.#past.push(this.#mesh);this.#mesh=this.#future.pop();return this.current();}
}

// Store only modified runs of 32-element blocks, including both directions.
function topologyBufferDelta(before,after,ArrayType,charge){
 const a=before??new ArrayType(), b=after??new ArrayType(), runs=[];
 const length=Math.max(a.length,b.length), BLOCK=32;
 let start=-1,tail=0;
 function addRun(from,to){
  // A collapse shifts the remaining vertices. Copy the common suffix from
  // the live buffer on replay instead of saving both shifted copies.
  if(to>=length&&a.length!==b.length){
   const limit=Math.min(a.length,b.length)-from;
   while(tail<limit&&Object.is(a[a.length-1-tail],b[b.length-1-tail]))tail++;
  }
  const left=a.subarray(from,Math.min(to,a.length-tail));
  const right=b.subarray(from,Math.min(to,b.length-tail));
  // Keep the original ArrayType for replay and fingerprints. Only the
  // retained chunks can narrow, after checking both directions.
  const fits=v=>v<=65535;
  const Stored=ArrayType===Uint32Array&&left.every(fits)&&right.every(fits)?Uint16Array:ArrayType;
  charge((left.length+right.length)*Stored.BYTES_PER_ELEMENT);
  runs.push({start:from,before:new Stored(left),after:new Stored(right)});
 }
 for(let lo=0;lo<=length;lo+=BLOCK){
  const hi=Math.min(lo+BLOCK,length);
  let dirty=false;
  for(let i=lo;i<hi;i++)if(!Object.is(a[i],b[i])){dirty=true;break;}
  if(dirty&&start<0)start=lo;
  if(!dirty&&start>=0){addRun(start,lo);start=-1;}
 }
 if(start>=0)addRun(start,length);
 return {ArrayType,runs,tail,before:before?.length??null,after:after?.length??null,
  fingerprint:{before:bufferFingerprint(a),after:bufferFingerprint(b)}};
}
function applyTopologyBufferDelta(source,delta,direction){
 const length=delta[direction];
 if(length===null)return null;
 const out=new delta.ArrayType(length);
 if(source)out.set(source.subarray(0,length-(delta.tail??0)));
 if(delta.tail)out.set(source.subarray(source.length-delta.tail),length-delta.tail);
 for(const run of delta.runs)if(run[direction].length)out.set(run[direction],run.start);
 return out;
}

// Detect accidental buffer changes outside saved blocks.
// This is a non-cryptographic in-session consistency check.
function bufferFingerprint(buffer){
 const words=buffer instanceof Float32Array?
   new Uint32Array(buffer.buffer,buffer.byteOffset,buffer.length):buffer;
 let value=2166136261;
 for(let i=0;i<words.length;i++)value=Math.imul(value^words[i],16777619);
 return value;
}

export function createSculptTopologyDelta(before,after,{maxBytes=Infinity}={}){
 if(maxBytes!==Infinity&&(!Number.isSafeInteger(maxBytes)||maxBytes<0))throw new RangeError('Invalid topology delta budget.');
 let used=0;
 const charge=bytes=>{
  if(bytes>maxBytes-used)throw new RangeError('This edit exceeds the topology undo budget. Try a different detail setting or a smaller mesh.');
  used+=bytes;
 };
 const positions=topologyBufferDelta(before.positions,after.positions,Float32Array,charge);
 const indices=topologyBufferDelta(before.indices,after.indices,Uint32Array,charge);
 return [
  ['positions',positions],
  ['indices',indices],
  ['mask',topologyBufferDelta(before.mask,after.mask,Float32Array,charge)],
  ['colors',topologyBufferDelta(before.colors,after.colors,Float32Array,charge)],
  ['uv',topologyBufferDelta(before.uv,after.uv,Float32Array,charge)],
  ['uv1',topologyBufferDelta(before.uv1,after.uv1,Float32Array,charge)],
  ['uv2',topologyBufferDelta(before.uv2,after.uv2,Float32Array,charge)],
  ['cornerNormals',topologyBufferDelta(before.cornerNormals,after.cornerNormals,Float32Array,charge)],
  ['tangents',topologyBufferDelta(before.tangents,after.tangents,Float32Array,charge)],
  ['uv3',topologyBufferDelta(before.uv3,after.uv3,Float32Array,charge)],
  ['faceIds',topologyBufferDelta(before.faceIds,after.faceIds,Uint8Array,charge)],
  ['materialIds',topologyBufferDelta(before.materialIds,after.materialIds,Uint8Array,charge)],
 ];
}
export function applySculptTopologyDelta(mesh,fields,direction){
 if(direction!=='before'&&direction!=='after')throw new RangeError('Invalid topology delta direction.');
 const from=direction==='before'?'after':'before';
 for(const [key,delta] of fields){
  const source=mesh[key],expectedLength=delta[from];
  const stale=()=>new Error('The mesh no longer matches this topology edit ('+key+').');
  if(expectedLength===null){if(source!=null)throw stale();continue;}
  if(!(source instanceof delta.ArrayType)||source.length!==expectedLength)throw stale();
  if(delta.fingerprint&&bufferFingerprint(source)!==delta.fingerprint[from])throw stale();
  for(const run of delta.runs)for(let i=0;i<run[from].length;i++){
   if(!Object.is(source[run.start+i],run[from][i]))throw stale();
  }
 }
 const result={};
 for(const [key,delta] of fields){
  const value=applyTopologyBufferDelta(mesh[key],delta,direction);
  if(value!==null)result[key]=value;
 }
 return result;
}

// The current mesh is retained once; each history entry owns changed buffers only.
export class SculptTopologyDeltaHistory {
 #past=[]; #future=[]; #mesh; #limit; #maxBytes;
 constructor(mesh,limit=8,maxBytes=64*1024*1024){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new RangeError('Invalid history byte limit.');
  if(!Number.isInteger(limit)||limit<1||limit>128)throw new RangeError('Invalid history limit.');
  validateAdaptiveMesh(mesh);
  if(topologyBytes(mesh)>maxBytes)throw new RangeError('Mesh exceeds history byte limit.');
  this.#mesh=cloneTopologyMesh(mesh);this.#limit=limit;this.#maxBytes=maxBytes;
 }
 get retainedBytes(){
  return topologyBytes(this.#mesh)+[...this.#past,...this.#future].reduce((sum,e)=>sum+e.bytes,0);
 }
 current(){return cloneTopologyMesh(this.#mesh);}
 commit(mesh){
  validateAdaptiveMesh(mesh);
  if(topologyBytes(mesh)>this.#maxBytes)throw new RangeError('Mesh exceeds history byte limit.');
  const fields=createSculptTopologyDelta(this.#mesh,mesh);
  if(fields.every(([,d])=>!d.runs.length&&d.before===d.after))return this.current();
  const bytes=fields.reduce((sum,[,d])=>sum+d.runs.reduce((n,r)=>n+r.before.byteLength+r.after.byteLength,0),0);
  const peak=Math.max(topologyBytes(mesh),topologyBytes(this.#mesh));
  this.#past.push({fields,bytes,peak});
  this.#future=[];this.#mesh=cloneTopologyMesh(mesh);
  while(this.#past.length>this.#limit||this.#past.length&&
   Math.max(topologyBytes(this.#mesh),...this.#past.map(e=>e.peak))+
    this.#past.reduce((sum,e)=>sum+e.bytes,0)>this.#maxBytes)this.#past.shift();
  return this.current();
 }
 #step(source,destination,direction){
  const entry=source.at(-1);
  if(!entry)return null;
  this.#mesh=applySculptTopologyDelta(this.#mesh,entry.fields,direction);
  destination.push(source.pop());
  return this.current();
 }
 undo(){return this.#step(this.#past,this.#future,'before');}
 redo(){return this.#step(this.#future,this.#past,'after');}
}

// Mutable half-edge cache for flips and append-only edge splits.
export class SculptFlipConnectivity {
 #mesh; #origin; #next; #twin; #directed=new Map();
 constructor(mesh){const t=validateMesh(mesh);this.#mesh=cloneTopologyMesh(mesh);this.#origin=t.origin;this.#next=t.next;this.#twin=t.twin;for(let h=0;h<t.origin.length;h++)this.#directed.set(this.#key(h),h);}
 #key(h){return `${this.#origin[h]}:${this.#origin[this.#next[h]]}`;}
 current(){return cloneTopologyMesh(this.#mesh);}
 halfEdges(){return {origin:this.#origin.slice(),next:this.#next.slice(),twin:this.#twin.slice()};}
 *edges(){for(let h=0;h<this.#origin.length;h++){if(this.#twin[h]>=0&&this.#twin[h]<h)continue;const x=this.#origin[h],y=this.#origin[this.#next[h]];yield {a:Math.min(x,y),b:Math.max(x,y)};}}
 split(a,b){
  const h=this.#directed.get(`${a}:${b}`)??this.#directed.get(`${b}:${a}`);if(h===undefined)throw new RangeError('Edge does not exist.');
  const j=this.#twin[h],patch=j<0?[h]:[h,j],p=this.#mesh.positions,m=p.length/3,mid=[0,1,2].map(k=>Math.fround((p[3*a+k]+p[3*b+k])/2));
  const positions=new Float32Array(p.length+3);positions.set(p);positions.set(mid,p.length);
  const oldLength=this.#origin.length,newLength=oldLength+3*patch.length,indices=new Uint32Array(newLength);indices.set(this.#mesh.indices);
  const replacements=[],affected=[];
  for(let q=0;q<patch.length;q++){const e=patch[q],x=this.#origin[e],y=this.#origin[this.#next[e]],z=this.#origin[this.#next[this.#next[e]]],base=3*Math.floor(e/3),extra=oldLength+3*q;
   for(const face of [[x,m,z],[m,y,z]]){const n=faceNormal(positions,...face);if(!Number.isFinite(Math.hypot(...n))||Math.hypot(...n)===0)throw new Error('Split would degenerate a face.');}
   replacements.push([base,[x,m,z]],[extra,[m,y,z]]);affected.push(base,base+1,base+2);
  }
  const origin=new Uint32Array(newLength),next=new Int32Array(newLength),twin=new Int32Array(newLength).fill(-1);origin.set(this.#origin);next.set(this.#next);twin.set(this.#twin);
  let mask;if(this.#mesh.mask){mask=new Float32Array(m+1);mask.set(this.#mesh.mask);mask[m]=(mask[a]+mask[b])/2;}
  for(const e of affected){this.#directed.delete(this.#key(e));if(twin[e]>=0)twin[twin[e]]=-1;twin[e]=-1;}
  this.#origin=origin;this.#next=next;this.#twin=twin;
  for(const [base,face] of replacements){origin.set(face,base);indices.set(face,base);for(let k=0;k<3;k++)next[base+k]=base+(k+1)%3;}
  const changed=replacements.flatMap(([base])=>[base,base+1,base+2]);
  for(const e of changed)this.#directed.set(this.#key(e),e);
  for(const e of changed){const other=this.#directed.get(`${origin[next[e]]}:${origin[e]}`);if(other!==undefined){twin[e]=other;twin[other]=e;}}
  this.#mesh={positions,indices};if(mask)this.#mesh.mask=mask;
 }
 flip(a,b){
  const h=this.#directed.get(`${a}:${b}`),j=h===undefined?-1:this.#twin[h];if(j<0)throw new Error('Flip requires an interior edge.');
  const c=this.#origin[this.#next[this.#next[h]]],d=this.#origin[this.#next[this.#next[j]]];
  if(c===d||this.#directed.has(`${c}:${d}`)||this.#directed.has(`${d}:${c}`))throw new Error('Flip would duplicate an edge.');
  const p=this.#mesh.positions,n=faceNormal(p,a,b,c),m=faceNormal(p,b,a,d),u=faceNormal(p,c,d,b),v=faceNormal(p,d,c,a);
  for(const old of [n,m])for(const next of [u,v])if(!(old.reduce((s,x,k)=>s+x*next[k],0)>1e-8*Math.hypot(...old)**2))throw new Error('Flip would invert or degenerate a face.');
  const i=3*Math.floor(h/3),k=3*Math.floor(j/3),affected=[i,i+1,i+2,k,k+1,k+2];
  for(const e of affected){this.#directed.delete(this.#key(e));const other=this.#twin[e];if(other>=0)this.#twin[other]=-1;this.#twin[e]=-1;}
  this.#origin.set([c,d,b],i);this.#origin.set([d,c,a],k);this.#mesh.indices.set([c,d,b],i);this.#mesh.indices.set([d,c,a],k);
  for(const e of affected)this.#directed.set(this.#key(e),e);
  for(const e of affected){const other=this.#directed.get(`${this.#origin[this.#next[e]]}:${this.#origin[e]}`);if(other!==undefined){this.#twin[e]=other;this.#twin[other]=e;}}
 }
}

// Stable face storage primitive. Patch callers must validate geometric/manifold constraints separately.
class SculptTopologyRejected extends Error {}

export class SculptStableFaces {
 #initialEdges; #faces=new Map(); #labels; #labelCounts; #protected; #hasFaceSets; #hasMaterials; #incident; #next=0; #positions; #mask; #colors; #colorWidth; #uv; #uv1; #uv2; #uv3; #liveCount;
 constructor(mesh,{protectedFaceIds}={}){
  const t=validateAdaptiveMesh(mesh);
  this.#positions=mesh.positions.slice();this.#mask=mesh.mask?.slice();this.#colors=mesh.colors?.slice();this.#colorWidth=mesh.colors?mesh.colors.length/(mesh.positions.length/3):3;this.#uv=mesh.uv?.slice();this.#uv1=mesh.uv1?.slice();this.#uv2=mesh.uv2?.slice();this.#uv3=mesh.uv3?.slice();
  this.#incident=t.vertexFaces.map(ids=>new Set(ids));
  this.#liveCount=this.#incident.length;
  this.#initialEdges=t.edges;
  this.#faces=new Map(t.faces.entries());
  this.#next=t.faceCount;
  this.#hasFaceSets=!!mesh.faceIds;
  this.#hasMaterials=!!mesh.materialIds;
  if(this.#hasFaceSets||this.#hasMaterials){
   this.#labels=new Map();
   this.#labelCounts=new Uint32Array(this.#hasMaterials?2048:256);
   for(let i=0;i<t.faceCount;i++){
    const tag=this.#hasMaterials?(mesh.faceIds?.[i]??0)*8+mesh.materialIds[i]:mesh.faceIds[i];
    this.#labels.set(i,tag);this.#labelCounts[tag]++;
   }
  }
  if(protectedFaceIds!==undefined){
   const available=new Set(mesh.faceIds);
   if(!Array.isArray(protectedFaceIds)||protectedFaceIds.length>256||
      new Set(protectedFaceIds).size!==protectedFaceIds.length||
      protectedFaceIds.some(id=>!available.has(id)))
    throw new RangeError('Invalid protected face sets.');
   if(protectedFaceIds.length)this.#protected=new Set(protectedFaceIds);
  }
 }
 matchMirror(options){
  if(this.#liveCount!==this.#incident.length)throw new RangeError('Mirror pairing needs a compact topology.');
  return matchValidatedMirrorFaces(this.#positions.subarray(0,this.#liveCount*3),this.#faces.values(),options);
 }
 get vertexCount(){return this.#liveCount;}
 get vertexSlots(){return this.#incident.length;}
 get faceCount(){return this.#faces.size;}
 edgeFaceCount(a,b){
  let count=0;
  if(this.#incident[a]&&this.#incident[b])for(const id of this.#incident[a])if(this.#incident[b].has(id))count++;
  return count;
 }
 #neighbors(v){
  const edges=new Map();
  for(const id of this.#incident[v])for(const other of this.#faces.get(id))
   if(other!==v)edges.set(other,(edges.get(other)??0)+1);
  return edges;
 }
 collapse(a,b,{protectMasked=false}={}){
  return this.#publishCollapses([this.#stageCollapse(a,b,protectMasked)]);
 }
 collapsePair(a,b,c,d){return this.collapseOrbit([[a,b],[c,d]]);}
 collapseOrbit(edges){
  this.#checkOrbit(edges);
  return this.#publishCollapses(edges.map(([a,b])=>this.#stageCollapse(a,b,true)));
 }
 #checkOrbit(edges){
  if(!Array.isArray(edges)||![1,2,4,8].includes(edges.length)||edges.some(e=>!Array.isArray(e)||e.length!==2)||
    new Set(edges.flat()).size!==2*edges.length)throw new SculptTopologyRejected('Mirrored edges must be distinct.');
 }
 #stageCollapse(a,b,protectMasked){
  const valid=v=>Number.isInteger(v)&&this.#incident[v];
  if(a===b||!valid(a)||!valid(b))throw new RangeError('Edge does not exist.');
  const na=this.#neighbors(a), nb=this.#neighbors(b), count=na.get(b);
  const affected=[...new Set([...this.#incident[a],...this.#incident[b]])];
  this.#protectFaces(affected);
  if(this.#labels){
   const tags=new Set(affected.map(id=>this.#labels.get(id)));
   if(tags.size>1){
    if(this.#hasMaterials&&new Set([...tags].map(tag=>tag%8)).size>1)
     throw new SculptTopologyRejected('Collapse touches a material boundary.');
    throw new SculptTopologyRejected('Collapse touches a face set boundary.');
   }
  }
  if(protectMasked&&this.#mask&&[...this.#incident[a],...this.#incident[b]].some(id=>this.#faces.get(id).some(v=>this.#mask[v]>0)))
   throw new SculptTopologyRejected('Collapse touches a masked face.');
  if(!count)throw new RangeError('Edge does not exist.');
  this.#protectUvBoundary(na,nb);
  if(count===2&&([ ...na.values(), ...nb.values() ].includes(1)))throw new SculptTopologyRejected('Interior collapse touches boundary.');
  if([...na.keys()].filter(v=>nb.has(v)).length!==count)throw new SculptTopologyRejected('Collapse violates link condition.');
  const removed=new Set([...this.#incident[a]].filter(id=>this.#incident[b].has(id)));
  for(const id of removed)for(const v of this.#faces.get(id))
   if(v!==a&&v!==b&&[...this.#incident[v]].every(face=>removed.has(face)))throw new SculptTopologyRejected('Collapse would orphan a vertex.');
  const p=this.#positions, midpoint=Array.from({length:3},(_,k)=>Math.fround((p[3*a+k]+p[3*b+k])/2));
  const replacement=[],labels=[],uvMid=this.#uvMidpoint(a,b);
  for(const id of affected)if(!removed.has(id)){
   const oldFace=this.#faces.get(id), newFace=oldFace.map(v=>v===b?a:v);
   const n=faceNormal(p,...oldFace);
   const changed=newFace.flatMap(v=>v===a?midpoint:Array.from(p.subarray(3*v,3*v+3)));
   const m=faceNormal(changed,0,1,2);
   if(!(n.reduce((sum,x,k)=>sum+x*m[k],0)>1e-8*Math.hypot(...n)**2))throw new SculptTopologyRejected('Collapse would invert or degenerate a face.');
   this.#checkUvChange(oldFace,newFace,a,uvMid);
   replacement.push(newFace);
   if(this.#labels)labels.push(this.#labels.get(id));
  }
  if(this.#faces.size===removed.size)throw new SculptTopologyRejected('Collapse removes entire surface.');
  const changed=new Set(affected.flatMap(id=>this.#faces.get(id)));
  return {a,b,midpoint,affected,replacement,labels,uvMid,changed};
 }
 #publishCollapses(plans){
  const changed=new Set(),affected=[],replacement=[],labels=[];
  for(const p of plans){
   for(const v of p.changed){
    if(changed.has(v))throw new SculptTopologyRejected('Mirrored collapse patches overlap.');
    changed.add(v);
   }
   for(const id of p.affected)affected.push(id);
   for(const face of p.replacement)replacement.push(face);
   labels.push(...p.labels);
  }
  if(this.#faces.size-affected.length+replacement.length<=0)throw new SculptTopologyRejected('Collapse removes entire surface.');
  this.replace(affected,replacement,labels);
  for(const {a,b,midpoint,uvMid} of plans){
   this.#positions.set(midpoint,3*a);
   if(this.#mask)this.#mask[a]=(this.#mask[a]+this.#mask[b])/2;
   this.#blendColor(a,b,a);
   this.#writeUv(a,uvMid);
   this.retireVertex(b);
  }
  return changed;
 }
 split(a,b){
  return this.#publishSplits([this.#stageSplit(a,b,this.#incident.length,false)]);
 }
 splitPair(a,b,c,d){return this.splitOrbit([[a,b],[c,d]]);}
 splitOrbit(edges){
  this.#checkOrbit(edges);
  const m=this.#incident.length;
  return this.#publishSplits(edges.map(([a,b],i)=>this.#stageSplit(a,b,m+i,true)));
 }
 #stageSplit(a,b,m,protectMask){
  const valid=v=>Number.isInteger(v)&&this.#incident[v];
  if(a===b||!valid(a)||!valid(b))throw new RangeError('Edge does not exist.');
  const faces=[...this.#incident[a]].filter(id=>this.#incident[b].has(id));
  if(!faces.length)throw new RangeError('Edge does not exist.');
  this.#protectFaces(faces);
  if(protectMask&&this.#mask&&faces.some(id=>this.#faces.get(id).some(v=>this.#mask[v]>0)))
   throw new SculptTopologyRejected('Mirrored split touches a masked face.');
  if(this.#uv)this.#protectUvBoundary(this.#neighbors(a),this.#neighbors(b));
  const p=this.#positions;
  const mid=Array.from({length:3},(_,k)=>Math.fround((p[3*a+k]+p[3*b+k])/2));
  const point=v=>v===m?mid:Array.from(p.subarray(3*v,3*v+3)),uvMid=this.#uvMidpoint(a,b);
  const replacements=[],labels=[];
  for(const id of faces){
   const face=this.#faces.get(id), i=face.findIndex((v,k)=>v===a&&face[(k+1)%3]===b||v===b&&face[(k+1)%3]===a);
   const x=face[i],y=face[(i+1)%3],z=face[(i+2)%3], oldNormal=faceNormal(p,...face);
   for(const triangle of [[x,m,z],[m,y,z]]){
    const n=faceNormal(triangle.flatMap(point),0,1,2);
    if(!(n.reduce((sum,v,k)=>sum+v*oldNormal[k],0)>0))throw new SculptTopologyRejected('Split would invert or degenerate a face.');
    this.#checkUvChange(face,triangle,m,uvMid);
    replacements.push(triangle);
    if(this.#labels)labels.push(this.#labels.get(id));
   }
  }
  return {a,b,m,mid,uvMid,faces,replacements,labels};
 }
 #publishSplits(plans){
  const faces=plans.flatMap(plan=>plan.faces), replacements=plans.flatMap(plan=>plan.replacements);
  if(new Set(faces).size!==faces.length)throw new SculptTopologyRejected('Mirrored edges share an incident face.');
  const required=this.#incident.length+plans.length,p=this.#positions;
  if(3*required>p.length){
   const capacity=Math.max(required,Math.ceil(this.#incident.length*1.5));
   this.#positions=new Float32Array(3*capacity);this.#positions.set(p);
   if(this.#mask){const prev=this.#mask;this.#mask=new Float32Array(capacity);this.#mask.set(prev);}
   if(this.#colors){const prev=this.#colors;this.#colors=new Float32Array(capacity*this.#colorWidth);this.#colors.set(prev);}
   if(this.#uv){const prev=this.#uv;this.#uv=new Float32Array(capacity*2);this.#uv.set(prev);}
   if(this.#uv1){const prev=this.#uv1;this.#uv1=new Float32Array(capacity*2);this.#uv1.set(prev);}
   if(this.#uv2){const prev=this.#uv2;this.#uv2=new Float32Array(capacity*2);this.#uv2.set(prev);}
   if(this.#uv3){const prev=this.#uv3;this.#uv3=new Float32Array(capacity*2);this.#uv3.set(prev);}
  }
  const originalLength=this.#incident.length;
  for(const _ of plans)this.#incident.push(new Set());
  try{this.replace(faces,replacements,plans.flatMap(plan=>plan.labels));}catch(error){this.#incident.length=originalLength;throw error;}
  this.#liveCount+=plans.length;
  for(const {a,b,m,mid,uvMid} of plans){
   this.#positions.set(mid,3*m);
   if(this.#mask)this.#mask[m]=(this.#mask[a]+this.#mask[b])/2;
   this.#blendColor(a,b,m);
   this.#writeUv(m,uvMid);
  }
  return new Set(replacements.flat());
 }
 #protectFaces(faces){
  if(this.#protected&&faces.some(id=>this.#protected.has(this.#hasMaterials?this.#labels.get(id)>>3:this.#labels.get(id))))
   throw new SculptTopologyRejected('Refine touches a protected face set.');
 }
 #protectUvBoundary(a,b){
  // Indexed copies on different UV charts usually form open boundaries. Never
  // move or split their vertices without an explicit seam correspondence.
  if(this.#uv&&[...a.values(),...b.values()].includes(1))throw new SculptTopologyRejected('Protected UV boundary.');
 }
 #uvMidpoint(a,b){
  if(!this.#uv)return null;
  return [this.#uv,this.#uv1,this.#uv2,this.#uv3].map(values=>values?[0,1].map(k=>Math.fround((values[a*2+k]+values[b*2+k])/2)):null);
 }
 #writeUv(v,mid){
  if(mid){this.#uv.set(mid[0],v*2);if(mid[1])this.#uv1.set(mid[1],v*2);if(mid[2])this.#uv2.set(mid[2],v*2);if(mid[3])this.#uv3.set(mid[3],v*2);}
 }
 #checkUvChange(before,after,replaced,mid){
  if(!mid)return;
  function area([a,b,c]){
   return (b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
  }
  [this.#uv,this.#uv1,this.#uv2,this.#uv3].forEach((values,j)=>{
   if(!values)return;
   const at=v=>[values[v*2],values[v*2+1]];
   const old=area(before.map(at)), fresh=area(after.map(v=>v===replaced?mid[j]:at(v)));
   if(!(old*fresh>0)||Math.abs(fresh)<Math.abs(old)*1e-8)
    throw new SculptTopologyRejected('Flipped or degenerate UV triangle.');
  });
 }
 #blendColor(a,b,target){
  const w=this.#colorWidth;
  if(this.#colors)for(let k=0;k<w;k++)this.#colors[target*w+k]=(this.#colors[a*w+k]+this.#colors[b*w+k])/2;
 }
 candidates(centers,radius,targetLength,vertices){
  const p=this.#positions,candidates=[],seen=vertices?new Set():null;
  const stride=this.#incident.length,numeric=Number.isSafeInteger(stride*stride);
  let examined=0,distanceChecks=0;
  function score(a,b){
    examined++;
    const x=p[3*a], y=p[3*a+1], z=p[3*a+2], u=p[3*b], w=p[3*b+1], h=p[3*b+2];
    const px=(x+u)/2,py=(y+w)/2,pz=(z+h)/2;
    let inside=false;
    for(const center of centers){
     const dx=px-center[0],dy=py-center[1],dz=pz-center[2];
     if(Math.abs(dx)>radius||Math.abs(dy)>radius||Math.abs(dz)>radius)continue;
     distanceChecks++;
     if(Math.hypot(dx,dy,dz)<=radius){inside=true;break;}
    }
    if(!inside)return;
    const length=Math.hypot(x-u,y-w,z-h);
    if(length>targetLength*4/3)candidates.push({a,b,split:true,score:length/targetLength});
    else if(length<targetLength*.6)candidates.push({a,b,split:false,score:targetLength/length});
  }
  // The connectivity pass already enumerated every undirected edge once.
  // Release that list on first use. Subsequent edits use local incidence.
  if(!vertices&&this.#initialEdges){
   const edges=this.#initialEdges;
   this.#initialEdges=null;
   for(const {a,b} of edges){
    if(this.#mask?.[a]>0||this.#mask?.[b]>0)continue;
    score(a,b);
   }
   return {candidates,examined,distanceChecks};
  }
  const visited=new Uint32Array(stride);
  let stamp=0;
  for(const v of vertices??this.#incident.keys()){
   if(!this.#incident[v]||this.#mask?.[v]>0)continue;
   stamp++;
   for(const face of this.#incident[v])for(const other of this.#faces.get(face)){
    if(other===v||visited[other]===stamp)continue;
    visited[other]=stamp;
    if(this.#mask?.[other]>0||!seen&&other<=v)continue;
    const a=Math.min(v,other), b=Math.max(v,other);
    if(seen){const key=numeric?a*stride+b:a+':'+b;if(seen.has(key))continue;seen.add(key);}
    score(a,b);
   }
  }
  return {candidates,examined,distanceChecks};
 }
 current(){
  const count=this.#liveCount,slots=this.#incident.length;
  const indices=new Uint32Array(this.#faces.size*3),remap=count===slots?null:new Uint32Array(slots);
  const spans=[];
  if(remap){
   let to=0;
   for(let v=0;v<slots;){
    if(!this.#incident[v]){v++;continue;}
    const from=v,at=to;
    while(v<slots&&this.#incident[v])remap[v++]=to++;
    spans.push([from,at,v-from]);
   }
  }
  // With no retired vertices, each buffer is a single transfer-sized copy.
  // Otherwise bulk-copy contiguous runs rather than creating views per vertex.
  const pack=(values,width)=>{
   if(!values)return null;
   if(!remap)return values.slice(0,count*width);
   const dest=new Float32Array(count*width);
   for(const [from,to,length] of spans)
    dest.set(values.subarray(from*width,(from+length)*width),to*width);
   return dest;
  };
  const positions=pack(this.#positions,3),mask=pack(this.#mask,1),colors=pack(this.#colors,this.#colorWidth);
  const uv=pack(this.#uv,2),uv1=pack(this.#uv1,2),uv2=pack(this.#uv2,2),uv3=pack(this.#uv3,2);
  let at=0;
  const faceIds=this.#hasFaceSets?new Uint8Array(this.#faces.size):null;
  const materialIds=this.#hasMaterials?new Uint8Array(this.#faces.size):null;
  for(const [id,face] of this.#faces){
   if(this.#labels){
    const tag=this.#labels.get(id);
    if(faceIds)faceIds[at/3]=materialIds?tag>>3:tag;
    if(materialIds)materialIds[at/3]=tag%8;
   }
   if(remap){
    indices[at++]=remap[face[0]];indices[at++]=remap[face[1]];indices[at++]=remap[face[2]];
   }else{
    indices[at++]=face[0];indices[at++]=face[1];indices[at++]=face[2];
   }
  }
  return {positions,indices,...(mask?{mask}:{}),...(colors?{colors}:{}),...(uv?{uv}:{}),...(uv1?{uv1}:{}),...(uv2?{uv2}:{}),...(uv3?{uv3}:{}),
   ...(faceIds?{faceIds}:{}),...(materialIds?{materialIds}:{})};
 }
 #insert(face){const id=this.#next++,copy=Array.from(face);this.#faces.set(id,copy);for(const v of copy)this.#incident[v].add(id);return id;}
 face(id){return this.#faces.get(id)?.slice()??null;}
 incident(v){if(!Number.isInteger(v)||!this.#incident[v])throw new RangeError('Invalid vertex.');return [...this.#incident[v]].sort((a,b)=>a-b);}
 retireVertex(v){if(!Number.isInteger(v)||!this.#incident[v])throw new RangeError('Invalid vertex.');if(this.#incident[v].size)throw new SculptTopologyRejected('Vertex is still referenced.');this.#incident[v]=null;this.#liveCount--;}
 replace(remove,add,labels=[]){
  if(!Array.isArray(remove)||!Array.isArray(add)||new Set(remove).size!==remove.length||remove.some(id=>!this.#faces.has(id)))throw new RangeError('Invalid face removal.');
  let counts;
  if(this.#labels){
   if(!Array.isArray(labels)||labels.length!==add.length||labels.some(id=>!Number.isInteger(id)||id<0||id>=this.#labelCounts.length))
    throw new RangeError('Invalid face sets in topology patch.');
   counts=this.#labelCounts.slice();
   for(const id of remove)counts[this.#labels.get(id)]--;
   for(const label of labels)counts[label]++;
   if(counts.some((count,i)=>!count&&this.#labelCounts[i]))
    throw new SculptTopologyRejected('Topology edit would remove a face set or material region.');
  }
  const staged=add.map(face=>{
   if(!Array.isArray(face)||face.length!==3||new Set(face).size!==3||face.some(v=>!Number.isInteger(v)||!this.#incident[v]))throw new RangeError('Invalid face vertices.');
   return face.slice();
  });
  const removed=new Set(remove), affected=new Set();
  const addedAt=new Map();
  for(const id of remove)for(const v of this.#faces.get(id))affected.add(v);
  for(const face of staged)for(const v of face){
   affected.add(v);
   if(!addedAt.has(v))addedAt.set(v,[]);
   addedAt.get(v).push(face);
  }
  const virtualFaces=v=>[
   ...Array.from(this.#incident[v],id=>removed.has(id)?null:this.#faces.get(id)).filter(Boolean),
   ...(addedAt.get(v)??[]),
  ];
  const sortedKey=face=>face.slice().sort((a,b)=>a-b).join(':');
  // Only a new face can introduce a duplicate into a previously valid patch.
  for(const face of staged){
   const key=sortedKey(face);
   if(virtualFaces(face[0]).some(other=>other!==face&&sortedKey(other)===key))throw new SculptTopologyRejected('Duplicate face in topology patch.');
  }
  // Removing a face can split a fan even when no new face touches that vertex.
  for(const v of affected){
   const faces=virtualFaces(v), edges=new Map(), links=faces.map(()=>[]);
   for(let i=0;i<faces.length;i++){
    const face=faces[i], at=face.indexOf(v);
    for(const [other,sign] of [[face[(at+1)%3],1],[face[(at+2)%3],-1]]){
     let uses=edges.get(other);
     if(!uses){uses=[];edges.set(other,uses);}
     uses.push([i,sign]);
     if(uses.length>2)throw new SculptTopologyRejected('Non-manifold edge in topology patch.');
    }
   }
   for(const uses of edges.values())if(uses.length===2){
    const [[a,sa],[b,sb]]=uses;
    if(sa===sb)throw new SculptTopologyRejected('Inconsistent winding in topology patch.');
    links[a].push(b);links[b].push(a);
   }
   if(faces.length>1){
    const seen=new Set([0]), stack=[0];
    while(stack.length)for(const other of links[stack.pop()])if(!seen.has(other)){seen.add(other);stack.push(other);}
    if(seen.size!==faces.length)throw new SculptTopologyRejected('Disconnected vertex fan in topology patch.');
   }
  }
  this.#initialEdges=null;
  for(const id of remove){
   for(const v of this.#faces.get(id))this.#incident[v].delete(id);
   this.#faces.delete(id);this.#labels?.delete(id);
  }
  const added=staged.map(face=>this.#insert(face));
  if(counts){
   for(let i=0;i<added.length;i++)this.#labels.set(added[i],labels[i]);
   this.#labelCounts=counts;
  }
  return added;
 }
}
