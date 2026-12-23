import * as T from '../vendor/three/build/three.module.js';
import {bytesToBase64,base64ToBytes} from './core.mjs';

// Face IDs follow the original triangle order. Zero is unassigned.
export const regions = new WeakMap();
const previews = new WeakMap();

export function containsPoint(shape,points,x,y) {
  if (shape==='box') {
    const [a,b]=points;
    return (x-a[0])*(x-b[0])<=0 && (y-a[1])*(y-b[1])<=0;
  }
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const [ax,ay]=points[i], [bx,by]=points[j];
    if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
  }
  return inside;
}

export function filterMask(g,mask,operation) {
  const locks=lockedVertices(g);
  const next=mask.slice();
  if (operation==='clear' || operation==='invert') {
    return next.map((weight,i)=>locks?.[i] ? weight : operation==='clear' ? 0 : 1-weight);
  }
  const neighbors=Array.from(mask,()=>new Set());
  const t=g.index.array;
  for(let i=0;i<t.length;i++) {
    const a=t[i], b=t[i%3===2?i-2:i+1];
    if (locks?.[a] || locks?.[b]) continue;
    neighbors[a].add(b);
    neighbors[b].add(a);
  }
  for(let i=0;i<mask.length;i++) {
    const ring=neighbors[i];
    if(!ring.size) continue;
    let total=mask[i];
    for(const j of ring) {
      total+=mask[j];
      if(operation==='grow') next[i]=Math.max(next[i],mask[j]);
      if(operation==='shrink') next[i]=Math.min(next[i],mask[j]);
    }
    const mean=total/(ring.size+1);
    if(operation==='blur') next[i]=mean;
    if(operation==='sharpen') next[i]=Math.min(1,Math.max(0,2*mask[i]-mean));
  }
  return next;
}

export function saveRegions(g) {
  const s=regions.get(g);
  if(!s) return;
  return {version:1,ids:bytesToBase64(s.ids),selected:s.selected,hidden:[...s.hidden],only:s.only};
}

// History lives in this editor session. Share immutable face labels across
// visibility/selection edits; project serialization still uses saveRegions.
export function captureRegionHistory(g){
  const state=regions.get(g);
  if(!state)return;
  return {ids:state.ids,selected:state.selected,hidden:new Set(state.hidden),only:state.only};
}
export function restoreRegionHistory(g,state){
  if(!state)return clearRegions(g);
  if(!(state.ids instanceof Uint8Array)||state.ids.length!==g.index?.count/3||
     !state.ids.includes(state.selected))throw Error('Face set history no longer matches this topology.');
  clearRegions(g);
  regions.set(g,{...state,hidden:new Set(state.hidden)});
}

export function clearRegions(g) {
  const preview=previews.get(g);
  if(preview) {
    // The preview owns its indices, not the source vertex buffers. Don't
    // force those shared attributes to be uploaded again on every selection.
    for(const cached of [preview.surface,preview.highlight.geometry])if(cached){
      for(const name of Object.keys(cached.attributes))cached.deleteAttribute(name);
      cached.dispose();
    }
    preview.highlight.material.dispose();
    previews.delete(g);
  }
  regions.delete(g);
}

export function restoreRegions(g,data) {
  if(!data) return clearRegions(g);
  if(data.version!==1 || !g.index || typeof data.ids!=='string' ||
      data.ids.length!==4*Math.ceil(g.index.count/9) || !Array.isArray(data.hidden) ||
      data.hidden.length>256 || typeof data.only!=='boolean') throw Error('Invalid face set data.');
  const ids=base64ToBytes(data.ids);
  const available=new Set(ids);
  if(ids.length!==g.index.count/3 || !available.has(data.selected) ||
     !data.hidden.every(id=>available.has(id))) throw Error('Inconsistent face sets.');
  clearRegions(g);
  regions.set(g,{ids,selected:data.selected,hidden:new Set(data.hidden),only:data.only});
}

export function faceAllowed(s,i) {
  return !s || (!s.hidden.has(s.ids[i]) && (!s.only || s.selected===s.ids[i]));
}

// GLB can split one geometric point across normal, material or UV seams.
// Apply the strongest protection at that point to all its indexed copies.
export function bindSeams(position,protection) {
  const first=new Map(), copies=[];
  for(let i=0;i<position.count;i++) {
    const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
    const id=first.get(key);
    if(id===undefined) first.set(key,i);
    else {
      protection[id]=Math.max(protection[id],protection[i]);
      copies.push(id,i);
    }
  }
  for(let i=0;i<copies.length;i+=2) protection[copies[i+1]]=protection[copies[i]];
  return protection;
}

export function lockedVertices(g) {
  const s=regions.get(g);
  if(!s || (!s.hidden.size && !s.only)) return null;
  if(!s.locked) {
    s.locked=new Uint8Array(g.attributes.position.count);
    // Freeze shared boundaries so a stroke cannot deform a hidden neighbor.
    g.index.array.forEach((id,i)=>{ if(!faceAllowed(s,Math.floor(i/3))) s.locked[id]=1; });
    bindSeams(g.attributes.position,s.locked);
  }
  return s.locked;
}

export function changeRegion(g,operation,mask,value) {
  if(!g?.index) throw Error('Select an indexed mesh.');
  if(operation==='remove') return clearRegions(g);
  const old=regions.get(g);
  if(!old && operation!=='create') throw Error('Create a face set first.');
  const ids=old?(operation==='create'?old.ids.slice():old.ids):new Uint8Array(g.index.count/3);
  let selected=old?.selected, only=old?.only || false;
  const hidden=new Set(old?.hidden);
  if(operation==='create') {
    if(!mask) throw Error('Paint a mask first.');
    const available=new Set(ids);
    selected=1;
    while(available.has(selected)) selected++;
    if(selected>255) throw Error('Face set limit reached.');
    const t=g.index.array;
    for(let i=0;i<ids.length;i++) {
      if(faceAllowed(old,i) && mask[t[3*i]]+mask[t[3*i+1]]+mask[t[3*i+2]]>=1.5) ids[i]=selected;
    }
    if(!ids.includes(selected)) throw Error('Paint at least half a triangle on average.');
    only=false;
  } else if(operation==='select') {
    if(!ids.includes(value)) throw Error('Unknown face set.');
    selected=value;
    hidden.delete(selected);
  } else if(operation==='isolate') {
    hidden.clear();
    for(const id of ids) if(id!==selected) hidden.add(id);
    only=true;
  } else if(operation==='hide') {
    hidden.add(selected);
    selected=ids.find(id=>!hidden.has(id));
    if(selected===undefined) throw Error('Keep at least one set visible.');
    only=false;
  } else if(operation==='restrict') {
    only=!only;
  } else if(operation==='reveal') {
    hidden.clear();
    only=false;
  } else throw Error('Unknown face set operation.');
  clearRegions(g);
  regions.set(g,{ids,selected,hidden,only});
}

export function inheritRegions(source,target) {
  const state=regions.get(source);
  if(!state) return;
  const ids=new Uint8Array(state.ids.length*4);
  state.ids.forEach((id,i)=>ids.fill(id,i*4,i*4+4));
  regions.set(target,{ids,selected:state.selected,only:state.only,hidden:new Set(state.hidden)});
}

function previewFor(g,state) {
  if(previews.has(g)) return previews.get(g);
  const indices=g.index.array,filtered=state.hidden.size>0,visible=filtered?[]:null,selected=[];
  const offsets=filtered?new Uint32Array(indices.length+1):null;
  const start=g.drawRange.start,end=start+g.drawRange.count;
  for(let i=0;i<indices.length;i++){
    const id=state.ids[Math.floor(i/3)];
    if(!state.hidden.has(id)){
      visible?.push(indices[i]);
      if(id===state.selected&&i>=start&&i<end)selected.push(indices[i]);
    }
    if(offsets)offsets[i+1]=visible.length;
  }
  let surface=null;
  if(filtered){
    surface=new T.BufferGeometry();
    for(const [name,attr] of Object.entries(g.attributes))surface.setAttribute(name,attr);
    surface.setIndex(visible);
    const at=index=>offsets[Math.max(0,Math.min(indices.length,index))];
    for(const group of g.groups){
      const first=at(group.start),last=at(group.start+group.count);
      if(last>first)surface.addGroup(first,last-first,group.materialIndex);
    }
    surface.setDrawRange(at(start),Math.max(0,at(end)-at(start)));
  }
  const patch=new T.BufferGeometry();
  patch.setAttribute('position',g.attributes.position);
  patch.setIndex(selected);
  const highlight=new T.Mesh(patch,new T.MeshBasicMaterial({color:0x22d3c5,transparent:true,
    opacity:0.32,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,side:T.DoubleSide}));
  highlight.frustumCulled=false;
  highlight.renderOrder=3;
  const preview={surface,highlight};
  previews.set(g,preview);
  return preview;
}

// Use display-only indices when hiding sets. The original groups, indices
// and draw range remain authoritative for exports, editing and picking.
export function renderRegion(mesh,draw,overlay) {
  const g=mesh?.geometry,state=regions.get(g);
  if(!state) return draw();
  const {surface,highlight}=previewFor(g,state),mask=overlay?.geometry;
  const maskIndex=surface&&mask?.index,range=surface&&mask?{...mask.drawRange}:null;
  try {
    if(surface){
      surface.boundingSphere=g.boundingSphere;
      mesh.geometry=surface;
      if(mask){
        mask.setIndex(surface.index);
        mask.setDrawRange(surface.drawRange.start,surface.drawRange.count);
      }
    }
    mesh.add(highlight);
    return draw();
  } finally {
    mesh.remove(highlight);
    if(surface){
      mesh.geometry=g;
      if(mask){mask.setIndex(maskIndex);mask.setDrawRange(range.start,range.count);}
    }
  }
}

// Limit differential motion by local triangle altitude. A uniformly translated
// triangle has no relative displacement, so it needs no extra clamping.
export function safeStep(g,protection) {
  g.computeBoundingSphere();
  let step=g.boundingSphere.radius*0.02;
  const t=g.index.array, p=g.attributes.position;
  const a=new T.Vector3(), b=new T.Vector3(), c=new T.Vector3();
  for(let i=0;i<t.length;i+=3) {
    const x=protection[t[i]], y=protection[t[i+1]], z=protection[t[i+2]];
    const range=Math.max(x,y,z)-Math.min(x,y,z);
    if(!range) continue;
    a.fromBufferAttribute(p,t[i]);
    b.fromBufferAttribute(p,t[i+1]);
    c.fromBufferAttribute(p,t[i+2]);
    const longest=Math.max(a.distanceTo(b),b.distanceTo(c),c.distanceTo(a));
    const height=b.sub(a).cross(c.sub(a)).length()/longest;
    if(!Number.isFinite(height) || !height) throw Error('Repair degenerate triangles before moving this set.');
    step=Math.min(step,0.2*height/range);
  }
  return step;
}
