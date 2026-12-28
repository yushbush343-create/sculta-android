import {AnimationClip,Vector3,Triangle} from '../vendor/three/build/three.module.js';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {cutJointRings} from './joint-loops.mjs';

export const cages = new WeakMap();
const key = (a,b) => a<b ? a+','+b : b+','+a;
const pairs = face => face.map((a,i)=>[a,face[(i+1)%face.length]]);
const reverseFace = ([first,...rest]) => [first,...rest.reverse()];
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
  const windingEdges=[];
  for (const [id,uses] of links) {
    const [a,b]=id.split(',').map(Number);
    lines.push([a,b]);
    if (uses.length<2) { boundary.add(a); boundary.add(b); }
    else if (uses.every(f=>f[(f.indexOf(a)+1)%f.length]===b) ||
             uses.every(f=>f[(f.indexOf(b)+1)%f.length]===a)) windingEdges.push([a,b]);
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
  return {lines,links,neighbors,boundary,stretched,quads,poles,asymmetric,winding:windingEdges.length,windingEdges,pinched,density:area?faces.length/area:0};
}

// Pair adjacent compatible triangles; this preserves the existing positions
// and surfaces. Unlike guided projection, holes or concavities need no rays.
export function pairSourceTriangles(geometry,{keepRenderSeams=false,faceIds,materialIds,guideEdges=[],autoFlowAxis,joints=[]}={}){
  const index=geometry?.index,position=geometry?.attributes.position;
  const total=index?.count??position?.count??0;
  check(position?.itemSize===3&&total>=3&&total%3===0&&total<=30000,
    'Pairing needs a triangle mesh with up to 10,000 faces.');
  check(faceIds===undefined||faceIds instanceof Uint8Array&&faceIds.length===total/3,'Invalid source face sets.');
  check(materialIds===undefined||materialIds instanceof Uint8Array&&materialIds.length===total/3&&materialIds.every(id=>id<8),'Invalid source material groups.');
  const points=[],byPosition=new Map(),remap=new Map();
  const indices=new Uint32Array(total),sourceIndices=new Uint32Array(total);
  for(let i=0;i<total;i++){
    const id=index?index.getX(i):i;
    check(Number.isInteger(id)&&id>=0&&id<position.count,'Invalid source triangle index.');
    let next=remap.get(id);
    if(next===undefined){
      const p=[position.getX(id),position.getY(id),position.getZ(id)];
      check(p.every(Number.isFinite),'Invalid source position.');
      const code=coord(p);
      next=byPosition.get(code);
      if(next===undefined){
        check(points.length<10000,'Pairing supports at most 10,000 distinct source points.');
        next=points.push(p)-1;byPosition.set(code,next);
      }
      remap.set(id,next);
    }
    indices[i]=next;sourceIndices[i]=id;
  }
  // Guides reference actual source vertex IDs. Validate source edge membership
  // before mapping to welded topological points so seams cannot erase a guide.
  check(Array.isArray(guideEdges)&&guideEdges.length<=256,'At most 256 guide edges.');
  const rawEdges=new Set();
  for(let i=0;i<total;i+=3)for(let k=0;k<3;k++)rawEdges.add(key(sourceIndices[i+k],sourceIndices[i+(k+1)%3]));
  const guides=new Set();
  for(const edge of guideEdges){
    check(Array.isArray(edge)&&edge.length===2&&edge.every(id=>Number.isInteger(id)&&remap.has(id))&&edge[0]!==edge[1],'Invalid guide vertex IDs.');
    check(rawEdges.has(key(...edge)),'Guide must be an existing source edge.');
    const mapped=edge.map(v=>remap.get(v));
    check(mapped[0]!==mapped[1],'Guide edge collapses after source mapping.');
    guides.add(key(...mapped));
  }
  let autoFlowProtectedEdges=0;
  if(autoFlowAxis!==undefined){
    check(Number.isInteger(autoFlowAxis)&&autoFlowAxis>=0&&autoFlowAxis<3,'Invalid flow axis.');
    const topologyEdges=new Set();
    for(const edge of rawEdges){
      const [a,b]=edge.split(',').map(Number).map(i=>remap.get(i));
      if(a===b)continue;
      const id=key(a,b);if(topologyEdges.has(id))continue;topologyEdges.add(id);
      const delta=points[b].map((v,k)=>v-points[a][k]),length=Math.hypot(...delta);
      // Keep existing longitudinal and cross-sectional edges; only oblique
      // diagonals may disappear. This is for straight aligned limb/ring grids.
      const alignment=Math.abs(delta[autoFlowAxis])/length;
      if(alignment<=.08||alignment>=.995){guides.add(id);autoFlowProtectedEdges++;}
    }
  }
  const rings=joints.length?cutJointRings(points,indices,joints):null;
  const {faces,twin,next,origin}=buildSculptConnectivity(Float32Array.from(points.flat()),indices);
  const vectors=points.map(vector),candidates=[];
  const normals=faces.map(([a,b,c])=>new Triangle(vectors[a],vectors[b],vectors[c]).getNormal(new Vector3()));
  const edgeA=new Vector3(),edgeB=new Vector3(),turn=new Vector3(),normal=new Vector3();
  for(let h=0;h<twin.length;h++){
    const mate=twin[h];
    if(mate<=h)continue;
    const aFace=Math.floor(h/3),bFace=Math.floor(mate/3),dot=normals[aFace].dot(normals[bFace]);
    if(rings?.cut.has(aFace)||rings?.cut.has(bFace))continue;
    if(dot<.72||faceIds&&faceIds[aFace]!==faceIds[bFace]||materialIds&&materialIds[aFace]!==materialIds[bFace])continue;
    const a=origin[h],b=origin[next[h]],c=origin[next[next[h]]],d=origin[next[next[mate]]];
    if(guides.has(key(a,b)))continue;
    if(new Set([a,b,c,d]).size!==4)continue;
    const rawA=sourceIndices[h],rawB=sourceIndices[next[h]];
    const sharesRenderEdge=rawA===sourceIndices[next[mate]]&&rawB===sourceIndices[mate];
    if(keepRenderSeams&&!sharesRenderEdge)continue;
    const original=sharesRenderEdge?[rawA,sourceIndices[next[next[mate]]],rawB,sourceIndices[next[next[h]]]]:null;
    const corners=[a,d,b,c],p=corners.map(id=>vectors[id]);
    normal.copy(normals[aFace]).add(normals[bFace]);
    let min=Infinity,max=0,perimeter=0,convex=true;
    for(let i=0;i<4;i++){
      edgeA.subVectors(p[(i+1)%4],p[i]);edgeB.subVectors(p[(i+2)%4],p[(i+1)%4]);
      const length=edgeA.length();
      min=Math.min(min,length);max=Math.max(max,length);perimeter+=length;
      if(turn.crossVectors(edgeA,edgeB).dot(normal)<=length*edgeB.length()*1e-8){convex=false;break;}
    }
    if(!convex||max>4*min)continue;
    const diagonal=vectors[a].distanceTo(vectors[b]);
    candidates.push({aFace,bFace,corners,original,score:dot+diagonal/perimeter});
  }
  candidates.sort((a,b)=>b.score-a.score||a.aFace-b.aFace||a.bFace-b.bFace);
  const adjacent=faces.map(()=>[]),matched=Array(faces.length).fill(null);
  const other=(choice,face)=>choice.aFace===face?choice.bFace:choice.aFace;
  const assign=choice=>{matched[choice.aFace]=matched[choice.bFace]=choice;};
  for(const choice of candidates){
    const {aFace,bFace}=choice;
    adjacent[aFace].push(choice);adjacent[bFace].push(choice);
    if(!matched[aFace]&&!matched[bFace])assign(choice);
  }
  // Reclaim unmatched ends along three or five compatible edges. Each
  // triangle has at most three neighbors, so the bounded search stays linear.
  // Run short paths first; every accepted path adds exactly one more quad.
  for(const swaps of [1,2])for(let face=0;face<faces.length;face++){
    if(matched[face])continue;
    let best=null;
    const path=[],visited=[face];
    function walk(current,left,score){
      for(const choice of adjacent[current]){
        const joined=other(choice,current);
        if(visited.includes(joined))continue;
        const old=matched[joined],nextScore=score+choice.score;
        if(!left){
          if(!old&&(!best||nextScore>best.score))best={choices:[...path,choice],score:nextScore};
          continue;
        }
        if(!old)continue;
        const far=other(old,joined);
        if(visited.includes(far))continue;
        path.push(choice);visited.push(joined,far);
        walk(far,left-1,nextScore-old.score);
        path.pop();visited.length-=2;
      }
    }
    walk(face,swaps,0);
    if(best)for(const choice of best.choices)assign(choice);
  }
  const used=new Set(),selected=new Map();
  for(let face=0;face<faces.length;face++){
    const choice=matched[face];
    if(!choice)continue;
    used.add(face);
    if(choice.aFace===face)selected.set(face,choice);
  }
  const draft={points,edges:[],faces:faces.flatMap((f,i)=>selected.has(i)?[selected.get(i).corners]:used.has(i)||rings?.cut.has(i)?[]:[f])};
  if(rings){
    draft.points=[...points,...rings.points];draft.faces.push(...rings.faces);draft.jointLoops=rings.loops;
    check(draft.faces.length<=10000&&draft.points.length<=10000,'Too many faces for joint loops. Turn them off or reduce the source.');
  }
  inspect(draft);
  if(autoFlowAxis!==undefined)draft.autoFlowProtectedEdges=autoFlowProtectedEdges;
  if(!rings?.loops&&used.size===faces.length&&[...selected.values()].every(choice=>choice.original)){
    const packed=[],labels=faceIds?new Uint8Array(faces.length):null,slots=materialIds?new Uint8Array(faces.length):null;
    for(let i=0;i<faces.length;i++)if(selected.has(i)){
      const pair=selected.get(i),[a,b,c,d]=pair.original;
      const first=packed.length/3;
      if(labels){labels[first]=faceIds[pair.bFace];labels[first+1]=faceIds[pair.aFace];}
      if(slots){slots[first]=materialIds[pair.bFace];slots[first+1]=materialIds[pair.aFace];}
      packed.push(a,b,c,a,c,d);
    }
    draft.renderIndices=Uint32Array.from(packed);
    if(labels)draft.renderFaceIds=labels;
    if(slots)draft.renderMaterialIds=slots;
  }
  return draft;
}

export function quadPanels(cage){
  const {quads,winding,pinched}=inspect(cage);
  if(!quads||quads!==cage.faces.length||winding)
    throw Error('Use consistently wound quad faces. Loose guides are excluded.');
  if(pinched.length)throw Error('Fix each pinched vertex: nearby faces must share edges, not just a corner.');
  return cage.faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]);
}

// Any bounded cage: quads become two triangles, triangles stay.
export function cageTriangles(cage){
  const {winding,pinched}=inspect(cage);
  if(!cage.faces.length||winding)throw Error('Use consistently wound faces. Loose guides are excluded.');
  if(pinched.length)throw Error('Fix each pinched vertex: nearby faces must share edges, not just a corner.');
  return cage.faces.flatMap(([a,b,c,d])=>d===undefined?[a,b,c]:[a,b,c,a,c,d]);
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

// Walk the opposite edges of one strip. Splitting every crossed face in
// the same edit avoids a T-junction on the far side of a shared edge.
export function insertQuadLoop(cage,ids,fraction=.5){
  const {links,winding,pinched}=inspect(cage);
  check(ids.length===2&&links.get(key(...ids))?.length,'Pick both ends of an edge on the cage.');
  check(!winding&&!pinched.length,'Fix winding conflicts or pinched vertices before inserting a loop.');
  check(Number.isFinite(fraction)&&fraction>=.1&&fraction<=.9,'Loop placement must be between 10% and 90%.');
  const pending=[ids],directions=new Map(),split=new Map(),midpoints=new Map();
  for(let cursor=0;cursor<pending.length;cursor++){
    const [a,b]=pending[cursor],id=key(a,b);
    const ordered=directions.get(id);
    if(ordered){
      check(fraction===.5||ordered[0]===a,'This loop reverses sides. Use centered placement.');
      continue;
    }
    directions.set(id,[a,b]);
    for(const face of links.get(id)){
      check(face.length===4,'A loop cannot enter a triangle. Use a continuous quad strip.');
      const edge=pairs(face).findIndex(([u,v])=>key(u,v)===id);
      const existing=split.get(face);
      if(existing!==undefined){
        check(existing%2===edge%2,'This loop crosses itself. Try another strip.');
        continue;
      }
      check(split.size<512,'This strip exceeds the 512-quad loop limit.');
      split.set(face,edge);
      const opposite=[face[(edge+3)%4],face[(edge+2)%4]];
      pending.push(face[edge]===a?opposite:opposite.reverse());
    }
  }
  const points=cage.points.slice(),mid=(a,b)=>{
    const id=key(a,b),saved=midpoints.get(id);
    if(saved!==undefined)return saved;
    const [u,v]=directions.get(id),p=points[u],q=points[v],next=points.length;
    points.push(p.map((value,k)=>fraction===.5?(value+q[k])*.5:value+(q[k]-value)*fraction));
    midpoints.set(id,next);return next;
  };
  const faces=cage.faces.flatMap(face=>{
    const i=split.get(face);
    if(i===undefined)return [face];
    const [a,b,c,d]=[0,1,2,3].map(k=>face[(i+k)%4]);
    const first=mid(a,b),second=mid(c,d);
    return [[a,first,second,d],[first,b,c,second]];
  });
  const edges=cage.edges.flatMap(([a,b])=>{
    const m=midpoints.get(key(a,b));
    return m===undefined?[[a,b]]:[[a,m],[m,b]];
  });
  const result={...cage,points,edges,faces},validated=inspect(result);
  check(!validated.winding&&!validated.pinched.length,'This split would leave a pinched or reversed cage.');
  return result;
}

function orientBridge(faces,links){
  let reverse;
  for(const face of faces)for(const [x,y] of pairs(face)){
    const uses=links.get(key(x,y));
    check((uses?.length??0)<2,'Bridge needs boundary edges; two faces already share an edge.');
    if(!uses?.length)continue;
    const neighbor=uses[0],same=neighbor[(neighbor.indexOf(x)+1)%neighbor.length]===y;
    check(reverse===undefined||reverse===same,'Bridge winding conflicts. Reverse one neighboring face first.');
    reverse=same;
  }
  // Keep each first corner and its original diagonal when reversing the strip.
  return reverse?faces.map(reverseFace):faces;
}

function repairIslandFaces(cage,links,seed){
  const faceIndex=new Map(cage.faces.map((face,i)=>[face,i]));
  const flip=new Int8Array(cage.faces.length).fill(-1),queue=[seed];
  flip[seed]=0;
  for(let q=0;q<queue.length;q++){
    const i=queue[q],face=cage.faces[i];
    for(const [a,b] of pairs(face)){
      const next=links.get(key(a,b)).find(other=>other!==face);
      if(!next)continue;
      const j=faceIndex.get(next),same=next[(next.indexOf(a)+1)%next.length]===b;
      const required=flip[i]^Number(same);
      if(flip[j]<0){flip[j]=required;queue.push(j);}
      else check(flip[j]===required,'Cannot make the winding consistent on this cage island.');
    }
  }
  check(flip.includes(1),'This cage island is already consistently wound.');
  return flip;
}

function checkCageMotion(before,after,faces){
  const triangle=new Triangle(),n=new Vector3(),m=new Vector3();
  const normal=(points,a,b,c,out)=>{
    triangle.a.fromArray(points[a]);triangle.b.fromArray(points[b]);triangle.c.fromArray(points[c]);
    return triangle.getNormal(out);
  };
  for(const face of faces){
    if(!face.some(i=>after[i].some((v,k)=>v!==before[i][k])))continue;
    const [a,b,c,d]=face;
    check(normal(before,a,b,c,n).dot(normal(after,a,b,c,m))>0&&
      (d===undefined||normal(before,a,c,d,n).dot(normal(after,a,c,d,m))>0),
      'This change would flip a cage face. Try a smaller move.');
  }
}

export function edit(cage,action,ids,snap=p=>p,{pinBoundary=false,passes=1}={}) {
  if(action==='relax')check(Number.isInteger(passes)&&passes>=1&&passes<=5,'Choose one to five Relax passes.');
  const {links,neighbors,boundary}=inspect(cage);
  let {points,edges,faces}=JSON.parse(JSON.stringify(cage));
  const [a,b,c,d]=ids;
  if(action==='reverse-face'||action==='repair-winding'){
    const selected=new Set(ids);
    const face=faces.findIndex(face=>face.length===ids.length&&face.every(i=>selected.has(i)));
    check((ids.length===3||ids.length===4)&&selected.size===ids.length&&face>=0,
      'Select the corners of one existing face.');
    if(action==='reverse-face')faces[face]=reverseFace(faces[face]);
    else{
      const flip=repairIslandFaces(cage,links,face);
      faces=faces.map((corners,i)=>flip[i]===1?reverseFace(corners):corners);
    }
  } else if (action==='move') {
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
  } else if (['face','bridge','bridge-rows'].includes(action)) {
    let added;
    if(action==='bridge-rows'){
      const n=ids.length/2;
      check(Number.isInteger(n)&&n>=3&&n<=32&&new Set(ids).size===ids.length,
        'Select two rows of 3–32 points in the same direction.');
      added=[];
      for(let i=0;i<n-1;i++){
        const a=ids[i],b=ids[i+1],c=ids[n+i+1],d=ids[n+i];
        check(links.has(key(a,b))&&links.has(key(c,d)),'Both rows must follow existing cage edges.');
        added.push([a,b,c,d]);
      }
    }else{
      check([3,4].includes(ids.length),'Pick three or four corners in order');
      if(action==='bridge')check(ids.length===4&&new Set(ids).size===4&&links.has(key(a,b))&&links.has(key(c,d)),
        'Pick two separate edges in perimeter order.');
      added=[ids];
    }
    if(action!=='face')added=orientBridge(added,links);
    faces.push(...added);
    const used=new Set(added.flatMap(face=>pairs(face).map(e=>key(...e))));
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
    for(let pass=0;pass<(action==='relax'?passes:1);pass++){
      const next=points.slice(),previous=pass===0?cage.points:points;
      for (const i of slide?[a,b]:ids.length?ids:points.keys()) {
        if(action==='relax'&&pinBoundary&&boundary.has(i))continue;
        const targets=[...neighbors[i]].filter(j=>!slide||(![a,b].includes(j)&&links.get(key(a,b)).some(f=>f.includes(c)&&f.includes(j))));
        if (!targets.length && action!=='wrap') continue;
        const p=vector(points[i]);
        if (action!=='wrap') {
          const avg=targets.reduce((v,j)=>v.add(vector(previous[j])),new Vector3()).divideScalar(targets.length);
          p.lerp(avg,slide?0.25:0.35);
        }
        next[i]=snap(p.toArray());
      }
      if(action==='relax'&&passes>1){
        if(!next.some((p,i)=>p!==points[i]&&p.some((v,k)=>v!==points[i][k])))break;
        inspect({...cage,points:next,edges,faces});
        checkCageMotion(points,next,faces);
      }
      points=next;
    }
  }
  const out={...cage,points,edges,faces};
  inspect(out);
  if(action==='relax'&&pinBoundary)check(points.some((p,i)=>p.some((v,k)=>v!==cage.points[i][k])),
    'No unpinned points moved. Select an interior point or unpin the border.');
  if(['move','slide','relax','wrap'].includes(action)&&(action!=='relax'||passes===1))checkCageMotion(cage.points,points,faces);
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
