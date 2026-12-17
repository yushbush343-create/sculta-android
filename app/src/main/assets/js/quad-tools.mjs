// Consecutive, oppositely wound triangles sharing a diagonal form one panel.
// Preserve that ordering when splitting, so indexed GLB round trips need no sidecar.
const key=(a,b)=>a<b?a+':'+b:b+':'+a;
export function panelEdit(topology,points,tex,edge,fraction,slide){
  if(!edge || !(fraction>0&&fraction<1)) throw Error('Pick one edge and a percentage inside it.');
  const panels=[],adjacent=new Map();
  const normal=(a,b,c)=>points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a]));
  for(let i=0;i<topology.faces.length;i+=2){
    const f=topology.faces[i],g=topology.faces[i+1];
    const j=f.findIndex(v=>!g?.includes(v));
    if(!g||j<0) throw Error('Use a mesh of consecutive triangle pairs.');
    const [a,b,c]=[f[(j+2)%3],f[j],f[(j+1)%3]];
    const k=g.indexOf(a),d=g[(k+2)%3];
    if(k<0||g[(k+1)%3]!==c||d===b||normal(a,b,c).dot(normal(a,c,d))<=0)
      throw Error('Expected matching triangle pairs. Try a generated quad cage.');
    const q=[a,b,c,d];
    panels.push(q);
    for(let n=0;n<4;n++){
      const id=key(q[n],q[(n+1)%4]);
      if(!adjacent.has(id)) adjacent.set(id,[]);
      adjacent.get(id).push(q);
    }
  }
  const start=key(edge.a,edge.b);
  if(!adjacent.has(start)) throw Error('Pick a panel boundary, not a diagonal.');
  const oriented=(q,id)=>{
    const n=q.findIndex((v,i)=>key(v,q[(i+1)%4])===id);
    return q.slice(n).concat(q.slice(0,n));
  };
  if(slide){
    const [a,b,c,d]=oriented(adjacent.get(start)[0],start);
    const before=topology.faces.map(f=>normal(...f));
    points[a].lerp(points[d],fraction);
    points[b].lerp(points[c],fraction);
    if(tex){tex[a].lerp(tex[d],fraction);tex[b].lerp(tex[c],fraction);}
    if(topology.faces.some((f,i)=>normal(...f).dot(before[i])<=0)) throw Error('Slide would invert a face.');
    return topology.faces;
  }
  const cuts=new Map(),visited=new Map();
  function cut(a,b,t){
    const id=key(a,b);
    if(cuts.has(id)){
      const other=cuts.get(id);
      if(Math.abs((other.a===a?other.t:1-other.t)-t)>1e-6) throw Error('Twisted loop. Use 50%.');
      return;
    }
    cuts.set(id,{a,t,index:points.length});
    points.push(points[a].clone().lerp(points[b],t));
    if(tex) tex.push(tex[a].clone().lerp(tex[b],t));
  }
  cut(edge.a,edge.b,fraction);
  for(const [id,entry] of cuts){
    for(const q of adjacent.get(id)){
      const [a,b,c,d]=oriented(q,id);
      const opposite=key(c,d);
      if(visited.has(q)){
        if(!visited.get(q).includes(id)) throw Error('Loop crosses itself.');
        continue;
      }
      visited.set(q,[id,opposite]);
      cut(d,c,entry.a===a?entry.t:1-entry.t);
    }
  }
  const result=[];
  const add=(a,b,c,d)=>result.push([a,b,c],[a,c,d]);
  for(const q of panels){
    if(!visited.has(q)){add(...q);continue;}
    const [id,opposite]=visited.get(q);
    const [a,b,c,d]=oriented(q,id);
    const m=cuts.get(id).index,n=cuts.get(opposite).index;
    add(a,m,n,d);
    add(m,b,c,n);
  }
  return result;
}
