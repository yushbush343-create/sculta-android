// How far each paw or foot without a toe joint reaches behind and ahead of its ankle, read from the skin in its rest pose.
// The planner rolls a paw over its front edge, so claws stay out of the ground.
import {Matrix4,Quaternion,Vector3} from '../vendor/three/build/three.module.js';

export function pawSoles(root,mesh,state,legs){
  const {bones,rig}=state,soles={},v=new Vector3(),byId=new Map(rig.bones.map(b=>[b.id,b]));
  // Claws and pads may be their own meshes on the same skeleton.
  const skins=[mesh];root.traverse(m=>{if(m!==mesh&&m.isSkinnedMesh) skins.push(m);});
  for(const ids of legs){
    const id=ids.at(-1),bone=bones.get(id),points=[];
    // Bone space, turned into the rig's axes at rest.
    const turn=new Quaternion();for(let b=byId.get(id);b;b=byId.get(b.parentId)) turn.premultiply(new Quaternion(...b.restTransform.quaternion));
    for(const skin of skins){
      const joint=skin.skeleton.bones.indexOf(bone);if(joint<0) continue;
      const {position,skinIndex,skinWeight}=skin.geometry.attributes,into=new Matrix4().multiplyMatrices(skin.skeleton.boneInverses[joint],skin.bindMatrix);
      for(let i=0;i<position.count;i++){
        let w=0;for(let k=0;k<4;k++) if(skinIndex.getComponent(i,k)===joint) w+=skinWeight.getComponent(i,k);
        if(w>.5) points.push(v.fromBufferAttribute(position,i).applyMatrix4(into).applyQuaternion(turn).toArray());
      }
    }
    if(!points.length) continue;
    // Only what is near the ground counts as sole.
    let low=Infinity,high=-Infinity;for(const p of points){low=Math.min(low,p[1]);high=Math.max(high,p[1]);}
    let heel=0,toe=0;for(const p of points) if(p[1]<=low+.3*(high-low)){heel=Math.min(heel,p[2]);toe=Math.max(toe,p[2]);}
    soles[id]={heel,toe};
  }
  return soles;
}
