// "Ragdoll": a rigged model goes limp, falls on real joints and the fall is written as bone keys.
import * as T from '../vendor/three/build/three.core.js';
import {createRigidWorld} from './physics-world.mjs';
import {attachConstraint} from './physics-constraints.mjs';
import {classifyBoneAnatomy} from './ragdoll-core.mjs';
import {NARROW_LIMITS} from './physics-narrow.mjs';
import {number} from './physics-model.mjs';
import {applyAiMotion} from './ai-motion.mjs';

export const RAGDOLL_LIMITS=Object.freeze({limbs:40,seconds:10,fps:24});
const TALL=1.8,Y=new T.Vector3(0,1,0); // Every model falls as if it were person sized, so small and huge ones look alike.
const SWING={pelvis:.35,abdomen:.35,torso:.35,neck:.6,head:.5,shoulder:1.5,hip:1.2,hand:.7,foot:.6,tail:.7,wing:1};
const FACE=/jaw|eye|brow|lid|lip|tongue|teeth|cheek|nose|(^|[^a-z])ears?([^a-z]|$)|hair|horn/i;
const vec=a=>new T.Vector3(...a),clamp=T.MathUtils.clamp;

/** Bones as [{id,name,parentId,position,quaternion,points}] in world space. points: the skin each bone moves, as [x,y,z]. */
export function simulateRagdoll(bones,{seconds=4,push=0,direction=180,limp=.7,floor,obstacles=[]}={}) {
  const skin=bones.flatMap(b=>b.points); if(!skin.length) throw Error('This rig moves no part of the mesh.');
  const box=new T.Box3(); for(const p of skin) box.expandByPoint(vec(p));
  const size=box.getSize(new T.Vector3()).length(); if(!(size>0)) throw Error('This mesh has no size.');
  const k=TALL/size,origin=box.getCenter(new T.Vector3()).setY(floor??box.min.y),sim=p=>vec(p).sub(origin).multiplyScalar(k);
  const byId=new Map(),limbs=new Map();
  const all=bones.map(b=>{ const o={...b,at:sim(b.position),q:new T.Quaternion(...b.quaternion).normalize(),skin:b.points.map(sim),children:[]}; byId.set(b.id,o); return o; });
  for(const b of all) byId.get(b.parentId)?.children.push(b);
  const weight=b=>b.weight??=b.skin.length+b.children.reduce((n,c)=>n+weight(c),0);
  // A bone gets a limb of its own when it is long enough and moves some skin. Fingers and helpers ride along.
  const measure=b=>{
    const next=[...b.children].sort((x,y)=>weight(y)-weight(x))[0],mid=b.skin.reduce((s,p)=>s.add(p),new T.Vector3()).divideScalar(b.skin.length||1);
    b.tail=next&&next.at.distanceTo(b.at)>.05?next.at.clone():b.at.clone().add(mid.sub(b.at).multiplyScalar(1.7));
    b.long=b.tail.distanceTo(b.at);
  };
  for(const b of all) measure(b);
  const picked=new Set(all.filter(b=>b.skin.length>=4&&b.long>.07&&!FACE.test(b.name??b.id)).sort((x,y)=>y.long-x.long).slice(0,RAGDOLL_LIMITS.limbs));
  if(!picked.size) throw Error('This rig has no limbs to drop.');
  const owner=b=>{ for(let o=b;o;o=byId.get(o.parentId)) if(picked.has(o)) return o; return null; };
  const roots=[...picked].filter(b=>!owner(byId.get(b.parentId)));
  const facing=new T.Vector3(); for(const b of all) if(classifyBoneAnatomy(b)==='foot') facing.add(b.tail.clone().sub(b.at).setY(0)); if(facing.length()<.05) facing.set(0,0,1); facing.normalize();

  let low=0; const bodies=[],joints=[];
  for(const b of picked) {
    const dir=b.tail.clone().sub(b.at).normalize(),off=b.skin.map(p=>{ const v=p.clone().sub(b.at),t=clamp(v.dot(dir),0,b.long); return v.addScaledVector(dir,-t).length(); }).sort((x,y)=>x-y);
    const radius=clamp(off[off.length*.6|0],.02,Math.min(.2,b.long*.48)),halfHeight=Math.max(.005,b.long/2-radius);
    b.body={id:b.id,mode:'dynamic',shape:'capsule',radius,halfHeight,mass:clamp(1000*Math.PI*radius*radius*b.long,1.5,20),friction:.9,linearDamping:.05,angularDamping:3-2.7*limp,position:b.at.clone().lerp(b.tail,.5).toArray(),rotation:new T.Quaternion().setFromUnitVectors(Y,dir).toArray(),ignore:[]};
    b.dir=dir; limbs.set(b.id,b); bodies.push(b.body); low=Math.min(low,b.at.y-radius,b.tail.y-radius);
  }
  const along=(b,i)=>b.at.clone().lerp(b.tail,i/6);
  for(const [i,a] of bodies.entries()) for(const c of bodies.slice(i+1)) { // Limbs that already touch would burst apart, so they pass through each other.
    const A=limbs.get(a.id),C=limbs.get(c.id);let gap=Infinity; for(let x=0;x<7;x++) for(let y=0;y<7;y++) gap=Math.min(gap,along(A,x).distanceTo(along(C,y)));
    if(gap<(a.radius+c.radius)*1.15) a.ignore.push(c.id);
  }
  const join=(a,b,at)=>{
    const kind=classifyBoneAnatomy(b),spec={id:'joint-'+b.id,bodyA:a.id,bodyB:b.id,worldAnchor:at.toArray()};
    if(kind==='knee'||kind==='elbow') { // Knees fold back and elbows fold forward, never the other way.
      const axis=b.dir.clone().cross(kind==='knee'?facing.clone().negate():facing);
      if(axis.length()>.3) { const bent=a.dir.angleTo(b.dir); joints.push(attachConstraint(bodies,{...spec,kind:'hinge',worldAxis:axis.normalize().toArray(),limits:{min:-Math.min(bent,.3),max:Math.max(.2,2.3-bent)}})); return; }
    }
    joints.push(attachConstraint(bodies,{...spec,kind:'coneTwist',worldAxis:b.dir.toArray(),coneAngle:/clav|collar/i.test(b.name??b.id)?.2:SWING[kind]??.8,twist:{min:-.4,max:.4}}));
  };
  for(const b of picked) { const a=owner(byId.get(b.parentId)); if(a) join(a,b,b.at); }
  for(const b of roots.slice(1)) join(roots[0],b,b.at); // Limbs that hang on a bone without skin still belong to one body.
  const turn=direction*Math.PI/180,right=Y.clone().cross(facing),toward=facing.clone().multiplyScalar(Math.cos(turn)).addScaledVector(right,Math.sin(turn));
  const top=Math.max(...bodies.map(b=>b.position[1]),.01);
  for(const [i,b] of bodies.entries()) { const v=toward.clone().multiplyScalar((.4+push)*Math.max(0,b.position[1])/top); b.linearVelocity=v.toArray(); b.angularVelocity=[0,(i%2?.3:-.3),0]; }
  const ground=bodies.concat({id:'floor',mode:'static',shape:'box',halfExtents:[200,1,200],position:[0,low-1,0],friction:.9});
  obstacles.forEach((o,i)=>{ const positions=[]; for(let n=0;n<o.positions.length;n+=3) positions.push(...sim(o.positions.slice(n,n+3)).toArray()); ground.push({id:'still-'+i,mode:'static',shape:'triangleMesh',mesh:{positions,indices:o.indices},friction:.9}); });
  const world=createRigidWorld({seed:1,fixedDt:1/120,gravity:[0,-9.81,0],bodies:ground,constraints:joints});

  const rest=new Map(bodies.map(b=>[b.id,{q:new T.Quaternion(...b.rotation).invert(),p:vec(b.position)}])),frames=[];
  const take=time=>{
    const moved=new Map(); for(const b of world.bodies()) if(rest.has(b.id)) moved.set(b.id,{turn:new T.Quaternion(...b.rotation).multiply(rest.get(b.id).q),p:vec(b.position)});
    const pose=new Map(); for(const b of all) {
      const o=owner(b)??roots[0],m=moved.get(o.id),p=b.at.clone().sub(rest.get(o.id).p).applyQuaternion(m.turn).add(m.p);
      pose.set(b.id,{position:p.divideScalar(k).add(origin).toArray(),quaternion:m.turn.clone().multiply(b.q).toArray()});
    }
    frames.push({time,pose});
  };
  take(0);
  const steps=120/RAGDOLL_LIMITS.fps,total=Math.round(seconds*RAGDOLL_LIMITS.fps);let quiet=0;
  for(let f=1;f<=total&&quiet<8;f++) {
    for(let i=0;i<steps;i++) world.step(1/120);
    if(!world.bodies().every(b=>b.position.every(Number.isFinite))) throw Error('The fall became unstable. Try a smaller push.');
    take(f/RAGDOLL_LIMITS.fps);
    quiet=world.bodies().every(b=>b.mode==='static'||b.sleeping||Math.hypot(...b.linearVelocity)<.04)?quiet+1:0;
  }
  return {frames,limbs:[...picked].map(b=>b.id),floor:low/k+origin.y,joints:joints.length};
}

/** Which bone of the rig carries this object, if any. Helper bones count for the rig bone above them. */
const carrier=(o,state)=>{ for(;o;o=o.parent) { const id=o.userData.scultaBoneId; if(id!==undefined&&state.bones.has(id)&&!o.userData.scultaFollower) return id; } return null; };
/** Every point the rig moves, from all its meshes: body, clothes, and hard parts that hang on a bone. */
function skinOf(root,state) {
  const points=new Map(state.rig.bones.map(b=>[b.id,[]])),v=new T.Vector3();
  root.traverseVisible(o=>{
    const at=o.isMesh&&o.geometry?.getAttribute('position'); if(!at) return;
    const step=Math.max(1,Math.ceil(at.count/6000)),rigid=o.isSkinnedMesh?null:carrier(o,state); if(!o.isSkinnedMesh&&!rigid) return;
    const index=o.geometry.getAttribute('skinIndex'),weight=o.geometry.getAttribute('skinWeight'),ids=o.isSkinnedMesh?o.skeleton.bones.map(b=>carrier(b,state)):null;
    for(let i=0;i<at.count;i+=step) {
      let best=0; if(ids) for(let c=1;c<4;c++) if(weight.getComponent(i,c)>weight.getComponent(i,best)) best=c;
      points.get(ids?ids[index.getComponent(i,best)]:rigid)?.push(o.localToWorld(o.getVertexPosition(i,v)).toArray());
    }
  });
  return points;
}
function obstaclesFor(view,state) {
  const out=[]; view.modelRoot.updateWorldMatrix(true,true);
  view.modelRoot.traverseVisible(o=>{
    if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||!o.geometry?.getAttribute('position')||carrier(o,state)) return;
    const at=o.geometry.getAttribute('position'),i=o.geometry.index,count=(i?.count??at.count)/3; if(count<1) return;
    if(count>NARROW_LIMITS.meshTriangles) throw Error(`"${o.name||'A part'}" is too detailed to fall on. Hide it or use Decimate first.`);
    const v=new T.Vector3(),indices=i?Array.from(i.array):Array.from({length:at.count},(_,n)=>n); if(o.matrixWorld.determinant()<0) indices.reverse();
    out.push({positions:Array.from({length:at.count},(_,n)=>v.fromBufferAttribute(at,n).applyMatrix4(o.matrixWorld).toArray()).flat(),indices});
  });
  return out;
}

/** Drops the selected rig from its pose at the current time and adds the fall to its animation as one undo step. */
export function dropRagdoll(view,busy,args={}) {
  const seconds=number(args.seconds,.5,RAGDOLL_LIMITS.seconds,'seconds',4),push=number(args.push,0,8,'push',1),direction=number(args.direction,-180,180,'direction',180),limp=number(args.limp,0,1,'limp',.7);
  if(!view?.riggedMeshes?.size) throw Error('Add a rig first: select the model and use Auto-rig.');
  if(!view.riggedMeshes.has(view.selectedObject)) { if(view.riggedMeshes.size>1) throw Error('Select the rigged model first.'); view.selectObject([...view.riggedMeshes.keys()][0]); }
  view.stopAnimation(); const mesh=view.selectedObject,state=view.riggedMeshes.get(mesh),from=args.keep===false?0:view.animationCurrentTime??0;
  // A ready-made clip is not made of keys, so the part before the fall is written down first.
  const before=new Map(state.rig.bones.map(b=>[b.id,[]]));
  if(view.importedAction&&from>0) for(let i=0,n=Math.ceil(from*RAGDOLL_LIMITS.fps);i<=n;i++) {
    const time=from*i/n; view.seekAnimation(time);
    if(i<n) for(const [id,list] of before) { const o=state.bones.get(id); list.push({time,transform:{position:o.position.toArray(),quaternion:o.quaternion.toArray(),scale:o.scale.toArray()}}); }
  }
  view.modelRoot.updateWorldMatrix(true,true); state.skeleton.update();
  const skin=skinOf(view.modelRoot,state),p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();
  const bones=state.rig.bones.map(b=>{ state.bones.get(b.id).matrixWorld.decompose(p,q,s); return {id:b.id,name:b.name,parentId:b.parentId,position:p.toArray(),quaternion:q.toArray(),points:skin.get(b.id)}; });
  const result=simulateRagdoll(bones,{seconds,push,direction,limp,obstacles:args.scene===false?[]:obstaclesFor(view,state)});
  // Back to each bone's own space. Helper bones in between keep their place on the bone above them.
  const link=new Map(state.rig.bones.map(b=>{ const o=state.bones.get(b.id),up=b.parentId?state.bones.get(b.parentId):null; return [b.id,{up:b.parentId,through:up?up.matrixWorld.clone().invert().multiply(o.parent.matrixWorld):o.parent.matrixWorld.clone(),scale:o.scale.toArray(),position:o.position.toArray(),world:o.getWorldScale(new T.Vector3())}]; }));
  const limbs=new Set(result.limbs),keys=new Map(state.rig.bones.map(b=>[b.id,[]])),first=new Set(state.rig.bones.filter(b=>{ for(let o=b.parentId;o;o=link.get(o).up) if(limbs.has(o)) return false; return true; }).map(b=>b.id));
  for(const {time,pose} of result.frames) for(const b of state.rig.bones) {
    const l=link.get(b.id),w=id=>new T.Matrix4().compose(vec(pose.get(id).position),new T.Quaternion(...pose.get(id).quaternion),link.get(id).world);
    const local=(l.up?w(l.up).multiply(l.through):l.through.clone()).invert().multiply(w(b.id)); local.decompose(p,q,s);
    const list=keys.get(b.id),before=list.at(-1)?.transform.quaternion; if(before&&q.dot(new T.Quaternion(...before))<0) q.set(-q.x,-q.y,-q.z,-q.w);
    list.push({time:from+time,transform:{position:first.has(b.id)?p.toArray():l.position,quaternion:q.toArray(),scale:l.scale}});
  }
  const tracks=state.rig.bones.map(b=>{
    const old=state.tracks.get(b.id),fall=keys.get(b.id),still=!limbs.has(b.id)&&!first.has(b.id);
    return {...(old??{}),objectId:b.id,keyframes:[...(before.get(b.id).length?before.get(b.id):old?.keyframes??[]).filter(f=>f.time<from-1e-6),...(still?fall.slice(0,1):fall)]};
  });
  const duration=from+result.frames.at(-1).time;
  applyAiMotion({view:()=>view,busy},view,mesh,state,{tracks},()=>{});
  view.seekAnimation(from);
  return {success:true,name:mesh.name,limbs:result.limbs.length,joints:result.joints,from,duration,keys:tracks.reduce((n,t)=>n+t.keyframes.length,0)};
}
