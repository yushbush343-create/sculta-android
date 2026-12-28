// Closed edge loops around the joints of a rig, cut into the existing surface.
import {Matrix4,Vector3} from '../vendor/three/build/three.module.js';
const key=(a,b)=>a<b?a+','+b:b+','+a;
const OFFSETS=[0,.08,.16,.24,.32];

// Joints in the mesh's own bind space, longest limbs first.
export function rigJoints(mesh){
  const bones=mesh?.skeleton?.bones;
  if(!bones)return [];
  const inverse=mesh.bindMatrix.clone().invert(),rest=new Map(bones.map((bone,i)=>[bone,
    new Vector3().setFromMatrixPosition(new Matrix4().copy(mesh.skeleton.boneInverses[i]).invert()).applyMatrix4(inverse)]));
  const joints=[];
  for(const [bone,at] of rest){
    const ends=bone.children.filter(child=>rest.has(child)).map(child=>rest.get(child));
    const end=ends.sort((a,b)=>b.distanceToSquared(at)-a.distanceToSquared(at))[0],from=rest.get(bone.parent);
    if(!end||!(end.distanceTo(at)>1e-6))continue;
    const joint={at:at.toArray(),end:end.toArray(),from:from&&from.distanceTo(at)>1e-6?from.toArray():null};
    if(!joints.some(other=>key(other.at,other.end)===key(joint.at,joint.end)))joints.push(joint);
  }
  const length=joint=>new Vector3(...joint.at).distanceTo(new Vector3(...joint.end));
  return joints.sort((a,b)=>length(b)-length(a));
}

// Each crossed triangle becomes one ring and a support loop on both sides. All new
// points lie on source edges and have four neighbors, so the surface keeps its shape.
export function cutJointRings(points,indices,joints){
  const vectors=points.map(p=>new Vector3(...p)),uses=new Map(),cut=new Set(),added=[],faces=[];
  for(let i=0;i<indices.length;i++){
    const k=i%3,edge=key(indices[i],indices[k===2?i-2:i+1]);
    if(!uses.has(edge))uses.set(edge,[]);
    uses.get(edge).push(Math.floor(i/3));
  }
  function ring(center,axis){
    const side=vectors.map(p=>p.dot(axis)-center.dot(axis)),seen=new Set();
    const u=new Vector3(Math.abs(axis.x)<.8?1:0,Math.abs(axis.x)<.8?0:1,0).cross(axis).normalize(),v=axis.clone().cross(u);
    let best=null;
    for(let start=0;start<indices.length/3;start++){
      const steps=[];
      let tri=start,entered=null,closed=false;
      while(!seen.has(tri)){
        const corners=[...indices.subarray(tri*3,tri*3+3)],alone=corners.findIndex((id,i)=>
          (side[id]>=0)!==(side[corners[(i+1)%3]]>=0)&&(side[id]>=0)!==(side[corners[(i+2)%3]]>=0));
        if(alone<0)break;
        seen.add(tri);
        const [a,b,c]=[0,1,2].map(i=>corners[(alone+i)%3]),exit=[key(a,b),key(a,c)].find(edge=>edge!==entered);
        steps.push({tri,a,b,c,edge:exit});
        const pair=uses.get(exit);
        if(pair.length!==2)break;
        tri=pair[0]===tri?pair[1]:pair[0];entered=exit;
        if(tri===start){closed=true;break;}
      }
      if(!closed)continue;
      const path=steps.map(({edge})=>{
        const [a,b]=edge.split(',').map(Number);
        return vectors[a].clone().lerp(vectors[b],side[a]/(side[a]-side[b])).sub(center);
      });
      let turn=0,length=0;
      path.forEach((p,i)=>{
        const q=path[(i+1)%path.length],x=p.dot(u),y=p.dot(v),s=q.dot(u),t=q.dot(v);
        turn+=Math.atan2(x*t-y*s,x*s+y*t);length+=p.distanceTo(q);
      });
      if(Math.abs(turn)>Math.PI&&(!best||length<best.length))best={steps,side,length};
    }
    return best;
  }
  // Pairing usually leaves about 0.6 faces per triangle; a cage holds 10,000.
  const budget=Math.min(3600,10000-.65*indices.length/3);
  let loops=0;
  for(const joint of joints){
    const at=new Vector3(...joint.at),end=new Vector3(...joint.end),limb=end.clone().sub(at).normalize();
    const middle=ring(at.clone().lerp(end,.5),limb);
    if(!middle)continue;
    for(const offset of OFFSETS){
      const axis=limb.clone();
      if(!offset&&joint.from){
        axis.add(at.clone().sub(new Vector3(...joint.from)).normalize());
        if(axis.length()<.5)continue;
        axis.normalize();
      }
      const found=ring(at.clone().lerp(end,offset),axis);
      // A much longer ring runs around the torso, so move down the limb.
      if(!found||found.length>1.2*middle.length||found.steps.some(({tri})=>cut.has(tri)))continue;
      if(faces.length+found.steps.length*4>budget)break;
      const made=new Map(),split=(from,to)=>{
        const id=key(from,to),[a,b]=id.split(',').map(Number);
        if(!made.has(id)){
          const t=Math.min(.8,Math.max(.2,found.side[a]/(found.side[a]-found.side[b])));
          made.set(id,[t/2,t,(1+t)/2].map(f=>points.length+added.push(vectors[a].clone().lerp(vectors[b],f).toArray())-1));
        }
        return a===from?made.get(id):[...made.get(id)].reverse();
      };
      for(const {tri,a,b,c} of found.steps){
        const [p,q,r]=split(a,b),[s,t,w]=split(a,c);
        faces.push([a,p,s],[p,q,t,s],[q,r,w,t],[r,b,c,w]);cut.add(tri);
      }
      loops++;break;
    }
  }
  return {points:added,faces,cut,loops};
}
