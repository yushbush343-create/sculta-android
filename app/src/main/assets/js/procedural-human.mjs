// Human locomotion shaping: keep the existing footfall/IK planner authoritative. The upper body
// is expressed in pelvis heading axes, so a turn or imported rest rotation does not change its intent.
import {Quaternion,Vector3} from '../vendor/three/build/three.module.js';
const V=(x=0,y=0,z=0)=>new Vector3(x,y,z),clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a+(b-a)*t,smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
const TAU=2*Math.PI;
export const humanLegs=legs=>legs.length===2&&legs.every(l=>/^hip\.[lr]$/i.test(l.bones[0]));
// Three-dimensional shoulders and head rotate with the same locomotion envelope while independent
// look-at, gestures and reach still override the generated pose after this step.
export function humanUpper({rig,spine,head,arms,side,bend,body,phase,stepping,running,speed,breath}){
  const sprint=smooth((speed-3.2)/2.5),on=clamp(stepping),cycle=TAU*phase;
  // Progressive forward lean and counter-rotation. Acceleration-limited body speed drives this,
  // not the requested next segment, so transitions do not snap.
  const pitch=.02*breath*(1-on)+running*mix(.20,.40,sprint);
  const counter=on*mix(.11,.21,running)*Math.sin(cycle);
  const roll=on*mix(.032,.045,running)*Math.cos(cycle);
  for(const id of spine){
    bend(id,V(1,0,0),pitch/spine.length,body);
    bend(id,V(0,1,0),counter/spine.length,body);
    bend(id,V(0,0,1),roll/spine.length,body);
  }
  for(const id of head){
    bend(id,V(1,0,0),-.65*pitch/head.length,body);
    bend(id,V(0,1,0),-.55*counter/head.length,body);
  }
  for(const id of arms){
    const elbow=rig.kids.get(id)[0],hand=rig.kids.get(elbow)?.[0];if(!hand)continue;
    const x=side(id),now=rig.world(elbow).p.sub(rig.world(id).p).normalize();
    if(now.y>-.6)rig.turnWorld(id,new Quaternion().setFromUnitVectors(now,V(x*.16,-1,0).applyQuaternion(body.q).normalize()));
    const swing=x*Math.cos(cycle),amount=clamp(1.3*on);
    // Slightly asymmetric pumping: narrower forward reach with the elbows varying through the cycle.
    // At stride peak the opposite arm goes back, and the elbow straightens just enough to trail.
    const armAngle=amount*(mix(.46,.62,running)*swing+.075*running);
    bend(id,V(1,0,0),armAngle,body);
    bend(elbow,V(1,0,0),-mix(amount*(.14+.30*Math.max(0,-swing)),1.11-.24*swing,running),body);
    // Preserve the palm's authored orientation, with modest passive wrist lag instead of locking it.
    bend(hand,V(1,0,0),amount*.075*Math.sin(cycle*x-.35),body);
    // Human's named chains are authored in T-pose anatomical axes (+X left, palm down).
    // Curl in their rest coordinates; named but differently oriented imported rigs use the exact rest world axis.
    const localAxis=(joint,axis)=>axis.clone().applyQuaternion(rig.rest.get(joint).q.clone().invert());
    const suffix=x>0?'.L':'.R';
    for(const [finger,gain] of [['index',.78],['middle',.88],['ring',.98],['pinky',1.05]]){
      const first=finger+'1'+suffix;
      // Do not touch unrelated custom similarly named bones, only descendants of this wrist.
      if(rig.parent(first)!==hand)continue;
      for(let n=1;n<=3;n++){
        const joint=finger+n+suffix;if(!rig.byId.has(joint)||n>1&&rig.parent(joint)!==finger+(n-1)+suffix)break;
        const curl=gain*mix(.16,.49,running)*(n===2?1.18:n===1?.75:.62);
        rig.local.get(joint).q.multiply(new Quaternion().setFromAxisAngle(localAxis(joint,V(0,0,-x)),curl));
      }
    }
    const thumb='thumb1'+suffix;
    if(rig.parent(thumb)===hand){
      rig.local.get(thumb).q.multiply(new Quaternion().setFromAxisAngle(localAxis(thumb,V(0,x,0)),mix(.12,.28,running)));
    }
  }
}
