// Preview-only animation level of detail: small or off-screen content is posed less often.
// Nothing is ever skipped for good, so content that walks back into view resumes on its own.
import * as T from '../vendor/three/build/three.module.js';
import {visibleBounds} from './visible-bounds.mjs';

// fraction is the share of the viewport height covered; the result is "pose once every N frames".
export const lodDivisor=fraction=>fraction>=.25?1:fraction>=.1?2:fraction>=.04?4:8;

const box=new T.Box3(),sphere=new T.Sphere(),point=new T.Vector3(),frustum=new T.Frustum(),matrix=new T.Matrix4();
export function screenFraction(root,camera){
  box.copy(visibleBounds(root));
  // Skinned mesh bounds are cached at bind time, so follow the bones as well.
  root.traverse(o=>{if(o.isBone) box.expandByPoint(o.getWorldPosition(point));});
  if(box.isEmpty()) return 1;
  box.getBoundingSphere(sphere);
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  if(!frustum.intersectsSphere(sphere)) return 0;
  const distance=camera.position.distanceTo(sphere.center);
  return distance<=sphere.radius?1:sphere.radius/(distance*Math.tan(camera.fov*Math.PI/360));
}

export function createAnimationLod(){
  let frame=0,divisor=1;
  return {
    due(view){
      if(!view.modelRoot) return true;
      // Bounds are re-measured every eighth frame.
      if(frame%8===0) divisor=lodDivisor(screenFraction(view.modelRoot,view.camera));
      return frame++%divisor===0;
    },
    get divisor(){return divisor;}
  };
}

// Adaptive preview: true once playback keeps missing the target frame rate. It holds until playback stops,
// so a resolution drop cannot flap back and forth.
export function createPlaybackWatch(){
  let last=null,late=0,slow=false;
  return (now,playing,fps)=>{
    if(!playing){last=null;late=0;slow=false;return false;}
    if(last!==null) late=Math.max(0,late+(now-last>1250/fps?1:-1));
    last=now;
    return slow||=late>=12;
  };
}
