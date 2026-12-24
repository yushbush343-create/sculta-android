// The wardrobe cloth over a whole clip. It is worked out once at a fixed rate, so playback looks the same at any frame rate,
// and it leaves in a GLB as morph targets.
import * as T from '../vendor/three/build/three.module.js';
import {clipPose} from './springs.mjs';
import {advance,capture,outfit,place,reset,saveDrape,vertices} from './wardrobe.mjs';

export const CLOTH_RATE=30;
// shortcut: one morph target per key, so long clips would make huge files; thin the keys to raise this.
export const CLOTH_SECONDS=30;
const SETTLE=30;

// pose(t) puts the whole body where it belongs at time t. The live cloth is put back afterwards; the caller restores the pose.
export function bakeCloth(mesh,state,pose,duration){
  if(!(duration>0&&duration<=CLOTH_SECONDS)) return null;
  const count=Math.max(1,Math.round(duration*CLOTH_RATE)),times=Array.from({length:count+1},(_,k)=>Math.fround(duration*k/count));
  const restore=saveDrape(mesh,state),bones=()=>[mesh,...mesh.skeleton?.bones??[]].flatMap(b=>b.matrixWorld.elements);
  const run=k=>{pose(times[k]);advance(mesh,state,1/CLOTH_RATE,true);return capture(mesh,state);};
  try{
    pose(times[count]);mesh.updateWorldMatrix(true,true);const end=bones();
    pose(0);mesh.updateWorldMatrix(true,true);
    const loop=bones().every((x,i)=>Math.abs(x-end[i])<1e-3);
    reset(mesh,state);
    for(let s=0;s<SETTLE;s++) advance(mesh,state,1/CLOTH_RATE,true);
    const record=()=>[capture(mesh,state),...times.slice(1).map((_,k)=>run(k+1))];
    let frames=record();
    if(loop){
      // A second cycle, faded into the first so that it ends where it began.
      const before=frames;frames=record();
      frames.forEach((parts,k)=>{const t=k/count,w=t*t*(3-2*t);parts.forEach((a,n)=>{for(let i=0;i<a.length;i++) a[i]+=(before[k][n][i]-a[i])*w;});});
    }
    return {times,frames,loop};
  }finally{restore();}
}

export function showCloth(mesh,state,{times,frames},time){
  const last=times.length-1,f=Math.min(last,Math.max(0,time/times[last]*last)),k=Math.min(last-1,Math.floor(f)),u=f-k;
  place(mesh,state,frames[k].map((a,n)=>a.map((x,i)=>x+(frames[k+1][n][i]-x)*u)));
}

// For export: each part becomes a plain mesh under the body with a morph target per key of every bake, and each bake gets
// a weights track that steps through its own. poses[n](t) is needed because hair strips are turned with their bone.
// Returns the tracks of each bake and an undo.
export function clothMeshes(mesh,state,bakes,poses){
  const tracks=bakes.map(()=>[]),undo=[];
  const shapes=state.parts.map(()=>[]);
  bakes.forEach(({times,frames},b)=>times.forEach((t,k)=>{poses[b](t);state.parts.forEach((p,n)=>shapes[n].push(vertices(mesh,p,frames[k][n])));}));
  state.parts.forEach((p,n)=>{
    const geometry=p.mesh.geometry.clone(),normals=a=>{const g=new T.BufferGeometry();g.setIndex(geometry.index);g.setAttribute('position',new T.BufferAttribute(a,3));g.computeVertexNormals();return g.attributes.normal.array;};
    const [first]=shapes[n],base=normals(first);
    geometry.setAttribute('position',new T.BufferAttribute(first,3));geometry.setAttribute('normal',new T.BufferAttribute(base,3));
    geometry.morphTargetsRelative=true;
    geometry.morphAttributes.position=shapes[n].slice(1).map(a=>new T.BufferAttribute(a.map((x,i)=>x-first[i]),3));
    geometry.morphAttributes.normal=shapes[n].slice(1).map(a=>new T.BufferAttribute(normals(a).map((x,i)=>x-base[i]),3));
    geometry.computeBoundingSphere();
    const copy=new T.Mesh(geometry,p.mesh.material),size=shapes[n].length-1;
    copy.name=p.mesh.name;copy.visible=p.mesh.visible;
    let shape=0;
    bakes.forEach(({times},b)=>{
      // Target i holds shape i+1; the first shape is the mesh itself.
      const weights=new Float32Array(times.length*size);
      for(let k=0;k<times.length;k++,shape++) if(shape) weights[k*size+shape-1]=1;
      tracks[b].push(new T.NumberKeyframeTrack(copy.uuid+'.morphTargetInfluences',times,weights));
    });
    p.mesh.removeFromParent();mesh.add(copy);
    undo.push(()=>{copy.removeFromParent();mesh.add(p.mesh);geometry.dispose();});
  });
  return {tracks,parts:state.parts,undo:()=>undo.forEach(f=>f())};
}

// ---- in the editor ----------------------------------------------------------------------------------------------

const cache=new WeakMap();
function* clothed(view){
  for(const [mesh,rig] of view.riggedMeshes){
    const state=outfit(mesh),duration=state&&view.springTime(rig);
    if(duration) yield {mesh,state,rig,duration};
  }
}
// The bake for the clip as it is now, made again after an edit. Nothing for a clip that is too long.
function current(view,{mesh,state,rig,duration},build){
  const key=[duration,state,mesh.geometry,view.importedAction?.getClip(),...rig.tracks.values()],held=cache.get(mesh);
  if(held&&held.key.length===key.length&&key.every((v,i)=>v===held.key[i])) return held.baked;
  if(!build) return null;
  const baked=keepPose(view,()=>bakeCloth(mesh,state,t=>view.applyAnimationPose(t),duration));
  cache.set(mesh,{key,baked});
  return baked;
}
function keepPose(view,run){
  const kept=[];
  view.modelRoot.traverse(o=>kept.push([o,o.position.clone(),o.quaternion.clone(),o.scale.clone(),o.morphTargetInfluences?.slice()]));
  try{return run();}
  finally{
    for(const [o,p,q,s,m] of kept){o.position.copy(p);o.quaternion.copy(q);o.scale.copy(s);if(m) o.morphTargetInfluences.splice(0,m.length,...m);}
    view.modelRoot.updateMatrixWorld(true);
  }
}
// Shows the baked cloth at the playhead and returns the meshes it did, which need no live step. build: work it out if missing.
export function playCloth(view,build){
  const shown=new Set();
  for(const item of clothed(view)){
    if(item.state.playing) continue;
    const from=performance.now(),baked=current(view,item,build);
    // The clip must not skip ahead by the time the bake took.
    if(build) view.animationStartedAt+=performance.now()-from;
    if(!baked) continue;
    showCloth(item.mesh,item.state,baked,view.animationCurrentTime);
    item.state.accumulator=0;shown.add(item.mesh);
  }
  return shown;
}
// Bakes the cloth for every clip of an export, each as the file will play it, and adds it to the scene and to the clips.
// skip: parts that must not be skinned as well.
// shortcut: all clips together are held to CLOTH_SECONDS; a file with more keeps its cloth skinned, without sway.
export function exportCloth(view,clips){
  const skip=new Set(),undo=[],added=clips.map(()=>[]);
  const fits=clips.length&&clips.every(c=>c.duration>0)&&clips.reduce((s,c)=>s+c.duration,0)<=CLOTH_SECONDS;
  if(fits) for(const mesh of view.riggedMeshes.keys()){
    const state=outfit(mesh);
    if(!state) continue;
    const made=keepPose(view,()=>{
      const poses=clips.map(c=>clipPose(view.modelRoot,c));
      // Cloth contact magnifies the smallest difference, so where the file plays what the editor plays, its bake is used.
      const rig=view.riggedMeshes.get(mesh);
      const bake=(c,i)=>c.name==='Timeline'&&!view.importedAction&&c.duration===view.springTime?.(rig)&&current(view,{mesh,state,rig,duration:c.duration},true)||
        bakeCloth(mesh,state,t=>{poses[i](t);view.modelRoot.updateMatrixWorld(true);},c.duration);
      return clothMeshes(mesh,state,clips.map(bake),poses);
    });
    made.tracks.forEach((t,i)=>added[i].push(...t));made.parts.forEach(p=>skip.add(p));undo.push(made.undo);
  }
  return {skip,undo:()=>undo.forEach(f=>f()),
    clips:skip.size?clips.map((c,i)=>Object.assign(new T.AnimationClip(c.name,c.duration,[...c.tracks,...added[i]]),{userData:c.userData})):clips};
}
