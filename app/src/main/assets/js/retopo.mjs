import {AnimationClip,Vector3,Triangle} from '../vendor/three/build/three.module.js';

export const cages = new WeakMap();
const key = (a,b) => a<b ? a+','+b : b+','+a;
const pairs = face => face.map((a,i)=>[a,face[(i+1)%face.length]]);
const reflect = ([x,y,z]) => [-x,y,z];
const coord = p => p.map(v=>Math.round(v*1e6)).join(',');
const vector = p => new Vector3(...p);
function check(ok,message='Invalid cage data') {
  if (!ok) throw new Error(message);
}

export function inspect({points,edges,faces,bands}) {
  if (bands!==undefined) check([0,1,2].includes(bands?.axis) && Array.isArray(bands.weights) && bands.weights.length===8 &&
    bands.weights.every(w=>Number.isInteger(w)&&w>=0&&w<=3),"Invalid density bands");
  check([points,edges,faces].every(a=>Array.isArray(a)&&a.length<=10000));
  const positions = new Set();
  for (const p of points) {
    check(Array.isArray(p)&&p.length===3&&p.every(Number.isFinite));
    check(!positions.has(coord(p)),'Coincident vertices. Merge them first.');
    positions.add(coord(p));
  }
  const links = new Map(), seen = new Set(), neighbors = points.map(()=>new Set());
  const incident=points.map(()=>[]);
  let stretched=0, area=0, quads=0;
  for (const f of [...edges,...faces]) {
    check(Array.isArray(f)&&f.length>=2&&f.length<=4&&new Set(f).size===f.length &&
      f.every(i=>Number.isInteger(i)&&i>=0&&i<points.length),'Invalid or collapsed polygon');
    const id = [...f].sort().join(',');
    check(!seen.has(id),'Duplicate face or edge');
    seen.add(id);
    for (const [a,b] of f.length===2?[f]:pairs(f)) {
      neighbors[a].add(b);
      neighbors[b].add(a);
      const k=key(a,b);
      if (!links.has(k)) links.set(k,[]);
      const uses=links.get(k);
      if (f.length>2) {
        check(uses.length<2,'Non-manifold edge. Two faces already share it.');
        uses.push(f);
      }
    }
    if (f.length===2) continue;
    for(const vertex of f)incident[vertex].push(f);
    const [a,b,c,d]=f.map(i=>vector(points[i]));
    const t=new Triangle(a,b,c);
    check(t.getArea()>0,'Zero-area face');
    area+=t.getArea();
    if (d) {
      const u=new Triangle(a,c,d);
      check(t.getNormal(new Vector3()).dot(u.getNormal(new Vector3()))>0,'Folded quad. Select corners around the perimeter.');
      area+=u.getArea();
      quads++;
    }
    const lengths=pairs(f).map(([i,j])=>vector(points[i]).distanceTo(vector(points[j])));
    if (Math.max(...lengths)>4*Math.min(...lengths)) stretched++;
  }
  const boundary=new Set(), lines=[];
  let winding=0;
  for (const [id,uses] of links) {
    const [a,b]=id.split(',').map(Number);
    lines.push([a,b]);
    if (uses.length<2) { boundary.add(a); boundary.add(b); }
    else if (uses.every(f=>f[(f.indexOf(a)+1)%f.length]===b) ||
             uses.every(f=>f[(f.indexOf(b)+1)%f.length]===a)) winding++;
  }
  const poles=neighbors.filter((s,i)=>s.size && !boundary.has(i)&&s.size!==4).length;
  const asymmetric=points.filter(p=>!positions.has(coord(reflect(p)))).length;
  const pinched=[];
  for(const [vertex,list] of incident.entries()){
    if(list.length<2)continue;
    const reached=new Set([list[0]]),queue=[list[0]];
    for(let q=0;q<queue.length;q++){
      const face=queue[q],i=face.indexOf(vertex),n=face.length;
      for(const index of [(i+n-1)%n,(i+1)%n]){
        for(const other of links.get(key(vertex,face[index]))){
          if(!reached.has(other)){reached.add(other);queue.push(other);}
        }
      }
    }
    if(reached.size!==list.length)pinched.push(vertex);
  }
  return {lines,links,neighbors,stretched,quads,poles,asymmetric,winding,pinched,density:area?faces.length/area:0};
}

export function quadPanels(cage){
  const {quads,winding,pinched}=inspect(cage);
  if(!quads||quads!==cage.faces.length||winding)
    throw Error('Use consistently wound quad faces. Loose guides are excluded.');
  if(pinched.length)throw Error('Fix each pinched vertex: nearby faces must share edges, not just a corner.');
  return cage.faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]);
}

export function trace(cage,ids,mode) {
  const {links,neighbors}=inspect(cage);
  check(ids.length===2&&links.has(key(...ids)),'Pick both ends of one edge');
  const queue=[ids], visited=new Set(), result=new Set();
  for (const [a,b] of queue) {
    const k=key(a,b);
    if (visited.has(k)) continue;
    visited.add(k);
    result.add(a); result.add(b);
    const fs=links.get(k);
    if (mode==='ring') {
      for (const f of fs) if (f.length===4) queue.push(f.filter(v=>v!==a&&v!==b));
    } else {
      for (const [x,y] of [[a,b],[b,a]]) {
        const next=[...neighbors[x]].filter(i=>i!==y&&!fs.some(f=>f.includes(i)));
        if (next.length===1) queue.push([x,next[0]]);
      }
    }
  }
  return [...result];
}

export function edit(cage,action,ids,snap=p=>p) {
  const {links,neighbors}=inspect(cage);
  let {points,edges,faces}=JSON.parse(JSON.stringify(cage));
  const [a,b,c,d]=ids;
  if (action==='move') {
    check(ids.length===1,'Select one point');
    points[a]=snap(points[a]);
  } else if (action==='mirror') {
    const map=new Map(points.map((p,i)=>[coord(p),i]));
    const mirror=points.map(p=>{
      const q=reflect(p), k=coord(q);
      if (!map.has(k)) map.set(k,points.push(q)-1);
      return map.get(k);
    });
    for (const list of [edges,faces]) {
      const seen=new Set(list.map(f=>[...f].sort().join(',')));
      for (const f of [...list]) {
        const other=f.map(i=>mirror[i]).reverse();
        if (!seen.has([...other].sort().join(','))) list.push(other);
      }
    }
  } else if (action==='edge') {
    check(ids.length===2&&!links.has(key(a,b)),'Pick two unconnected points');
    edges.push(ids);
  } else if (action==='face'||action==='bridge') {
    if (action==='bridge') check(ids.length===4&&links.has(key(a,b))&&links.has(key(c,d)),'Pick two edges in perimeter order');
    check([3,4].includes(ids.length),'Pick three or four corners in order');
    faces.push(ids);
    const used=new Set(pairs(ids).map(e=>key(...e)));
    edges=edges.filter(e=>!used.has(key(...e)));
  } else if (action==='merge') {
    check(ids.length===2,'Pick two vertices. First stays in place.');
    const replace=f=>f.map(i=>i===b?a:i).map(i=>i>b?i-1:i);
    faces=faces.map(f=>{
      check(!f.includes(a)||!f.includes(b)||pairs(f).some(e=>key(...e)===key(a,b)),'Cannot merge across a face');
      return [...new Set(replace(f))];
    }).filter(f=>f.length>=3);
    edges=edges.map(replace).filter(([i,j])=>i!==j);
    points.splice(b,1);
  } else {
    const slide=action==='slide';
    if (slide) check(ids.length===3&&links.has(key(a,b))&&links.get(key(a,b)).some(f=>f.length===4&&f.includes(c)),'Pick an edge then a third corner of the adjacent quad');
    else check(['relax','wrap'].includes(action));
    for (const i of slide?[a,b]:ids.length?ids:points.keys()) {
      const targets=[...neighbors[i]].filter(j=>!slide||(![a,b].includes(j)&&links.get(key(a,b)).some(f=>f.includes(c)&&f.includes(j))));
      if (!targets.length && action!=='wrap') continue;
      const p=vector(points[i]);
      if (action!=='wrap') {
        const avg=targets.reduce((v,j)=>v.add(vector(cage.points[j])),new Vector3()).divideScalar(targets.length);
        p.lerp(avg,slide?0.25:0.35);
      }
      points[i]=snap(p.toArray());
    }
  }
  const out={...cage,points,edges,faces};
  inspect(out);
  return out;
}

export function obj(cage) {
  inspect(cage);
  return [ ...cage.points.map(p=>'v '+p.join(' ')), ...cage.edges.map(e=>'l '+e.map(i=>i+1).join(' ')),
    ...cage.faces.map(f=>'f '+f.map(i=>i+1).join(' ')),'' ].join('\n');
}


// Imported tracks are bound to node UUIDs when a scene is opened.
export function retargetCageClips(clips,bones){
  const copies=[];
  for(const clip of clips){
    const tracks=[];
    for(const track of clip.tracks){
      const name=track.name,last=name.lastIndexOf('.');
      const node=bones.get(name.slice(0,last)),property=name.slice(last+1);
      if(node&&['position','quaternion','scale'].includes(property)){
        const copy=track.clone();copy.name=node+'.'+property;tracks.push(copy);
      }
    }
    if(tracks.length)copies.push(new AnimationClip(clip.name+' · cage',clip.duration,tracks,clip.blendMode));
  }
  return copies;
}
