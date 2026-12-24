// What a walk has to keep clear of, read from the scene, in the space the rig's root bone is placed in: the outlines of
// tall still meshes, and a circle with a place for every moment for other characters and for meshes that move.
import {Matrix4,Vector3} from '../vendor/three/build/three.module.js';
import {footprint} from './procedural-path.mjs';

const STEP=.1;
export function sceneBlockers(view,mesh,state,seconds){
  const root=view.modelRoot,rootOf=s=>s.bones.get(s.rig.bones.find(b=>!b.parentId).id),mine=rootOf(state);
  root.updateMatrixWorld(true);
  const into=new Matrix4().copy((mine.parent??root).matrixWorld).invert(),p=new Vector3();
  const local=(object,at=p)=>at.setFromMatrixPosition(object.matrixWorld).applyMatrix4(into);
  mesh.geometry.computeBoundingBox();
  const own=mesh.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(into,mesh.matrixWorld)),floor=own.min.y,tall=own.max.y-floor;

  // Other characters, one per skeleton. Their width is how far the lower bones reach from the root.
  const others=new Map();
  for(const [skin,s] of view.riggedMeshes){const bone=rootOf(s);if(skin!==mesh&&bone!==mine&&skin.visible&&!others.has(bone)) others.set(bone,s);}
  const tracked=[...others].map(([bone,s])=>{
    const hips=local(bone,new Vector3()),low=[...s.bones.values()].map(b=>local(b,new Vector3())).filter(q=>q.y<=hips.y);
    return {object:bone,radius:Math.max(...low.map(q=>Math.hypot(q.x-hips.x,q.z-hips.z)),.1*tall)+.05*tall,path:[]};
  });
  const meshes=[];
  root.traverseVisible(m=>{
    if(!m.isMesh||m.isSkinnedMesh||m.isInstancedMesh) return;
    for(let a=m;a;a=a.parent) if(a.isBone||a===mesh) return; // eyes and claws ride on their character
    m.geometry.computeBoundingBox();meshes.push({m,first:null,moved:false,path:[]});
  });
  const boxOf=m=>m.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(into,m.matrixWorld));
  const before=view.animationCurrentTime??0;
  for(let i=0;i*STEP<=seconds+1e-9;i++){
    view.seekAnimation(i*STEP);root.updateMatrixWorld(true);
    for(const c of tracked){local(c.object);c.path.push([p.x,p.z]);}
    for(const o of meshes){
      const b=boxOf(o.m),at=b.getCenter(new Vector3());o.first??={box:b,at};o.path.push([at.x,at.z]);
      if(at.distanceTo(o.first.at)>.05) o.moved=true;
    }
    if(!tracked.length&&i>=seconds/STEP) break;
  }
  view.seekAnimation(before);root.updateMatrixWorld(true);
  const inTheWay=b=>b.max.y-floor>.25*tall&&b.min.y-floor<tall; // too tall to step onto, not overhead
  const movers=tracked.map(({radius,path})=>({radius,step:STEP,path})),obstacles=[];
  for(const {m,first,moved,path} of meshes){
    if(!inTheWay(first.box)) continue;
    if(moved){const size=first.box.getSize(new Vector3());movers.push({radius:Math.hypot(size.x,size.z)/2,step:STEP,path});continue;}
    const {position}=m.geometry.attributes,place=new Matrix4().multiplyMatrices(into,m.matrixWorld),points=[];
    // shortcut: a mesh counts as its convex outline, so a single L- or U-shaped mesh is filled in; build walls from parts.
    for(let i=0;i<position.count;i++){p.fromBufferAttribute(position,i).applyMatrix4(place);points.push([p.x,p.z]);}
    const outline=footprint(points);if(outline.length>2) obstacles.push(outline);
  }
  return {obstacles,movers};
}
