// Viewport drawing of one camera's path, keys and aim. It lives beside the model, never inside it,
// so model exports skip it and renders hide it with the other helpers.
import * as T from '../vendor/three/build/three.module.js';
import {cameraPath} from './cinematic.mjs';

export function cameraGizmo(sequence,id){
  const camera=sequence.cameras.find(c=>c.id===id);
  if(!camera) return null;
  const group=new T.Group();
  group.name='ScultaCameraPath';
  const add=(Type,points,material)=>{
    const object=new Type(new T.BufferGeometry().setFromPoints(points.map(p=>new T.Vector3(...p))),material);
    object.renderOrder=999;
    object.frustumCulled=false;
    group.add(object);
  };
  const on={depthTest:false,transparent:true,toneMapped:false};
  add(T.Line,cameraPath(sequence,id).map(p=>p.position),new T.LineBasicMaterial({...on,color:0xffb03a}));
  add(T.Points,camera.keys.map(k=>k.position),new T.PointsMaterial({...on,color:0xffffff,size:10,sizeAttenuation:false}));
  // A short stroke from each key toward what it looks at.
  add(T.LineSegments,camera.keys.flatMap(k=>[k.position,k.position.map((n,i)=>n+(k.target[i]-n)*.25)]),
    new T.LineBasicMaterial({...on,color:0x4aa8ff}));
  return group;
}
export function disposeGizmo(group){
  group?.removeFromParent();
  for(const object of group?.children??[]){object.geometry.dispose();object.material.dispose();}
}
