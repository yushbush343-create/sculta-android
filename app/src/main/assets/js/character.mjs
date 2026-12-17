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

export function read(g,i) {
  const {skinWeight:w,skinIndex:j}=g.attributes, row=new Map();
  for(let k=i*4;k<i*4+4;k++) if(w.array[k]>0) row.set(j.array[k],w.array[k]);
  return row;
}

export function write(g,i,row,limit=4) {
  const sorted=[...row].filter(([,w])=>w>0).sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,limit);
  const sum=sorted.reduce((n,p)=>n+p[1],0);
  if(!sum) return;
  for(let k=0;k<4;k++) {
    g.attributes.skinIndex.array[i*4+k]=sorted[k]?.[0]??0;
    g.attributes.skinWeight.array[i*4+k]=(sorted[k]?.[1]??0)/sum;
  }
}

export function paint(g,bone,center,radius,strength,mode,limit=4,fallback=0) {
  const p=g.attributes.position,temp=new T.Vector3(),changes=new Map();
  const neighbors=new Map();
  if(mode==='smooth') {
    const idx=g.index?.array;
    for(let k=0;k<(idx?.length??p.count);k+=3) {
      const tri=[0,1,2].map(j=>idx?idx[k+j]:k+j);
      for(const i of tri) {
        if(!neighbors.has(i)) neighbors.set(i,new Set());
        for(const j of tri) neighbors.get(i).add(j);
      }
    }
  }
  for(let i=0;i<p.count;i++) {
    const falloff=1-temp.fromBufferAttribute(p,i).distanceTo(center)/radius;
    const amount=mode==='replace'?falloff:strength*falloff;
    if(amount<=0) continue;
    const row=read(g,i),old=row.get(bone)||0;
    let target=mode==='add'?1:mode==='replace'?strength:0;
    if(mode==='smooth') {
      const ns=[...(neighbors.get(i)||[i])];
      target=ns.reduce((n,j)=>n+(read(g,j).get(bone)||0),0)/ns.length;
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
  for(const [i,row] of changes) write(g,i,row,limit);
  return changes.size;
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
