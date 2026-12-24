// Full start/walk/trot/sprint/turn/stop sequence used by the Gap6 render QA.
// Before changes: Spider 341 starts; Hound knee second difference 0.39 L/key; Crawler planted miss 0.027m; rigid head during walk.
// Acceptance: no loss of planted contact (0.5% L); reduce extreme limb acceleration and add visible but restrained trunk motion.
import test from 'node:test';import assert from 'node:assert/strict';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import {proceduralMotion,findLegs} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';
import {Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {pawSoles} from '../app/src/main/assets/js/procedural-feet.mjs';
const trip=[[.8,0],[2.5,1.1],[2.2,3.2],[2,6],[2,1,60],[1.5,0],[2,0,90],[1,0]].map(([duration,speed,turn=0])=>({duration,speed,turn}));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dist=(a,b)=>Math.hypot(...sub(a,b));
// Segment-distance lower bound for arm/arm contact; primitive capsule radii estimated from actual authored limb shape.
function separation(a,b,c,d){
 const A=new Vector3(...a),B=new Vector3(...b),C=new Vector3(...c),D=new Vector3(...d),u=B.clone().sub(A),v=D.clone().sub(C),w=A.clone().sub(C);
 const uu=u.dot(u),vv=v.dot(v),uv=u.dot(v),uw=u.dot(w),vw=v.dot(w),den=uu*vv-uv*uv;
 const clamp=x=>Math.min(1,Math.max(0,x));let s=den>1e-12?clamp((uv*vw-vv*uw)/den):0,t=clamp((uv*s+vw)/vv);s=clamp((uv*t-uw)/uu);t=clamp((uv*s+vw)/vv);
 return A.addScaledVector(u,s).distanceTo(C.addScaledVector(v,t));
}
async function measure(kind){
 const model=await monster({kind,size:100,bulk:100,detail:'mobile'}),rig=createRig(model.animation.rigs[0].bones),legs=findLegs(rig),mesh=model.root.getObjectByName('Body');model.root.updateMatrixWorld(true);
 const bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),soles=pawSoles(model.root,mesh,{rig,bones},legs.map(l=>l.bones));
 const rest=worldPoseMatrices(rig,new Map());
 const made=proceduralMotion(rig,{segments:trip,variation:.2},{soles}),L=made.report.legHeight,frames=[],head=[],spine=[],body=[],drifts=[],ground=[],extraArms=[],clearances=[];
 for(let k=0;k<=420;k++){
  const t=k/30,pose=new Map(sampleRigPose(rig,made.tracks,t).map(p=>[p.boneId,p.transform])),m=worldPoseMatrices(rig,pose),at=(id,v=[0,0,0])=>transformPoint(m[rig.boneIndexById.get(id)],v),p=at('Root');
  frames.push(legs.map(l=>sub(at(l.bones[1]),p)));
  for(const l of legs){const id=l.bones.at(-1),ankle=transformPoint(rest[rig.boneIndexById.get(id)],[0,0,0])[1];for(const z of [soles[id].heel,soles[id].toe])ground.push(at(id,[0,-ankle,z])[1]);}

  if(t>1.2&&t<3.3){head.push(pose.get('Head').quaternion);spine.push(pose.get('Spine').quaternion);}
  if(t>3.7&&t<7.5){const [x,y,z]=sub(at('Chest'),at('Hips'));body.push(Math.atan2(z,y));}
  if(kind==='Demon'&&t>=1){
   const sides=['Left','Right'],names=['','Mid','Low'];extraArms.push(pose.get('LeftLowUpperArm').quaternion);
   // Different arm pairs should not collide through the centerline or one another.
   for(const side of sides){const chains=names.map(n=>[side+n+'UpperArm',side+n+'Forearm',side+n+'Hand'].map(id=>at(id)));
    for(let i=0;i<chains.length;i++)for(let j=i+1;j<chains.length;j++)for(let k=0;k<2;k++)for(let n=0;n<2;n++)clearances.push(separation(chains[i][k],chains[i][k+1],chains[j][n],chains[j][n+1]));
   }
  }
  for(const c of made.report.plants)if(t>=c.from-1e-8&&t<=c.to+1e-8)drifts.push(dist(at(c.bone,c.local),c.at));
 }
 let jerk=0;for(let i=1;i<420;i++) frames[i].forEach((v,j)=>{jerk=Math.max(jerk,Math.hypot(...v.map((a,k)=>frames[i+1][j][k]-2*a+frames[i-1][j][k]))/L);});
 const range=q=>Math.max(...q.map(v=>2*Math.acos(Math.min(1,Math.abs(q[0].reduce((s,a,i)=>s+a*v[i],0))))));
 return {L,drift:Math.max(...drifts)/L,short:made.report.short,steps:made.report.steps,speedLimit:made.report.speedLimit,ground:Math.min(...ground),jerk,head:range(head),spine:range(spine),extraArmRange:extraArms.length?range(extraArms):null,armClearance:clearances.length?Math.min(...clearances):null,lean:body.reduce((s,v)=>s+v,0)/body.length};
}
for(const kind of ['Hound','Spider','Crawler','Demon'])test(kind+' full QA trip preserves contact and adds controlled creature motion',async()=>{
 const r=await measure(kind);console.log(kind,r);assert.ok(r.drift<=.005,`planted drift ${r.drift}`);assert.ok(r.ground>=-.005*r.L,`sole below ground ${r.ground}`);
 if(kind==='Hound'){assert.equal(r.speedLimit,null);assert.ok(r.head>.05&&r.spine>.05,'walking torso/neck should contribute');assert.ok(r.jerk<.36,'rear-leg tuck acceleration '+r.jerk);}
 if(kind==='Spider'){assert.ok(r.speedLimit>3&&r.speedLimit<6,'explicit safe speed');assert.ok(r.steps<245,'unnecessarily rapid cadence '+r.steps);assert.ok(r.spine>.05,'body should roll and pitch');assert.ok(r.jerk<.7,'leg acceleration '+r.jerk);}
 if(kind==='Crawler'){assert.ok(r.speedLimit>3&&r.speedLimit<6,'explicit safe speed');assert.ok(r.short<.005*r.L,'unreachable planted contact '+r.short);assert.ok(r.head>.05&&r.spine>.05,'body should shift in long-limb crawl');assert.ok(r.jerk<.65,'leg acceleration '+r.jerk);}
 if(kind==='Demon'){assert.ok(r.lean>.20,'run should lean into motion '+r.lean);assert.ok(r.head>.05,'neck should react to the stride');assert.ok(r.extraArmRange>.15,'lower arms should have a distinct swing');assert.ok(r.armClearance>.12,'overlapping upper/middle/lower arm centerlines '+r.armClearance);}
});
