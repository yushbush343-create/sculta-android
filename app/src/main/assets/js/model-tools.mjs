import {panelEdit} from './quad-tools.mjs';
import {Vector2,Vector3,ShapeUtils} from '../vendor/three/build/three.core.js';
import {buildMeshTopology,selectedVerticesForComponents} from './mesh-edit-core.mjs';

const key=(a,b)=>a<b?a+':'+b:b+':'+a;
const flip=f=>[f[0],f[2],f[1]];
function requireEdit(ok,message) {
  if(!ok) throw Error(message);
}
function directed(face,{a,b}) {
  return face[(face.indexOf(a)+1)%3]===b?[a,b]:[b,a];
}

function repair(t,points) {
  const visited=new Set();
  for(let seed=0;seed<t.faces.length;seed++) {
    if(visited.has(seed)) continue;
    const queue=[seed];
    visited.add(seed);
    let closed=true,volume=0;
    const origin=points[t.faces[seed][0]];
    for(const id of queue) {
      const face=t.faces[id];
      const [a,b,c]=face.map(i=>points[i].clone().sub(origin));
      volume+=a.dot(b.cross(c));
      for(const index of t.faceEdges[id]) {
        const e=t.edges[index];
        if(e.faces.length===1) {closed=false;continue;}
        const other=e.faces.find(i=>i!==id);
        const same=directed(face,e)[0]===directed(t.faces[other],e)[0];
        if(visited.has(other)) {
          requireEdit(!same,'Surface cannot be oriented consistently.');
          continue;
        }
        if(same) t.faces[other]=flip(t.faces[other]);
        queue.push(other);
        visited.add(other);
      }
    }
    if(closed && volume<0) for(const id of queue) t.faces[id]=flip(t.faces[id]);
  }
}

// Follow the directed rim, preserving winding. Refuse branches and open fans.
function cap(pairs,start,points) {
  const links=new Map(pairs);
  requireEdit(links.size===pairs.length,'Ambiguous boundary. Repair normals first.');
  const ring=[],seen=new Set();
  let id=start;
  while(id!==undefined && !seen.has(id)) {
    ring.push(id);
    seen.add(id);
    id=links.get(id);
  }
  requireEdit(id===start && ring.length>=3 && ring.length<=1024,'Choose a closed rim of 3–1024 vertices.');
  const normal=new Vector3();
  const origin=points[start];
  const offsets=ring.map(i=>points[i].clone().sub(origin));
  for(let i=1;i<ring.length;i++) normal.add(new Vector3().crossVectors(offsets[i-1],offsets[i]));
  normal.normalize();
  const u=offsets[1].clone().normalize(), v=new Vector3().crossVectors(normal,u);
  const polygon=offsets.map(p=>new Vector2(p.dot(u),p.dot(v)));
  const triangles=ShapeUtils.triangulateShape(polygon,[]);
  requireEdit(triangles.length===ring.length-2,'Rim cannot be triangulated safely.');
  return triangles.map(f=>f.map(i=>ring[i]));
}

function split(t,points,tex,edges) {
  const cuts=new Map();
  for(const [edge,fraction] of edges) {
    const {a,b}=edge;
    requireEdit(fraction>0 && fraction<1,'Cut must lie inside the edge.');
    cuts.set(key(a,b),points.length);
    points.push(points[a].clone().lerp(points[b],fraction));
    if(tex) tex.push(tex[a].clone().lerp(tex[b],fraction));
  }
  const result=[];
  for(const face of t.faces) {
    const [u,v,w]=face;
    const x=cuts.get(key(u,v)),y=cuts.get(key(v,w)),z=cuts.get(key(w,u));
    if(x!==undefined&&y!==undefined&&z!==undefined){
      result.push([u,x,z],[x,v,y],[z,y,w],[x,y,z]);
      continue;
    }
    let pieces=[face];
    for(let j=0;j<3;j++) {
      const a=face[j],b=face[(j+1)%3],mid=cuts.get(key(a,b));
      if(mid===undefined) continue;
      const i=pieces.findIndex(f=>f.includes(a)&&f.includes(b));
      const c=pieces[i].find(id=>id!==a && id!==b);
      pieces.splice(i,1,[a,mid,c],[mid,b,c]);
    }
    for(const part of pieces) result.push(part);
  }
  return result;
}

// A valid vertex has one connected fan, even when every edge has at most two faces.
function checkFans(t) {
  const incident=Array.from({length:t.vertexCount},()=>[]);
  t.faces.forEach((face,id)=>{for(const v of face) incident[v].push(id);});
  incident.forEach((ids,v)=>{
    if(ids.length<2) return;
    const reached=new Set([ids[0]]);
    for(const id of reached) {
      for(const index of t.faceEdges[id]) {
        const e=t.edges[index];
        if(e.a===v || e.b===v) for(const next of e.faces) reached.add(next);
      }
    }
    requireEdit(reached.size===ids.length,'Edit would leave disconnected vertex fans.');
  });
}

// Adjacent coplanar faces cannot both lie on the same side of their shared edge.
function checkPatch(t,points,first) {
  for(const e of t.edges) {
    if(e.faces.length!==2 || e.faces[1]<first) continue;
    const edge=points[e.b].clone().sub(points[e.a]);
    const [a,b]=e.faces.map(i=>{
      const third=t.faces[i].find(v=>v!==e.a && v!==e.b);
      return points[third].clone().sub(points[e.a]).cross(edge).normalize();
    });
    requireEdit(a.dot(b)<1-1e-10,'Patch would overlap an adjacent face.');
  }
}

export function editMesh({positions,indices,uv,mask},{operation,ids=[],mode='vertex',distance,delta,axis=0,fraction=.5,minEdge=0}) {
  requireEdit(indices.length<=300000,'Use a mesh with at most 100,000 triangles.');
  if(operation==='cleanup'){
    requireEdit(!mask?.some(Boolean)&&positions.length%3===0&&indices.length%3===0&&positions.every(Number.isFinite)&&
      (!uv||uv.length===positions.length/3*2&&uv.every(Number.isFinite)),'Clear masks and check geometry before cleanup.');
    const canonical=new Map(),seen=new Set(),clean=[];
    const map=Array.from({length:positions.length/3},(_,i)=>{
      const key=[positions[i*3],positions[i*3+1],positions[i*3+2],uv?.[2*i],uv?.[2*i+1]].join(',');
      if(!canonical.has(key)) canonical.set(key,i);
      return canonical.get(key);
    });
    for(let i=0;i<indices.length;i+=3){
      const face=[map[indices[i]],map[indices[i+1]],map[indices[i+2]]];
      requireEdit(!face.includes(undefined),'Invalid vertex index.');
      const key=face.slice().sort((a,b)=>a-b).join(':');
      if(seen.has(key)) continue;
      const [a,b,c]=face.map(k=>new Vector3().fromArray(positions,k*3));
      if(!b.sub(a).cross(c.sub(a)).lengthSq()) continue;
      seen.add(key);clean.push(...face);
    }
    requireEdit(clean.length,'Cleanup would remove every face.');
    indices=clean;
  }
  const t=buildMeshTopology(positions,indices);
  requireEdit(operation==='separate'||t.edges.every(e=>e.faces.length<=2),'Non-manifold edge. Separate the surfaces first.');
  requireEdit(!uv || (uv.length===t.vertexCount*2 && uv.every(Number.isFinite)),'Invalid UV data.');
  const points=Array.from({length:t.vertexCount},(_,i)=>new Vector3().fromArray(positions,3*i));
  const tex=uv && points.map((_,i)=>new Vector2().fromArray(uv,2*i));
  const edges=ids.map(i=>t.edges[i]);
  const rim=e=>{
    requireEdit(e?.faces.length===1,'Select an open boundary edge.');
    return directed(t.faces[e.faces[0]],e).reverse();
  };
  let faces=t.faces;
  let nextMask;
  if(operation==='separate'){
    requireEdit(!mask?.some(Boolean),'Clear masks before separating junctions.');
    const detached=new Set(t.edges.flatMap(e=>e.faces.slice(2)));
    const incident=Array.from({length:t.vertexCount},()=>new Set());
    faces=t.faces.map((f,i)=>{
      for(const v of f) incident[v].add(i);
      return f.slice();
    });
    // Keep one vertex per connected fan. Isolate excess sheets at branching edges.
    incident.forEach((remaining,v)=>{
      let first=true;
      while(remaining.size){
        const group=new Set([remaining.values().next().value]);
        const copy=first?v:points.length;
        if(!first){points.push(points[v].clone());if(tex) tex.push(tex[v].clone());}
        first=false;
        for(const i of group){
          remaining.delete(i);
          faces[i][t.faces[i].indexOf(v)]=copy;
          if(detached.has(i)) continue;
          for(const edge of t.faceEdges[i]){
            const e=t.edges[edge];
            if(e.a===v||e.b===v) for(const f of e.faces) if(!detached.has(f)&&remaining.has(f)) group.add(f);
          }
        }
      }
    });
  } else if(operation==='cleanup') { /* Already cleaned before topology validation. */ } else if(operation==='ring'||operation==='slide'){
    requireEdit(ids.length===1,'Select one edge.');
    faces=panelEdit(t,points,tex,edges[0],fraction,operation==='slide');
  } else if(operation==='refine'){
    requireEdit(ids.length&&ids.every(i=>t.faces[i]),'Select faces to refine.');
    const selected=new Set(ids.flatMap(i=>t.faceEdges[i]));
    requireEdit(Number.isFinite(minEdge)&&minEdge>=0,'Enter a nonnegative edge length.');
    const cuts=Array.from(selected,i=>[t.edges[i],.5]).filter(([e])=>
      points[e.a].distanceTo(points[e.b])>minEdge);
    requireEdit(cuts.length,'No edges longer than the threshold.');
    const count=t.faceCount+cuts.reduce((sum,[e])=>sum+e.faces.length,0);
    requireEdit(count<=40000&&points.length+cuts.length<=60000,'Refine a smaller area. Limit 40,000 triangles and 60,000 vertices.');
    if(mask){
      requireEdit(mask.length===points.length,'Mask size mismatch.');
      nextMask=Float32Array.from([...mask,...cuts.map(([e])=>(mask[e.a]+mask[e.b])/2)]);
    }
    faces=split(t,points,tex,cuts);
  } else if(operation==='loop') {
    requireEdit(ids.length===1 && edges[0] && [0,1,2].includes(axis),'Choose one edge and a local axis.');
    const coord=i=>points[i].getComponent(axis);
    const {a,b}=edges[0];
    requireEdit(coord(a)!==coord(b),'Choose an axis along which the selected edge changes.');
    const value=coord(a)+(coord(b)-coord(a))*fraction;
    const cuts=[];
    for(const e of t.edges) {
      const f=(value-coord(e.a))/(coord(e.b)-coord(e.a));
      if(f>0 && f<1) cuts.push([e,f]);
    }
    requireEdit(cuts.length && fraction>0 && fraction<1,'Choose a cut inside the edge.');
    faces=split(t,points,tex,cuts);
  } else if(operation==='knife') {
    requireEdit(edges.length>=2 && new Set(ids).size===ids.length &&
      edges.every((e,i)=>e && (!i||e.faces.some(f=>edges[i-1].faces.includes(f)))),
      'Each consecutive pair must share the same triangle.');
    faces=split(t,points,tex,edges.map(e=>[e,fraction]));
  } else if(operation==='fill') {
    requireEdit(ids.length===1,'Select one edge on the hole.');
    const [start]=rim(edges[0]);
    const patch=cap(t.edges.filter(e=>e.faces.length===1).map(rim),start,points);
    faces=faces.concat(patch);
  } else if(operation==='bridge') {
    requireEdit(ids.length===2,'Select two separate boundary edges.');
    const [a,b]=rim(edges[0]),[c,d]=rim(edges[1]);
    requireEdit(new Set([a,b,c,d]).size===4,'Bridge edges must not share a vertex.');
    faces=faces.concat([[a,b,c],[a,c,d]]);
  } else if(operation==='dissolve') {
    requireEdit(ids.length===1 && points[ids[0]],'Select one interior vertex.');
    const id=ids[0],pairs=[];
    faces=faces.filter(f=>{
      const i=f.indexOf(id);
      if(i<0) return true;
      pairs.push([f[(i+1)%3],f[(i+2)%3]]);
      return false;
    });
    requireEdit(pairs.length>=3,'Select an interior vertex surrounded by faces.');
    const patch=cap(pairs,pairs[0][0],points);
    requireEdit(patch.length===pairs.length-2,'Multiple vertex fans are unsupported.');
    faces=faces.concat(patch);
  } else if(operation==='normals') {
    repair(t,points);
  } else {
    const selected=selectedVerticesForComponents(t,mode,ids);
    requireEdit(selected.length && Number.isFinite(distance) && distance>0,'Select components and use a positive distance.');
    if(operation==='merge') {
      requireEdit(selected.length<=2000,'Merge at most 2,000 selected vertices at once.');
      const targets=new Map();
      for(const i of selected) {
        for(const j of selected) {
          if(j>=i) break;
          if(targets.has(j) || points[i].distanceTo(points[j])>distance) continue;
          if(tex && !tex[i].equals(tex[j])) continue;
          targets.set(i,j);
          break;
        }
      }
      requireEdit(targets.size,'No matching vertices within distance. UV seams are preserved.');
      faces=faces.map(f=>f.map(i=>targets.get(i)??i)).filter(f=>new Set(f).size===3);
    } else if(operation==='snap') {
      for(const i of selected) points[i].divideScalar(distance).round().multiplyScalar(distance);
    } else if(operation==='soft') {
      requireEdit(delta?.length===3 && delta.every(Number.isFinite),'Enter finite XYZ offsets.');
      requireEdit(selected.length*points.length<=5000000,'Reduce the proportional selection.');
      const move=new Vector3(...delta),anchors=selected.map(i=>points[i].clone());
      for(const p of points) {
        let d=distance;
        for(const a of anchors) d=Math.min(d,p.distanceTo(a));
        const w=1-d/distance;
        p.addScaledVector(move,w*w*(3-2*w));
      }
    } else throw Error('Unknown mesh tool.');
  }
  requireEdit(faces.length && faces.length<=100000,'Result must have 1–100,000 triangles.');
  const seen=new Set(),used=new Set();
  for(const f of faces) {
    const k=f.slice().sort((a,b)=>a-b).join(':');
    requireEdit(!seen.has(k),'Duplicate face. Choose a different selection.');
    seen.add(k);
    for(const i of f) used.add(i);
  }
  const remap=new Map(),xyz=[],st=[];
  points.forEach((p,i)=>{
    if(!used.has(i) && ['merge','dissolve','cleanup'].includes(operation)) return;
    remap.set(i,xyz.length/3);
    xyz.push(p.x,p.y,p.z);
    if(tex) st.push(tex[i].x,tex[i].y);
  });
  const result={positions:new Float32Array(xyz),indices:new Uint32Array(faces.flat().map(i=>remap.get(i))),
    uv:tex?new Float32Array(st):undefined};
  const topology=buildMeshTopology(result.positions,result.indices);
  requireEdit(topology.edges.every(e=>e.faces.length<=2),'Edit would create a non-manifold edge.');
  if(['merge','bridge','fill','dissolve','cleanup','separate'].includes(operation)) checkFans(topology);
  if(operation==='bridge' || operation==='fill') checkPatch(topology,points,t.faceCount);
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  for(const [i,j,k] of topology.faces) {
    a.fromArray(result.positions,i*3);
    b.fromArray(result.positions,j*3);
    c.fromArray(result.positions,k*3);
    requireEdit(b.sub(a).cross(c.sub(a)).lengthSq()>0,'Edit would collapse a triangle.');
  }
  return {...result,topology,mask:nextMask};
}
