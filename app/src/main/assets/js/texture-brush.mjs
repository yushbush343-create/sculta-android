import {Mesh,Ray,Vector3} from '../vendor/three/build/three.module.js';
import {capture} from './bake.mjs';

export function brushStamp({radius,flow,pressure,erase},event){
  const pen=event.pointerType==='pen';
  const value=pressure&&pen&&Number.isFinite(event.pressure)&&event.pressure>0
    ?Math.min(1,event.pressure):1;
  return {radius:radius*(.25+.75*value),opacity:flow/100*value,
    erase:erase||!!(pen&&(event.buttons&32))};
}

// Reuse the bake tree in local space. At each intersecting face, ray-test
// the closest stamp point to avoid crossing a thin shell or a folded surface.
const trees=new WeakMap();
export function visibleProjection(geometry,eye){
  const {index,attributes:{position}}=geometry;
  let cached=trees.get(geometry);
  if(!cached||cached.position!==position||cached.index!==index||
    cached.p!==position.version||cached.i!==index?.version){
    const {root,span}=capture(new Mesh(geometry,null));
    cached={root,position,index,p:position.version,i:index?.version,epsilon:span*1e-6};
    trees.set(geometry,cached);
  }
  const {root,epsilon}=cached;
  eye=eye.clone();
  const ray=new Ray(eye),hit=new Vector3();
  function blocked(tree,distance){
    if(!ray.intersectsBox(tree.box))return false;
    if(!tree.faces)return blocked(tree.left,distance)||blocked(tree.right,distance);
    for(const {tri} of tree.faces){
      if(ray.intersectTriangle(tri.a,tri.b,tri.c,false,hit)&&hit.distanceTo(eye)<distance-epsilon)return true;
    }
    return false;
  }
  return (point,normal)=>{
    ray.direction.subVectors(point,eye);
    if(normal.dot(ray.direction)>=0)return false;
    const distance=ray.direction.length();
    ray.direction.normalize();
    return !blocked(root,distance);
  };
}
