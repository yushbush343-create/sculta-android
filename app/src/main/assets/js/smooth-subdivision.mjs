// Catmull-Clark subdivision (Catmull and Clark, 1978) with the crease rules of Hoppe et al. (1994).
import {Vector3} from '../vendor/three/build/three.core.js';

const pair=(a,b)=>a<b?a+':'+b:b+':'+a;
const normalOf=(a,b,c)=>b.clone().sub(a).cross(c.clone().sub(a)).normalize();

// Triangles hide the quads a shape was made from, and quads round off far more evenly.
function toPolygons(topology,at) {
  const {faces}=topology,normals=faces.map(f=>normalOf(...f.map(at))),owners=new Map(),pairs=[];
  faces.forEach((f,i)=>f.forEach((a,k)=>{
    const key=pair(a,f[(k+1)%3]),list=owners.get(key);
    if(list) list.push([i,k]); else owners.set(key,[[i,k]]);
  }));
  for(const list of owners.values()) {
    if(list.length!==2) continue;
    const [[i,k],[j,l]]=list;
    if(normals[i].dot(normals[j])<.9) continue;
    const f=faces[i],quad=[f[(k+1)%3],f[(k+2)%3],f[k],faces[j][(l+2)%3]];
    let worst=0;
    for(let c=0;c<4;c++) {
      const v=at(quad[c]),x=at(quad[(c+3)%4]).clone().sub(v).normalize(),y=at(quad[(c+1)%4]).clone().sub(v).normalize();
      worst=Math.max(worst,Math.abs(x.dot(y)));
    }
    if(worst<.8) pairs.push({i,j,quad,score:worst+4*(1-normals[i].dot(normals[j]))});
  }
  pairs.sort((a,b)=>a.score-b.score);
  const used=new Set(),polygons=[];
  for(const {i,j,quad} of pairs) if(!used.has(i)&&!used.has(j)) { used.add(i).add(j); polygons.push(quad); }
  faces.forEach((f,i)=>{ if(!used.has(i)) polygons.push([...f]); });
  return polygons;
}

export function smoothSubdivide(mesh,m,{adjacency,output,budget}) {
  let {points,ids,topology}=adjacency(mesh);
  let uv=mesh.uv&&Array.from(mesh.uv),polygons=toPolygons(topology,i=>points[ids[i]]);
  const limit=Math.cos(m.sharp*Math.PI/180);
  let creases=null;
  for(let level=0;level<m.levels;level++) {
    const corners=polygons.reduce((n,f)=>n+f.length,0);
    budget(corners,corners*2);
    const centres=polygons.map(f=>f.reduce((s,i)=>s.add(points[ids[i]]),new Vector3()).divideScalar(f.length));
    const edges=new Map();
    polygons.forEach((f,i)=>f.forEach((v,k)=>{
      const a=ids[v],b=ids[f[(k+1)%f.length]],key=pair(a,b);
      if(!edges.has(key)) edges.set(key,{a,b,faces:[]});
      edges.get(key).faces.push(i);
    }));
    const normals=creases?null:polygons.map(f=>normalOf(...f.slice(0,3).map(i=>points[ids[i]])));
    const around=points.map(()=>({faces:new Vector3(),count:0,middles:new Vector3(),edges:0,creased:[]}));
    polygons.forEach((f,i)=>f.forEach(v=>{ const p=around[ids[v]]; p.faces.add(centres[i]); p.count++; }));
    const next=[],nextCreases=new Set(),first=points.length;
    let index=0;
    for(const [key,e] of edges) {
      const a=points[e.a],b=points[e.b],middle=a.clone().add(b).multiplyScalar(.5);
      e.sharp=e.faces.length!==2||(creases?creases.has(key):m.sharp<180&&normals[e.faces[0]].dot(normals[e.faces[1]])<limit);
      e.point=first+index++;
      for(const [p,other] of [[around[e.a],b],[around[e.b],a]]) { p.middles.add(middle); p.edges++; if(e.sharp) p.creased.push(other); }
      if(e.sharp) { nextCreases.add(pair(e.a,e.point)); nextCreases.add(pair(e.b,e.point)); next.push(middle); }
      else next.push(middle.multiplyScalar(2).add(centres[e.faces[0]]).add(centres[e.faces[1]]).multiplyScalar(.25));
    }
    const moved=points.map((v,i)=>{
      const p=around[i],n=p.count;
      if(!n||p.creased.length>2) return v;
      if(p.creased.length===2) return v.clone().multiplyScalar(6).add(p.creased[0]).add(p.creased[1]).multiplyScalar(1/8);
      return p.faces.divideScalar(n).addScaledVector(p.middles.divideScalar(p.edges),2).addScaledVector(v,n-3).divideScalar(n);
    });
    // Vertices can share a point across a UV seam, so split points are looked up by vertex.
    const newIds=ids.slice(),split=new Map(),quads=[];
    const add=(point,from)=>{
      newIds.push(point);
      if(uv) for(let k=0;k<2;k++) uv.push(from.reduce((s,i)=>s+uv[2*i+k],0)/from.length);
      return newIds.length-1;
    };
    polygons.forEach((f,i)=>{
      const centre=add(first+edges.size+i,f),sides=f.map((v,k)=>{
        const w=f[(k+1)%f.length],key=pair(v,w);
        if(!split.has(key)) split.set(key,add(edges.get(pair(ids[v],ids[w])).point,[v,w]));
        return split.get(key);
      });
      f.forEach((v,k)=>quads.push([v,sides[k],centre,sides[(k+f.length-1)%f.length]]));
    });
    points=[...moved,...next,...centres]; ids=newIds; polygons=quads; creases=nextCreases;
  }
  const at=i=>points[ids[i]],indices=[];
  for(const [a,b,c,d] of polygons) {
    if(d===undefined) indices.push(a,b,c);
    else if(at(a).distanceToSquared(at(c))<=at(b).distanceToSquared(at(d))) indices.push(a,b,c,a,c,d);
    else indices.push(a,b,d,b,c,d);
  }
  return output(ids.flatMap(i=>points[i].toArray()),indices,uv);
}
