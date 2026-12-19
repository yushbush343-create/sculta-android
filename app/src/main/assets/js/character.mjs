import * as T from '../vendor/three/build/three.module.js';
import {createRig} from './rigging-core.mjs';

export function template(kind,box) {
  const quad=kind==='quad', points=new Map(), bones=[];
  const add=(id,parentId,x,y,z=0)=>{
    const p=box.getCenter(new T.Vector3());
    const size=box.getSize(new T.Vector3());
    p.add(new T.Vector3(x,y-.5,z).multiply(size));
    points.set(id,p);
    bones.push({id,name:id,parentId,position:p.clone().sub(points.get(parentId)||new T.Vector3()).toArray()});
  };
  add('hips',null,0,quad ? 0.58:.5,quad?-.28:0);
  add('spine','hips',0,.65);
  add('chest','spine',0,quad ? 0.65:.79,quad ? 0.25:0);
  add('neck','chest',0,quad ? 0.77:.86,quad ? 0.34:0);
  add('head','neck',0,.93,quad ? 0.41:0);
  add('jaw','head',0,quad ? 0.83:.89,quad ? 0.48:.14);
  if(quad) {
    add('tail','hips',0,.64,-.38);
    add('tip','tail',0,.73,-.48);
  }
  for(const sign of [1,-1]) {
    const s=sign===1?'.L':'.R';
    add('shoulder'+s,'chest',sign*(quad ? 0.27:.17),quad ? 0.57:.79,quad ? 0.25:0);
    add('elbow'+s,'shoulder'+s,sign*(quad ? 0.27:.32),quad ? 0.32:.79,quad ? 0.20:0);
    add('hand'+s,'elbow'+s,sign*(quad ? 0.27:.46),quad ? 0.07:.79,quad ? 0.27:0);
    add('hip'+s,'hips',sign*(quad ? 0.27:.1),.48,quad?-.27:0);
    add('knee'+s,'hip'+s,sign*(quad ? 0.27:.1),.26,quad?-.19:.04);
    add('foot'+s,'knee'+s,sign*(quad ? 0.27:.1),.05,quad?-.28:.04);
  }
  return createRig(bones);
}

export function autoWeights(position,rig) {
  const points=new Map(),p=new T.Vector3();
  for(const b of rig.bones) points.set(b.id,new T.Vector3(...b.restTransform.position).add(points.get(b.parentId)||new T.Vector3()));
  return Array.from({length:position.count},(_,i)=>{
    p.fromBufferAttribute(position,i);
    return rig.bones.map(b=>({boneId:b.id,weight:1/(1e-10+p.distanceToSquared(points.get(b.id)))**2}))
      .sort((a,b)=>b.weight-a.weight).slice(0,4);
  });
}

export function weightForBone(g,i,bone) {
  const {skinWeight:w,skinIndex:j}=g.attributes;
  let total=0;
  for(let k=0;k<4;k++) if(j.getComponent(i,k)===bone) total+=w.getComponent(i,k);
  return total;
}

export function read(g,i) {
  const {skinWeight:w,skinIndex:j}=g.attributes, row=new Map();
  for(let k=0;k<4;k++) {
    const weight=w.getComponent(i,k),bone=j.getComponent(i,k);
    if(weight>0) row.set(bone,(row.get(bone)||0)+weight);
  }
  return row;
}

export function write(g,i,row,limit=4) {
  const sorted=[...row].filter(([,w])=>w>0).sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,limit);
  const sum=sorted.reduce((n,p)=>n+p[1],0);
  if(!sum) return false;
  const {skinWeight:w,skinIndex:j}=g.attributes;
  let changed=false;
  for(let k=0;k<4;k++) {
    const prevBone=j.getComponent(i,k),prevWeight=w.getComponent(i,k);
    j.setComponent(i,k,sorted[k]?.[0]??0);
    w.setComponent(i,k,(sorted[k]?.[1]??0)/sum);
    changed ||= prevBone!==j.getComponent(i,k) || prevWeight!==w.getComponent(i,k);
  }
  return changed;
}

function skinNeighbors(g) {
  const idx=g.index,p=g.attributes.position,neighbors=new Map();
  for(let k=0;k+2<(idx?.count??p.count);k+=3) {
    const tri=idx?[idx.getX(k),idx.getX(k+1),idx.getX(k+2)]:[k,k+1,k+2];
    for(const i of tri) {
      if(!neighbors.has(i)) neighbors.set(i,new Set());
      for(const j of tri) neighbors.get(i).add(j);
    }
  }
  return neighbors;
}

// The rigged topology cannot change during a paint session.
export function createWeightBrush(g) {
  let neighbors;
  return (bone,center,radius,strength,mode,limit,fallback)=>
    paint(g,bone,center,radius,strength,mode,limit,fallback,
      mode==='smooth'?(neighbors??=skinNeighbors(g)):undefined);
}

export function paint(g,bone,center,radius,strength,mode,limit=4,fallback=0,neighbors) {
  const p=g.attributes.position,temp=new T.Vector3(),changes=new Map(),radius2=radius*radius;
  if(mode==='smooth') neighbors??=skinNeighbors(g);
  for(let i=0;i<p.count;i++) {
    const distance2=temp.fromBufferAttribute(p,i).distanceToSquared(center);
    if(distance2>=radius2) continue;
    const falloff=1-Math.sqrt(distance2)/radius;
    const amount=mode==='replace'?falloff:strength*falloff;
    if(amount<=0) continue;
    const row=read(g,i),old=row.get(bone)||0;
    let target=mode==='add'?1:mode==='replace'?strength:0;
    if(mode==='smooth') {
      const ns=neighbors.get(i);
      target=old;
      if(ns?.size) {
        let sum=0;
        for(const j of ns) sum+=weightForBone(g,j,bone);
        target=sum/ns.size;
      }
    }
    const value=T.MathUtils.lerp(old,target,amount);
    if(value===old) continue;
    row.delete(bone);
    if(!row.size && value<1) {
      if(fallback<0 || fallback===bone) continue;
      row.set(fallback,1);
    }
    const rest=[...row].sort((a,b)=>b[1]-a[1]).slice(0,Math.max(1,limit-(value>0?1:0)));
    const sum=rest.reduce((n,p)=>n+p[1],0);
    changes.set(i,new Map([[bone,value],...rest.map(([id,w])=>[id,w*(1-value)/sum])]));
  }
  let count=0;
  for(const [i,row] of changes) if(write(g,i,row,limit)) count++;
  return count;
}

export function mirror(g,ids) {
  const p=g.attributes.position, sources=new Map(),key=(x,y,z)=>[x,y,z].map(v=>Math.round(v*1e5)).join(',');
  const partners=ids.map(id=>ids.indexOf(id.replace(/\.[LR]$/,s=>s==='.L'?'.R':'.L')));
  for(let i=0;i<p.count;i++) if(p.getX(i)>0) sources.set(key(-p.getX(i),p.getY(i),p.getZ(i)),i);
  let matched=0,missing=0;
  for(let i=0;i<p.count;i++) if(p.getX(i)<0) {
    const j=sources.get(key(p.getX(i),p.getY(i),p.getZ(i)));
    if(j===undefined) { missing++; continue; }
    write(g,i,new Map([...read(g,j)].map(([b,w])=>[partners[b]>=0?partners[b]:b,w])));
    matched++;
  }
  return {matched,missing};
}

export function diagnose(g,ids) {
  const counts=ids.map(()=>0);
  let invalid=0;
  for(let i=0;i<g.attributes.position.count;i++) {
    let sum=0;
    for(const [id,w] of read(g,i)) {
      if(id>=ids.length) sum=NaN;
      else { sum+=w; counts[id]++; }
    }
    if(!(Math.abs(sum-1)<.0001)) invalid++;
  }
  return {invalid,counts};
}

// Local bind-space diagnostics; the bind floor is not a world collision plane.
const finitePositions=values=>(values instanceof Float32Array||values instanceof Float64Array)&&values.every(Number.isFinite);
const distance2=(p,a,b)=>(p[3*a]-p[3*b])**2+(p[3*a+1]-p[3*b+1])**2+(p[3*a+2]-p[3*b+2])**2;
function area2(p,a,b,c){
  const x=p[3*b]-p[3*a],y=p[3*b+1]-p[3*a+1],z=p[3*b+2]-p[3*a+2];
  const u=p[3*c]-p[3*a],v=p[3*c+1]-p[3*a+1],w=p[3*c+2]-p[3*a+2];
  return (y*w-z*v)**2+(z*u-x*w)**2+(x*v-y*u)**2;
}

export function preparePoseGeometry(rest,indices){
  if(!finitePositions(rest)||!rest.length||rest.length%3||
     !Number.isInteger(indices?.length)||indices.length%3)
    throw Error('Invalid pose geometry.');
  const count=rest.length/3,length=rest.length,seen=new Set();
  const faces=new Uint32Array(indices.length),areas=new Float64Array(indices.length/3);
  const from=new Uint32Array(indices.length),to=new Uint32Array(indices.length),lengths=new Float64Array(indices.length);
  let edgeCount=0,restFloor=Infinity;
  for(let i=1;i<length;i+=3)restFloor=Math.min(restFloor,rest[i]);
  function edge(a,b){
    const lo=Math.min(a,b),hi=Math.max(a,b),key=Number.isSafeInteger(count*count)?lo*count+hi:lo+':'+hi;
    if(seen.has(key))return;
    seen.add(key);
    const base=distance2(rest,a,b);
    if(!(base>0))return;
    from[edgeCount]=a;to[edgeCount]=b;lengths[edgeCount++]=base;
  }
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    if(![a,b,c].every(v=>Number.isInteger(v)&&v>=0&&v<count))throw Error('Invalid pose triangle index.');
    faces[i]=a;faces[i+1]=b;faces[i+2]=c;
    edge(a,b);edge(b,c);edge(c,a);
    areas[i/3]=area2(rest,a,b,c);
  }
  const flags=new Uint8Array(count);
  return posed=>{
    if(!finitePositions(posed)||posed.length!==length)throw Error('Invalid pose geometry.');
    flags.fill(0);
    let poseFloor=Infinity,collapsedFaces=0,compressedFaces=0,stretchedEdges=0,compressedEdges=0;
    for(let i=1;i<length;i+=3)poseFloor=Math.min(poseFloor,posed[i]);
    for(let i=0;i<edgeCount;i++){
      const a=from[i],b=to[i],base=lengths[i],current=distance2(posed,a,b);
      if(current>base*4){stretchedEdges++;flags[a]=flags[b]=1;}
      else if(current<base/16){compressedEdges++;flags[a]=flags[b]=1;}
    }
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i],b=faces[i+1],c=faces[i+2],base=areas[i/3];
      if(!(base>0))continue;
      const now=area2(posed,a,b,c);
      if(now<base*.0025){collapsedFaces++;flags[a]=flags[b]=flags[c]=1;}
      else if(now<base*.1225){compressedFaces++;flags[a]=flags[b]=flags[c]=1;}
    }
    const riskVertices=[];
    for(let i=0;i<count;i++)if(flags[i])riskVertices.push(i);
    return {floorDrop:Math.max(0,restFloor-poseFloor),collapsedFaces,compressedFaces,stretchedEdges,compressedEdges,riskVertices};
  };
}
export function measurePoseGeometry(rest,posed,indices){
  return preparePoseGeometry(rest,indices)(posed);
}
