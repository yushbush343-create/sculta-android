// Procedural locomotion and pose control on a Sculta rig, baked to ordinary parent-local tracks.
// The whole clip is planned offline: each footfall is aimed where the body will be mid-stance, and a planted foot keeps one
// world place until it lifts. Scene units are meters, +Y up, +Z forward, +X left (rig-contract conventions).
import {Quaternion,Vector3} from '../vendor/three/build/three.module.js';
import {solveChainIK,clampConeDirection} from './ik-solvers.mjs';
import {evaluateConstraints} from './constraints.mjs';
import {createAnimationTrack} from './animation-core.mjs';
import {follow} from './followers.mjs';
import {compileBehaviour} from './procedural-behaviour.mjs';
import {steering,closest} from './procedural-path.mjs';
import {humanLegs,humanUpper} from './procedural-human.mjs';

const TAU=2*Math.PI,G=9.81,V=(x=0,y=0,z=0)=>new Vector3(x,y,z),UP=V(0,1,0),FWD=V(0,0,1);
const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,ease=t=>{t=clamp(t);return t*t*(3-2*t);},frac=v=>v-Math.floor(v);
const about=(axis,angle)=>new Quaternion().setFromAxisAngle(axis,angle);
const arc=(from,to)=>new Quaternion().setFromUnitVectors(from.clone().normalize(),to.clone().normalize());
const random=seed=>()=>{let t=seed=seed+0x6D2B79F5|0;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
const num=(v,d,min,max,name)=>{v??=d;if(!Number.isFinite(v)||v<min||v>max) throw Error(`${name} must be from ${min} to ${max}.`);return v;};

// ---- skeleton ---------------------------------------------------------------------------------------------------

// lifts: the followers (followers.mjs) that stand between a bone and its parent and turn with it, carrying it along.
function skeleton(rig,lifts=new Map()){
  const byId=new Map(rig.bones.map(b=>[b.id,b])),kids=new Map(rig.bones.map(b=>[b.id,[]])),order=[],local=new Map();
  for(const b of rig.bones){
    if(b.restTransform.scale.some(s=>Math.abs(s-1)>1e-6)) throw Error('Procedural motion needs bones at scale 1.');
    if(b.parentId) kids.get(b.parentId).push(b.id);
  }
  const visit=id=>{order.push(id);kids.get(id).forEach(visit);};rig.bones.filter(b=>!b.parentId).forEach(b=>visit(b.id));
  const reset=()=>{for(const id of order){const r=byId.get(id).restTransform;local.set(id,{p:V(...r.position),q:new Quaternion(...r.quaternion)});}};
  // World place and turn of a bone in the pose as it is now.
  const carried=id=>lifts.has(id)?follow(lifts.get(id),local.get(id).q):null;
  const world=id=>{const chain=[];for(let b=byId.get(id);b;b=byId.get(b.parentId)) chain.push(b.id);const p=V(),q=new Quaternion();for(let i=chain.length-1;i>=0;i--){const l=local.get(chain[i]),lift=carried(chain[i]);if(lift) q.multiply(lift);p.add(l.p.clone().applyQuaternion(q));q.multiply(l.q);}return {p,q};};
  const up=id=>{const q=byId.get(id).parentId?world(byId.get(id).parentId).q:new Quaternion(),lift=carried(id);return lift?q.multiply(lift):q;};
  const turnWorld=(id,delta)=>{const u=up(id),w=u.clone().multiply(local.get(id).q);local.get(id).q.copy(u.invert().multiply(delta.clone().multiply(w))).normalize();};
  const setWorld=(id,q)=>local.get(id).q.copy(up(id).invert().multiply(q)).normalize();
  reset();
  const rest=new Map(order.map(id=>[id,world(id)]));
  return {byId,kids,order,local,lifts,rest,reset,world,turnWorld,setWorld,parent:id=>byId.get(id)?.parentId};
}

// Bends a chain so its last joint reaches a place, with the Gap 5 solvers. `pole` is the side the middle joint bends to.
function reachChain(rig,ids,target,pole,weight=1){
  const points=ids.map(id=>rig.world(id).p.toArray());
  const solved=solveChainIK(points,target.toArray(),{pole:pole?.toArray(),previousMid:points[1],iterations:48,tolerance:1e-5});
  if(!solved.ok) throw Error(solved.issues[0].message);
  for(let i=0;i+1<ids.length;i++){
    const at=rig.world(ids[i]).p,now=rig.world(ids[i+1]).p.sub(at),want=V(...solved.value.points[i+1]).sub(at);
    if(now.lengthSq()>1e-12&&want.lengthSq()>1e-12) rig.turnWorld(ids[i],new Quaternion().slerp(arc(now,want),weight));
  }
}

const chainOf=(rig,ids)=>{
  if(!Array.isArray(ids)||ids.length<3||ids.some((id,i)=>!rig.byId.has(id)||i&&rig.parent(id)!==ids[i-1])) throw Error('A leg or arm chain needs three or more bones, each the child of the one before: '+ids);
  return ids;
};

// Legs found by shape: a chain that ends near the ground, with two bones above it. Toes stay on the foot.
function legsOf(rig){
  const ys=rig.order.map(id=>rig.rest.get(id).p.y),low=Math.min(...ys),tall=Math.max(...ys)-low,near=id=>rig.rest.get(id).p.y<low+.16*tall,out=new Map();
  for(const leaf of rig.order){
    if(rig.kids.get(leaf).length||/tail|wing|tentacle|hem|hair/i.test(leaf)) continue;
    let tip=leaf;while(rig.parent(tip)&&near(rig.parent(tip))) tip=rig.parent(tip);
    const mid=rig.parent(tip),top=mid&&rig.parent(mid);
    // The ankle or wrist may stand well off the ground (paws, hocks), but never near the height of its hip.
    if(top&&rig.parent(top)&&rig.rest.get(tip).p.y-low<.45*(rig.rest.get(top).p.y-low)) out.set(tip,[top,mid,tip]);
  }
  return [...out.values()].map(bones=>({bones}));
}
export const findLegs=rig=>legsOf(skeleton(rig));

function ground(t={kind:'flat'},height){
  if(t.kind==='flat'||!t.kind) return ()=>0;
  if(t.kind==='scene'){if(typeof height!=='function') throw Error('Scene terrain needs the scene\'s geometry.');return height;}
  const start=num(t.start,0,-100,100,'Terrain start');
  if(t.kind==='slope'){const k=Math.tan(num(t.angle,10,-30,30,'Slope angle')*Math.PI/180);return (x,z)=>k*Math.max(0,z-start);}
  if(t.kind==='stairs'){const rise=num(t.rise,.15,-.4,.4,'Stair rise'),run=num(t.run,.3,.1,2,'Stair run');return (x,z)=>z<start?0:rise*(Math.floor((z-start)/run)+1);}
  throw Error('Terrain is flat, slope, stairs or scene.');
}

// The longest run of bones from one end of a rig to the other, head (furthest forward) first.
function longestChain(rig){
  const toRoot=id=>{const out=[];for(;id;id=rig.parent(id)) out.push(id);return out;};
  const leaves=rig.order.filter(id=>!rig.kids.get(id).length).concat(rig.order[0]);
  const long=ids=>ids.slice(1).reduce((n,id,i)=>n+rig.rest.get(id).p.distanceTo(rig.rest.get(ids[i]).p),0);
  let best=[],size=0;
  for(const a of leaves) for(const b of leaves){
    const up=toRoot(a),down=toRoot(b),meet=up.findIndex(id=>down.includes(id));
    const ids=[...up.slice(0,meet+1),...down.slice(0,down.indexOf(up[meet])).reverse()],n=long(ids);
    if(n>size+1e-9){best=ids;size=n;}
  }
  if(best.length<4) return null;
  return rig.rest.get(best[0]).p.z<rig.rest.get(best.at(-1)).p.z?best.reverse():best;
}

// Legless travel: a wave laid along the body's path, which every joint follows in turn, so that nothing slides sideways.
function slither(source,rig,chain,segments,compiled,{fps,land,accel,obstacles,movers}){
  const rest=chain.map(id=>rig.rest.get(id).p),lengths=rest.slice(1).map((p,i)=>Math.hypot(p.x-rest[i].x,p.z-rest[i].z));
  const long=lengths.reduce((a,b)=>a+b,0),wave=.7*long,amp=.09*wave,head=rest[0],floor=Math.min(...rig.order.map(id=>rig.rest.get(id).p.y));
  let path=travel(segments,accel,1/120),closestMover;
  if(obstacles.length||movers.length){
    const body={wide:amp,centre:[head.x,head.z]},steer=steering(obstacles,movers,path.samples,1/120,body);
    if(steer) path=travel(segments,accel,1/120,steer);
    if(movers.length) closestMover=closest(movers,path.at,path.end,body);
  }
  const duration=path.end,N=Math.max(1,Math.round(duration*fps));
  // The track the head draws, as points with their distance along it: first where the body already lies.
  const track=[];let gone=0,last,along=0;
  const push=(x,z,yaw,s)=>{
    const side=amp*Math.sin(TAU*s/wave),p=V(x+side*Math.cos(yaw),0,z-side*Math.sin(yaw));
    if(last){const d=p.distanceTo(last);if(d<1e-7) return;gone+=d;}
    track.push({p,d:gone});last=p;
  };
  const start=path.at(0);
  for(let s=-2*long;s<0;s+=.01) push(head.x+start.x+s*Math.sin(start.yaw),head.z+start.z+s*Math.cos(start.yaw),start.yaw,s);
  // The point of the track a straight distance r behind track index j, searching back.
  const back=(from,j,r)=>{
    while(j>0&&track[j-1].p.distanceTo(from)<r) j--;
    if(!j) return {p:track[0].p,j:0};
    let lo=0,hi=1;const a=track[j].p,b=track[j-1].p;
    for(let n=0;n<20;n++){const m=(lo+hi)/2;if(a.clone().lerp(b,m).distanceTo(from)<r) lo=m;else hi=m;}
    return {p:a.clone().lerp(b,hi),j};
  };
  const keys=new Map(rig.order.map(id=>[id,[]])),index=new Map(chain.map((id,i)=>[id,i]));let previous=start;
  for(let k=0,step=0;k<=N;k++){
    const t=duration*k/N;
    for(;step<=Math.round(t*120);step++){
      const b=path.at(step/120);along+=Math.hypot(b.x-previous.x,b.z-previous.z);previous=b;
      push(head.x+b.x,head.z+b.z,b.yaw,along);
    }
    let j=track.length-1,p=track[j].p;const targets=[p];
    for(const l of lengths){const next=back(p,j,l);p=next.p;j=next.j;targets.push(p);}
    const spots=targets.map((q,i)=>V(q.x,rest[i].y-floor+land(q.x,q.z)+floor,q.z));
    const b=path.at(t);rig.reset();
    const root=rig.local.get(rig.order[0]);root.q.premultiply(about(UP,b.yaw));root.p.add(V(b.x,0,b.z));
    for(const id of rig.order){
      const i=index.get(id);if(i===undefined) continue;
      const parent=rig.parent(id),up=parent?rig.world(parent):{p:V(),q:new Quaternion()};
      rig.local.get(id).p.copy(spots[i].clone().sub(up.p).applyQuaternion(up.q.invert()));
      // Turns towards its neighbour down the tree; the last bone of a branch keeps its parent's turn.
      for(const n of [i-1,i+1]) if(chain[n]&&rig.parent(chain[n])===id){
        rig.turnWorld(id,arc(rig.world(chain[n]).p.sub(rig.world(id).p),spots[n].clone().sub(spots[i])));break;
      }
    }
    for(const [id,list] of keys){
      const l=rig.local.get(id),q=l.q.clone().normalize(),was=list.at(-1)?.transform.quaternion;
      if(was&&q.x*was[0]+q.y*was[1]+q.z*was[2]+q.w*was[3]<0) q.set(-q.x,-q.y,-q.z,-q.w);
      list.push({time:t,transform:{position:l.p.toArray(),quaternion:q.toArray(),scale:[1,1,1]}});
    }
  }
  const tracks=[...keys].map(([id,list])=>createAnimationTrack(id,list));
  return {tracks,duration,fps,ground:land,report:{path:compiled.map(s=>s.name).filter(Boolean),legs:[],legHeight:long/4,steps:0,plants:[],minPlanted:0,stepUp:0,accel,yaw:path.at(duration).yaw,maxDrop:0,short:0,closest:closestMover}};
}

// The first time, not yet in `seen`, that the body walks into a volume or is turned aside by an obstacle.
function sensed(path,end,triggers,seen){
  const clear=Array(triggers.length).fill(true);let free=60;
  for(let i=0,t=0;t<end;t=++i/120){
    const p=path.at(t),hits=[];
    triggers.forEach(({event,box:[x0,z0,x1,z1]},k)=>{const inside=p.x>=x0&&p.x<=x1&&p.z>=z0&&p.z<=z1;if(inside&&clear[k]) hits.push([event,k+'@'+i]);clear[k]=!inside;});
    // Half a second without trouble before being turned aside counts again.
    if(p.blocked){if(free>=60) hits.push(['blocked','blocked@'+i]);free=0;}else free++;
    const hit=hits.find(h=>!seen.has(h[1]));
    if(hit){seen.add(hit[1]);return {event:hit[0],at:t};}
  }
}

// Body travel over time: speed and turn rate approach what each segment asks for no faster than the acceleration.
// steer: procedural-path.mjs's answer to what is in the way, or nothing.
function travel(segments,accel,dt,steer=null){
  const path=[];let x=0,z=0,yaw=0,asked=0,v=0,w=0,turning=0,t=0,end=0;
  for(const s of segments) end+=s.duration;
  const toward=(now,want,most)=>now+clamp(want-now,-most,most);
  for(let i=0;t<=end+3;i++,t=i*dt){
    let at=0,seg=segments.at(-1);for(const s of segments){at+=s.duration;if(t<at){seg=s;break;}}
    path.push({x,z,yaw,v,w,seg});
    let speed=seg.speed;turning=toward(turning,seg.turn*Math.PI/180,4*dt);asked+=turning*dt;w=turning;
    if(steer){
      const {want,heading,room}=steer({x,z,t,v,speed,asked,accel}),to=heading??want,off=Math.atan2(Math.sin(to-yaw),Math.cos(to-yaw));
      path.at(-1).blocked=heading===null||Math.abs(Math.atan2(Math.sin(heading-asked),Math.cos(heading-asked)))>1e-6;
      w=Math.abs(off)<1e-9&&Math.abs(yaw-asked)<1e-9?turning:clamp(off/dt,-2.6,2.6);
      // Slows for a sharp corner, and stops short of what it cannot go round.
      speed=heading===null?0:speed*clamp(1.3-Math.abs(off),.25,1);
      speed=Math.min(speed,Math.sqrt(2*accel*Math.max(0,room-.05)));
    }
    v=toward(v,speed,(steer&&speed<v?4*accel:accel)*dt);
    yaw+=w*dt;x+=v*Math.sin(yaw)*dt;z+=v*Math.cos(yaw)*dt;
  }
  return {end,samples:path,at:time=>{const f=clamp(time/dt,0,path.length-1),i=Math.min(path.length-2,Math.floor(f)),u=f-i,a=path[i],b=path[i+1];return {x:mix(a.x,b.x,u),z:mix(a.z,b.z,u),yaw:mix(a.yaw,b.yaw,u),v:mix(a.v,b.v,u),w:mix(a.w,b.w,u),seg:a.seg,blocked:a.blocked};}};
}

const box=(values,n)=>{ // never below the input: widest neighbour first, then the mean
  const wide=values.map((_,i)=>Math.max(...values.slice(Math.max(0,i-n),i+n+1)));
  return wide.map((_,i)=>{const part=wide.slice(Math.max(0,i-n),i+n+1);return part.reduce((a,b)=>a+b,0)/part.length;});
};
const mean=(values,n)=>values.map((_,i)=>{const part=values.slice(Math.max(0,i-n),i+n+1);return part.reduce((a,b)=>a+b,0)/part.length;});

// Where in the gait cycle each leg touches down. p: its pair, 0 in front; o: 0 on the left, half a cycle on the right.
const GAITS={
  walk:(p,o,pairs)=>pairs===2?(p?0:.75)+o:(p%2?.5:0)+o,
  trot:(p,o,pairs)=>pairs===2?(p?.5:0)+o:(p%2?.5:0)+o,
  pace:(p,o)=>o,
  bound:(p,o,pairs)=>pairs===1?0:p%2?.5:0,
  // Hind feet, then fore feet, each pair a little apart.
  gallop:(p,o,pairs)=>pairs===2?(p?0:.5)+(o?.12:0):p*.3+(o?.12:0)
};
export const gaitNames=['auto',...Object.keys(GAITS)];
const mixPhase=(a,b,t)=>a+(b-a-Math.round(b-a))*t; // the short way round the cycle

// soles (options): {footBoneId:{heel,toe}} how far the sole of a foot without a toe joint reaches behind and ahead of its ankle.
// spec: {gait, segments:[{duration,speed,turn,gesture}], seed, variation, accel, legs:[{bones,phase}], terrain, look:{target,weight},
// aim:[{bone,target,weight}], reach:[{bone,target,weight}], balance, tail, flap:{degrees,hz}, constraints}
// {height}: the ground (x,z)=>y under terrain {kind:'scene'}; {obstacles}: boxes [x0,z0,x1,z1] or outlines [[x,z],…], and
// {movers}: [{radius,step,path:[[x,z],…]}], both kept clear of when spec.avoid (procedural-path.mjs); {followers}: the
// rig's follower definitions; {triggers}: {event, box} volumes that raise their event when the body enters (being turned aside raises "blocked"). Segments may branch and react to events (procedural-behaviour.mjs).
export function proceduralMotion(source,spec={},{height,obstacles=[],movers=[],followers=[],soles={},triggers=[]}={}){
  const rig=skeleton(source,new Map(followers.filter(d=>d.kind==='lift').map(d=>[d.of,d]))),fps=num(spec.fps,30,15,60,'Frame rate'),variation=num(spec.variation,0,0,1,'Variation'),rnd=random(Math.trunc(num(spec.seed,1,0,2**31,'Seed')));
  if(!Array.isArray(spec.segments)||!spec.segments.length||spec.segments.length>32) throw Error('Give 1 to 32 segments.');
  const segmentsOf=compiled=>{
    const segments=compiled.map(s=>({gesture:s.gesture,duration:num(s.duration,undefined,.1,60,'Segment duration'),speed:num(s.speed,0,0,12,'Speed'),turn:num(s.turn,0,-180,180,'Turn')}));
    if(segments.reduce((n,s)=>n+s.duration,0)>60) throw Error('Keep a procedural clip to 60 seconds.');
    return segments;
  };
  let compiled=compileBehaviour(spec),segments=segmentsOf(compiled);
  const legs=(spec.legs??legsOf(rig)).map(l=>({...l,bones:[...chainOf(rig,l.bones)]}));
  const gait=spec.gait??'auto';if(!gaitNames.includes(gait)&&gait!=='slither') throw Error('Gait is '+gaitNames.join(', ')+' or slither.');
  if(!legs.length||gait==='slither'){
    const spine=spec.legs?null:longestChain(rig);
    if(!spine) throw Error('No legs found. Name the leg chains in "legs".');
    return slither(source,rig,spine,segments,compiled,{fps,land:ground(spec.terrain,height),accel:num(spec.accel,2.5,.1,20,'Acceleration'),obstacles:spec.avoid?obstacles:[],movers:spec.avoid?movers:[]});
  }
  const floor=Math.min(...legs.map(l=>rig.rest.get(l.bones.at(-1)).p.y)),land=ground(spec.terrain,height),root=rig.order[0];
  for(const l of legs){
    const pts=l.bones.map(id=>rig.rest.get(id).p);l.foot=pts.at(-1);l.reach=pts.slice(1).reduce((n,p,i)=>n+p.distanceTo(pts[i]),0);l.tall=pts[0].y-floor;
    l.minReach=pts.length===3?Math.abs(pts[0].distanceTo(pts[1])-pts[1].distanceTo(pts[2])):0;
    // Which way the middle joint bends at rest; a straight leg bends its knee forward.
    const line=l.line=pts.at(-1).clone().sub(pts[0]).normalize(),off=pts[1].clone().sub(pts[0]);off.sub(line.clone().multiplyScalar(off.dot(line)));
    l.bend=off.length()>.03*l.reach?off.normalize():FWD.clone();
    // A toe joint ahead of the ankle lets the foot roll: onto the heel when it lands, over the toes before it lifts.
    l.toe=rig.kids.get(l.bones.at(-1)).find(id=>{const d=rig.rest.get(id).p.clone().sub(l.foot);return d.z>.03*l.reach&&d.z>.4*Math.abs(d.y);});
  }
  const L=legs.reduce((n,l)=>n+l.tall,0)/legs.length;if(!(L>1e-3)) throw Error('Legs need height above the ground.');
  // Points of a level foot, from its ankle in the rest pose's axes: heel, toe joint and toe tip. The floor of the rest pose is y = 0.
  for(const l of legs){
    const own=!l.toe&&soles[l.bones.at(-1)];
    const ball=l.toe?rig.rest.get(l.toe).p.clone().sub(l.foot):V(0,-l.foot.y,own?num(own.toe,0,0,L,'Paw reach'):.08*L);
    l.sole={heel:V(0,-l.foot.y,own?num(own.heel,0,-L,L,'Paw heel'):-(l.toe?.4*ball.z:.08*L)),ball,tip:V(ball.x,-l.foot.y,ball.z*(l.toe?1.5:1))};
  }
  // Along the sole, with 4% to spare at both ends so that no toe tip stands right against a riser.
  const under=(leg,u)=>leg.sole.heel.clone().lerp(leg.sole.tip,1.08*u-.04);
  // Whether a level foot put here would straddle a step or a block's edge.
  const straddles=(leg,at,yaw)=>{let last;for(let i=0;i<=8;i++){const p=under(leg,i/8).applyAxisAngle(UP,yaw).add(at),y=land(p.x,p.z);if(i&&Math.abs(y-last)>.05*L) return true;last=y;}return false;};
  // On treads shorter than the foot, its heel or toes may hang over an edge, but no part may be inside a higher step.
  const blocked=(leg,at,yaw)=>{const y=land(at.x,at.z);for(let i=0;i<=8;i++){const p=under(leg,i/8).applyAxisAngle(UP,yaw).add(at);if(land(p.x,p.z)-y>.05*L) return true;}return false;};
  const centre=legs.reduce((a,l)=>a.add(l.foot),V()).divideScalar(legs.length).setY(0);
  const byZ=[...legs].sort((a,b)=>b.foot.z-a.foot.z),pairs=Math.ceil(legs.length/2),hops=legs.length===1,uneven=!!(spec.terrain||height),humanoid=humanLegs(legs);
  byZ.forEach((l,i)=>{
    const p=Math.floor(i/2),o=l.foot.x>0||hops?0:.5,at=name=>hops?0:frac(GAITS[name](p,o,pairs));l.pair=p;
    l.walk=at(gait==='auto'?'walk':gait);l.run=at(gait!=='auto'?gait:pairs===2?'trot':'walk');l.gallop=at(gait!=='auto'?gait:pairs===2?'gallop':'walk');
    if(l.phase!==undefined) l.walk=l.run=l.gallop=num(l.phase,0,0,1,'Phase');
  });

  const accel=num(spec.accel,2.5,.1,20,'Acceleration');
  const wide=Math.max(...legs.map(l=>Math.abs(l.foot.x-centre.x)))+.18*L;
  const body={wide,centre:[centre.x,centre.z]};
  // Keep splayed gaits within a dimensionless speed envelope: above it the short stance height causes rapid
  // target changes and near-folded knees, despite long bones. Preserve requested speed in the authored segments;
  // report a capped baked pace explicitly rather than silently skipping contacts.
  const splayed=pairs===2&&legs.some(l=>l.minReach>.30*l.reach);
  const maxSpeed=pairs>2?1.67*Math.sqrt(G*L):splayed?1.65*Math.sqrt(G*L):Infinity;
  const walk=()=>{
    const pace=Number.isFinite(maxSpeed)?segments.map(s=>({...s,speed:Math.min(s.speed,maxSpeed)})):segments;
    const free=travel(pace,accel,1/120);if(!spec.avoid||!(obstacles.length||movers.length)) return free;
    const steer=steering(obstacles,movers,free.samples,1/120,body);return steer?travel(pace,accel,1/120,steer):free;
  };
  let path=walk();
  // Events from the scene depend on where the body goes, which depends on them: take them one at a time, in order.
  const raised=[];
  if(spec.segments.some(s=>s.on)){
    const inPath=triggers.map(({event,box:[x0,z0,x1,z1]})=>({event,box:[x0-centre.x,z0-centre.z,x1-centre.x,z1-centre.z]})),seen=new Set();
    for(let hit;raised.length<32&&(hit=sensed(path,path.end,inPath,seen));){
      raised.push(hit);compiled=compileBehaviour(spec,raised);segments=segmentsOf(compiled);path=walk();
    }
  }
  const closestMover=spec.avoid&&movers.length?closest(movers,path.at,path.end,body):undefined;
  const duration=path.end,N=Math.max(1,Math.round(duration*fps));
  const bodyAt=t=>{const b=path.at(t),q=about(UP,b.yaw);return {...b,q,place:p=>p.clone().sub(centre).applyQuaternion(q).add(centre).add(V(b.x,0,b.z))};};
  const spot=(leg,t)=>{const b=bodyAt(t),at=b.place(V(leg.foot.x,0,leg.foot.z));at.y=land(at.x,at.z)+leg.foot.y;return {at,yaw:b.yaw};};

  // ---- footfalls
  // A splayed, low body (for example a spider) has long limbs despite its low hip height.
  // Use geometric reach to budget its stride, rather than forcing many very short steps.
  const strideScale=pairs>2?Math.max(L,.70*legs.reduce((n,l)=>n+l.reach,0)/legs.length):L;
  const radius=Math.max(...legs.map(l=>Math.hypot(l.foot.x-centre.x,l.foot.z-centre.z))),state=legs.map(l=>({...spot(l,0),cycle:-1,swing:null}));
  const frames=[],plants=[],open=state.map((s,i)=>({bone:legs[i].bones.at(-1),from:0,at:s.at.toArray()}));
  let phi=0,steps=0,minPlanted=legs.length;
  // A slow turn is a deliberate step, not a walk with tiny forward displacement.
  const smoothTurn=(v,w)=>ease((Math.abs(w)-.3)/.8)*(1-ease(v/.5));
  for(let k=0;k<=N;k++){
    const t=duration*k/N,b=bodyAt(t),speed=Math.max(b.v,Math.abs(b.w)*radius),froude=speed*speed/(G*L),running=ease((froude-.35)/.3);
    // Four legs break from a trot into a gallop when they outgrow it.
    const gallop=gait==='auto'?(pairs===2&&!hops?ease(froude-2):0):gait==='gallop'?1:0;
    const own={walk:.66,trot:.46,pace:.46,bound:.36,gallop:.26}[gait];
    const duty=num(spec.duty,hops?mix(.5,.3,running):own??mix(mix(pairs===1?.6:.66,pairs===1?.28:pairs===2?.46:.55,running),.26,gallop),.2,.9,'Duty');
    const stride=strideScale*clamp((pairs===1?2.1:2.3)*(speed*speed/(G*strideScale))**.3,.4,3);let period=clamp(stride/Math.max(speed,1e-3),.35,1.1);period=Math.min(period,1.1*strideScale/(duty*Math.max(speed,1e-3)));
    const pivot=humanoid?smoothTurn(b.v,b.w):0;
    if(k) phi+=duration/N/period;
    state.forEach((s,i)=>{
      const leg=legs[i],beat=phi+mixPhase(mixPhase(leg.walk,leg.run,running),leg.gallop,gallop),u=frac(beat),cycle=Math.floor(beat);
      // The swing follows the gait clock, so a change of speed never loses a step. Its landing is re-aimed until it touches down.
      const aim=()=>{
        const next=spot(leg,t+(1-(s.swing?.w??0))*(1-duty)*period+duty*period/2),{jx,jz}=s.swing??{jx:0,jz:0};
        next.at.x+=jx;next.at.z+=jz;
        // A walking person's foot lands a little short and trails further, where the raised heel reaches.
        if(leg.toe&&pairs===1){const back=-.06*L*clamp(2*b.v/Math.sqrt(G*L))*(1-running);next.at.x+=back*Math.sin(next.yaw);next.at.z+=back*Math.cos(next.yaw);}
        // A foot never lands across an edge: it goes to the nearest place along its heading that holds all of it.
        if(straddles(leg,next.at,next.yaw)) search:for(const bad of [straddles,blocked]) for(let d=0;d<=60;d++){
          const way=(d%2?-1:1)*Math.ceil(d/2)*.01*L,at=next.at.clone().add(V(0,0,way).applyAxisAngle(UP,next.yaw));
          if(!bad(leg,at,next.yaw)){next.at=at;break search;}
        }
        next.at.y=land(next.at.x,next.at.z)+leg.foot.y;return next;
      };
      if(s.swing){
        // Progress follows the clock but never jumps: a change of gait moves the clock, not the foot.
        const step=duration/N/period/(1-duty),w=s.swing.w;
        s.swing.w=Math.min(1,u>=duty?clamp((u-duty)/(1-duty),w+.5*step,w+1.25*step):w+1.25*step);
        const next=aim();s.swing.to=next.at;s.swing.yaw1=next.yaw;
        if(s.swing.w>=1){s.at=next.at;s.yaw=next.yaw;s.swing=null;open[i]={bone:leg.bones.at(-1),from:t,at:s.at.toArray()};}
      }else if(k&&(u>=duty&&u<duty+.5*(1-duty)&&cycle!==s.cycle||
          Math.hypot(spot(leg,t).at.x-s.at.x,spot(leg,t).at.z-s.at.z)>.6*strideScale|| // left far behind: step early
          pairs===1&&(spot(leg,t).at.x-s.at.x)*Math.sin(b.yaw)+(spot(leg,t).at.z-s.at.z)*Math.cos(b.yaw)>.4*L||
          // Speeding up outruns the clock, so a foot the body has passed does not wait for its turn.
          (pairs===1||b.seg.speed>b.v+.1)&&state.every(o=>!o.swing)&&(spot(leg,t).at.x-s.at.x)*Math.sin(b.yaw)+(spot(leg,t).at.z-s.at.z)*Math.cos(b.yaw)>.34*strideScale)){
        s.cycle=cycle;
        const next=aim(),jitter=.04*L*variation,jx=jitter*(rnd()*2-1),jz=jitter*(rnd()*2-1);
        if(Math.hypot(next.at.x-s.at.x,next.at.z-s.at.z)>.04*L||Math.abs(next.yaw-s.yaw)>.12){
          s.swing={w:0,jx,jz,from:s.at,to:next.at,yaw0:s.yaw,yaw1:next.yaw,lift:L*(hops?.18:mix(mix(.1,.18,pivot),humanoid?mix(.3,.20,ease((b.v-3.2)/2.5)):pairs===1?.3:.18,running))*(1+.2*variation*(rnd()*2-1))};
          plants.push({...open[i],to:t});open[i]=null;steps++;
        }
      }
    });
    const feet=state.map((s,i)=>{
      if(!s.swing) return {at:s.at,yaw:s.yaw,down:true};
      // A running heel kicks up as soon as it leaves, so that both feet are clear of the ground together.
      const {w,from,to,yaw0,yaw1,lift}=s.swing,e=ease(w),at=from.clone().lerp(to,e),arch=pairs>1?Math.sin(Math.PI*w)**1.5:mix(Math.sin(Math.PI*w**mix(1,.65,running)),Math.sin(Math.PI*mix(w,w**.8,running))**2,humanoid?ease((b.v-3.2)/2.5):0);
      at.y=Math.max(at.y,land(at.x,at.z)+legs[i].foot.y)+lift*arch;
      return {at,yaw:mix(yaw0,yaw1,e),down:w<=0}; // the frame a foot lifts still belongs to its stance
    });
    minPlanted=Math.min(minPlanted,feet.filter(f=>f.down).length);
    // A hop carries the body up while its one foot is off the ground.
    const u=frac(phi),air=hops&&u>duty?Math.min(.25*L,G*((1-duty)*period)**2/8)*clamp(2*speed/Math.sqrt(G*L))*4*(u-duty)/(1-duty)*(1-(u-duty)/(1-duty)):0;
    if(air) feet.forEach(f=>f.down||(f.at.y+=air));
    frames.push({t,b,feet,phi,running,gallop,speed,duty,air});
  }
  open.forEach(p=>p&&plants.push({...p,to:duration}));
  // The furthest a foot goes up or down from one footfall to its next: a large one means it walked into something, not over it.
  let stepUp=0;const last=new Map();for(const p of plants){if(last.has(p.bone)) stepUp=Math.max(stepUp,Math.abs(p.at[1]-last.get(p.bone)));last.set(p.bone,p.at[1]);}

  // ---- heel and toe roll, and swings that clear what they cross. Done once the footfalls are all known.
  const level=(at,yaw)=>{ // how the ground under a standing foot leans; a stair edge is not a slope
    const e=.05,n=V(-(land(at.x+e,at.z)-land(at.x-e,at.z))/(2*e),1,-(land(at.x,at.z+e)-land(at.x,at.z-e))/(2*e)).normalize();
    return (n.y>.8?arc(UP,n):new Quaternion()).multiply(about(UP,yaw));
  };
  const rolled=(level,pitch)=>level.clone().multiply(about(V(1,0,0),pitch));
  const runsOf=foot=>{const runs=[];for(let k=0;k<=N;k++) if(foot[k].down){const from=k;while(k<N&&foot[k+1].down) k++;runs.push([from,k]);}return runs;};
  const pivoted=(leg,f,pitch)=>{
    const pivot=pitch<0?leg.sole.heel:leg.sole.ball;
    return pivot.clone().applyQuaternion(f.level).add(f.flat).sub(pivot.clone().applyQuaternion(rolled(f.level,pitch)));
  };
  legs.forEach((leg,i)=>{
    const foot=frames.map(f=>f.feet[i]);
    const stepping=k=>clamp(frames[k].speed/Math.sqrt(G*L)*2);
    for(const [from,to] of runsOf(foot)){
      // Only a foot with a toe joint strikes with its heel; a paw lands flat. Both lift the heel before they leave.
      const n=to-from,strike=from&&leg.toe?-.3*stepping(from)*(1-.7*frames[from].running):0,push=to<N?(leg.toe?.6:.5)*stepping(to):0;
      const n1=strike?Math.min(Math.round(.13*fps),Math.floor(.3*n)):0,n2=push?Math.min(Math.round(.22*fps),Math.floor(.4*n)):0;
      for(let k=from;k<=to;k++){
        const f=foot[k];f.level=level(f.at,f.yaw);f.flat=f.at;
        f.pitch=n1&&k-from<n1?strike*(1-ease((k-from)/n1)):n2&&to-k<n2?push*ease(1-(to-k)/n2):0;
      }
    }
  });

  // ---- upper body
  const named=re=>rig.order.filter(id=>re.test(rig.byId.get(id).name)||re.test(id)),used=new Set(legs.flatMap(l=>l.bones));
  const spine=named(/^(spine\d*|chest)$/i),head=named(/^(neck|head)$/i),arms=named(/^(left|right)?(upperarm|shoulder)(\.[lr])?$/i).filter(id=>!used.has(id)&&rig.kids.get(id).length);
  const tails=named(/^tail/i),wings=named(/wing/i),depth=(id,list)=>{let n=0;for(let p=rig.parent(id);list.includes(p);p=rig.parent(p)) n++;return n;};
  const creatureBiped=pairs===1&&!hops&&legs.every(l=>!l.toe)&&arms.length>0&&named(/^Hips$/).length>0&&root==='Root';
  // Generated six-armed bipeds require distinct vertical arm lanes rather than folding every pair into the
  // same sagittal plane. The ordinary human arm controller does not know about these extra pairs.
  const extraArms=creatureBiped?named(/^(left|right)(mid|low)upperarm$/i).filter(id=>!used.has(id)&&rig.kids.get(id).length):[];
  const tailSway=num(spec.tail,14,0,60,'Tail sway'),flap=num(spec.flap?.degrees,wings.length?8:0,0,80,'Flap'),hz=num(spec.flap?.hz,1.2,.1,6,'Flap rate'),phase0=variation*rnd()*TAU;
  const point=(v,name)=>{if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)) throw Error(name+' needs a target [x,y,z].');return V(...v);};
  const hold=(c,name)=>{if(!rig.byId.has(c.bone)||!rig.parent(c.bone)) throw Error(name+' needs a bone with a parent.');return {bone:c.bone,target:point(c.target,name),weight:num(c.weight,1,0,1,name+' weight')};};
  const look=spec.look&&{target:point(spec.look.target,'Look-at'),weight:num(spec.look.weight,1,0,1,'Look weight')};
  const aim=(spec.aim??[]).map(c=>hold(c,'Aim')),reach=(spec.reach??[]).map(c=>{const h=hold(c,'Reach'),mid=rig.parent(h.bone);return {...h,chain:chainOf(rig,[rig.parent(mid),mid,h.bone])};});
  const balance=num(spec.balance,0,0,1,'Balance');
  const move=(id,q)=>rig.local.get(id).q.multiply(q);
  // A turn given in body axes, applied at a bone however its own axes lie.
  const bend=(id,axis,angle,b)=>rig.turnWorld(id,about(axis.clone().applyQuaternion(b.q),angle));
  const side=id=>Math.sign(rig.rest.get(id).p.x-centre.x)||1;

  let segStart=0;const spans=segments.map(s=>({...s,from:segStart,to:segStart+=s.duration}));
  function gesture(t,b){
    const s=spans.find(s=>t<s.to)??spans.at(-1);if(!s.gesture) return;
    const u=clamp((t-s.from)/s.duration),on=ease(u/.25)*(1-ease((u-.75)/.25));
    if(s.gesture==='nod') head.forEach(id=>bend(id,V(1,0,0),.22*on*Math.sin(TAU*2*u),b));
    else if(s.gesture==='shake') head.forEach(id=>bend(id,UP,.3*on*Math.sin(TAU*2*u),b));
    else if(s.gesture==='flinch'){const hit=ease(u/.08)*(1-ease((u-.12)/.6));spine.forEach(id=>bend(id,V(1,0,0),-.25*hit,b));head.forEach(id=>bend(id,UP,.25*hit,b));}
    else if(s.gesture==='wave'){
      const arm=arms.at(-1),elbow=arm&&rig.kids.get(arm)[0],hand=elbow&&rig.kids.get(elbow)[0];if(!hand) return;
      const x=side(arm),aimAt=(id,child,way)=>{const now=rig.world(child).p.sub(rig.world(id).p);rig.turnWorld(id,new Quaternion().slerp(arc(now,way.applyQuaternion(b.q)),on));};
      aimAt(arm,elbow,V(x,.25,.2));const swing=.5*Math.sin(TAU*3*u);aimAt(elbow,hand,V(x*swing,1,.15));
    }else throw Error('Gestures are wave, nod, shake and flinch.');
  }

  const copy=()=>new Map([...rig.local].map(([id,l])=>[id,{p:l.p.clone(),q:l.q.clone()}]));
  // Targets and constraints are places in the scene, so they are solved where the body ends up.
  // A carried bone moves as it turns, so a target behind one is closed in on by solving again from where it got to.
  function solve(ids,weight,once){
    if(!ids.some(id=>rig.lifts.has(id))) return once(weight);
    const before=ids.map(id=>rig.local.get(id).q.clone());
    for(let i=0;i<8;i++) once(1);
    ids.forEach((id,i)=>rig.local.get(id).q.copy(before[i].slerp(rig.local.get(id).q,weight)));
  }
  function held(b){
    if(look&&head.length){
      // Shared by neck and head, never further than 70 degrees from straight ahead. The last joint closes what is left.
      for(const [i,id] of head.entries()){
        const w=rig.world(id),ahead=FWD.clone().applyQuaternion(b.q),now=FWD.clone().applyQuaternion(w.q.multiply(rig.rest.get(id).q.clone().invert()));
        const want=V(...clampConeDirection(look.target.clone().sub(w.p).normalize().toArray(),ahead.toArray(),1.22));
        rig.turnWorld(id,new Quaternion().slerp(arc(now,want),look.weight/(head.length-i)));
      }
    }
    for(const a of aim){const p=rig.parent(a.bone);solve([p],a.weight,w=>{const at=rig.world(p).p;rig.turnWorld(p,new Quaternion().slerp(arc(rig.world(a.bone).p.sub(at),a.target.clone().sub(at)),w));});}
    for(const c of reach){const [a,mid]=c.chain,pole=rig.world(mid).p.add(V(side(a)*L,-L,-L).applyQuaternion(b.q));solve(c.chain,c.weight,w=>reachChain(rig,c.chain,c.target,pole,w));}
    if(spec.constraints?.length){
      const solved=evaluateConstraints(source,new Map([...rig.local].map(([id,l])=>[id,{position:l.p.toArray(),quaternion:l.q.toArray(),scale:[1,1,1]}])),spec.constraints);
      if(!solved.ok) throw Error(solved.issues[0].message);
      for(const [id,tr] of solved.value.poseMap){rig.local.get(id).p.fromArray(tr.position);rig.local.get(id).q.fromArray(tr.quaternion);}
    }
  }

  const upper=frames.map(({t,b,phi,running,gallop,speed,duty,air})=>{
    rig.reset();
    const r=rig.local.get(root),stepping=clamp(speed/Math.sqrt(G*L)*2),breath=Math.sin(TAU*t/3.6+phase0);
    r.p.copy(b.place(r.p));r.q.premultiply(b.q);
    // Two legs: a walker is highest at mid-stance, a runner lowest there and highest in flight.
    // A walker's rise over the straight leg comes from the legs' own reach.
    r.p.y+=air+(hops?0:stepping*L*(pairs===1?-.035*running*Math.cos(TAU*(2*phi-duty)):mix(mix(.015,.035,running)*Math.sin(TAU*2*phi),.05*Math.cos(TAU*phi),gallop)));
    if(!humanoid) spine.forEach(id=>bend(id,V(1,0,0),(.02*breath*(1-stepping)+(pairs===1?.14*running:0))/spine.length,b));
    // A gallop or bound gathers and stretches the back once a stride.
    const flex=stepping*(gait==='bound'?1:gallop)*.22*Math.cos(TAU*phi);
    if(flex){spine.forEach(id=>bend(id,V(1,0,0),flex/spine.length,b));head.forEach(id=>bend(id,V(1,0,0),-.6*flex/head.length,b));}
    // Independent spine/neck counter-motion for creatures: coherent weight shifts, not an idle rigid trunk.
    if(pairs>1||creatureBiped){
      const wave=Math.sin(TAU*phi),beat=Math.sin(TAU*2*phi),turn=clamp(b.w,-1,1);
      const sway=stepping*(pairs>2?.09:.07)*wave,
        pitch=stepping*(pairs>2?.08:.07)*beat+(creatureBiped?.68*running:0);
      spine.forEach(id=>{bend(id,V(1,0,0),pitch/Math.max(1,spine.length),b);bend(id,V(0,0,1),sway/Math.max(1,spine.length),b);bend(id,UP,.04*turn/Math.max(1,spine.length),b);});
      head.forEach((id,i)=>{const follow=Math.sin(TAU*phi-.65*(i+1));bend(id,V(1,0,0),stepping*.07*follow-(creatureBiped?.13*running:0),b);bend(id,UP,-.05*turn+.025*stepping*wave,b);});
    }
    if(extraArms.length){
      // Work in current torso axes, preserving lanes as the body leans. Separate elevations and small lateral
      // reaches keep the middle/lower arms from crossing, while opposite sides counter-swing the stride.
      for(const id of [...arms,...extraArms]){
        const elbow=rig.kids.get(id)[0],hand=rig.kids.get(elbow)[0],x=side(id),tier=/low/i.test(id)?2:/mid/i.test(id)?1:0;
        if(!hand) continue;
        const swing=x*Math.sin(TAU*phi-tier*.72),amp=stepping*mix(.16,.30,running),
          frame=rig.world(rig.parent(id)).q.multiply(rig.rest.get(rig.parent(id)).q.clone().invert()),
          turn=(bone,child,dir)=>rig.turnWorld(bone,arc(rig.world(child).p.sub(rig.world(bone).p),dir.applyQuaternion(frame)));
        // Upper arms hover high, middle arms extend broadly, low arms drive the run. Elbows lead wrists.
        turn(id,elbow,V(x*[.92,.82,.60][tier],[.09,-.30,-.85][tier],amp*swing));
        turn(elbow,hand,V(x*[.36,.70,.40][tier],[.92,-.05,-.78][tier],.24+amp*swing));
      }
    }
    else if(humanoid)humanUpper({rig,spine,head,arms,side,bend,body:b,phase:phi,stepping,running,speed:b.v,breath});
    else for(const id of arms){
      const elbow=rig.kids.get(id)[0],now=rig.world(elbow).p.sub(rig.world(id).p).normalize(),x=side(id);
      if(now.y>-.6) rig.turnWorld(id,arc(now,V(x*.18,-1,0).applyQuaternion(b.q))); // arms held out come down
      const swing=x*Math.cos(TAU*phi),amount=clamp(1.3*stepping);
      bend(id,V(1,0,0),mix(.55,.75,running)*amount*swing,b);
      // The elbow folds as the arm comes forward.
      bend(elbow,V(1,0,0),-1.4*running-(1-running)*amount*(.15+.45*Math.max(0,-swing)),b);
    }
    // Two waves are blended, not their phases: the clocks can be many turns apart, which would whip the tail round at every start.
    for(const id of tails){const wave=c=>Math.sin(TAU*c-.9*depth(id,tails));bend(id,UP,tailSway*Math.PI/180*(.4+.6*stepping)*mix(wave(.4*t),wave(phi),stepping)-clamp(b.w,-1,1)*.12,b);}
    for(const id of wings) bend(id,FWD,side(id)*flap*Math.PI/180*Math.sin(TAU*hz*t-.8*depth(id,wings)),b);
    gesture(t,b);
    const base=copy();
    held(b);
    let lean=[0,0];
    if(balance){ // the body's mass over the standing feet; mass is taken to lie along the bones
      const com=V();let mass=0;for(const id of rig.order){const p=rig.parent(id);if(!p) continue;const a=rig.world(p).p,c=rig.world(id).p,m=a.distanceTo(c);com.addScaledVector(a.add(c),m/2);mass+=m;}
      com.divideScalar(mass||1);const at=b.place(centre.clone());
      lean=[clamp((at.x-com.x)*balance,-.2*L,.2*L),clamp((at.z-com.z)*balance,-.2*L,.2*L)];
    }
    return {pose:base,lean};
  });
  const leanX=mean(upper.map(u=>u.lean[0]),4),leanZ=mean(upper.map(u=>u.lean[1]),4);
  const rise=mean(frames.map(f=>f.feet.reduce((n,x)=>n+land(x.at.x,x.at.z),0)/legs.length),6);
  const pose=(k,down=0)=>{for(const [id,l] of upper[k].pose){rig.local.get(id).p.copy(l.p);rig.local.get(id).q.copy(l.q);}const r=rig.local.get(root).p;r.x+=leanX[k];r.z+=leanZ[k];r.y+=rise[k]-down;held(frames[k].b);};

  // ---- a trailing heel rises as far as it must for the hips to stay high
  const want=frames.map((f,k)=>{pose(k);return legs.map((leg,i)=>{
    const foot=f.feet[i];if(!foot.down||foot.pitch<0) return foot.pitch??0;
    const hip=rig.world(leg.bones[0]).p;hip.y-=mix(.035,.05,f.running)*L;
    const far=p=>hip.distanceTo(pivoted(leg,foot,p))>.998*leg.reach;
    const behind=(foot.flat.x-hip.x)*Math.sin(f.b.yaw)+(foot.flat.z-hip.z)*Math.cos(f.b.yaw)<0;
    if(!behind||!far(foot.pitch)) return foot.pitch;
    let low=foot.pitch,high=1;for(let n=0;n<12;n++){const mid=(low+high)/2;if(far(mid)) low=mid;else high=mid;}
    return high;
  });});
  const contacts=[];
  legs.forEach((leg,i)=>{
    const foot=frames.map(f=>f.feet[i]),bone=leg.bones.at(-1),runs=runsOf(foot);
    for(const [from,to] of runs){
      const smooth=box(want.slice(from,to+1).map(w=>w[i]),1);
      for(let k=from;k<=to;k++){
        const f=foot[k];if(f.pitch>=0&&k>from) f.pitch=Math.max(f.pitch,smooth[k-from]);
        // Strongly unequal limb segments have a nonzero minimum reach: rolling a long crawler paw over its tip
        // can lift the ankle into that forbidden inner sphere. Reduce roll while retaining the exact world pivot.
        if(pairs>1&&leg.minReach>.2*leg.reach&&f.pitch>0){
          pose(k);const hip=rig.world(leg.bones[0]).p,min=leg.minReach+.12*L;
          if(hip.distanceTo(pivoted(leg,f,f.pitch))<min){
            let lo=0,hi=f.pitch;for(let n=0;n<12;n++){const m=(lo+hi)/2;if(hip.distanceTo(pivoted(leg,f,m))>=min) lo=m;else hi=m;}f.pitch=lo;
          }
        }
        f.toe=Math.min(f.pitch,0);f.at=f.pitch?pivoted(leg,f,f.pitch):f.flat;
      }
      // What holds still: the heel while the toes are up, the ankle while flat, the ball (or paw tip) while the heel is up.
      const local=p=>p.clone().applyQuaternion(rig.rest.get(bone).q.clone().invert()).toArray();
      for(const side of [-1,0,1]) for(let k=from;k<=to;k++){
        const is=j=>Math.sign(foot[j].pitch)===side;if(!is(k)) continue;
        let a=k;while(k<to&&is(k+1)) k++;let z=k;
        // A flat frame next to a roll also holds that roll's pivot.
        if(side){if(a>from&&!foot[a-1].pitch) a--;if(z<to&&!foot[z+1].pitch) z++;}
        if(z===a) continue;
        const at=p=>p.clone().applyQuaternion(foot[a].level).add(foot[a].flat).toArray();
        const [id,offset,place]=!side?[bone,[0,0,0],foot[a].flat.toArray()]:side<0?[bone,local(leg.sole.heel),at(leg.sole.heel)]:
          leg.toe?[leg.toe,[0,0,0],at(leg.sole.ball)]:[bone,local(leg.sole.ball),at(leg.sole.ball)];
        contacts.push({bone:id,from:frames[a].t,to:frames[z].t,local:offset,at:place});
      }
    }
    // The swing between two stances turns from one roll to the next, and rises early enough for its whole sole.
    for(let r=1;r<runs.length+1;r++){
      const a=runs[r-1][1],z=runs[r]?.[0]??N+1;if(z-a<2) continue;
      // On uneven ground a swing the clip cuts short still heads for its foothold, so its last frames do not jump.
      const cut=z>N&&uneven?state[i].swing:null,span=cut?Math.max(z-a,(N-a)/cut.w):z-a;
      const start=foot[a],end=foot[z]??(cut?{at:cut.to,yaw:cut.yaw1,pitch:0}:{pitch:0}),y=[];
      // Reconstruct a complete swing from its immutable stance endpoints. Changing the predicted target every
      // planning step caused a late foot lurch. A smooth arc has zero vertical velocity at lift and touchdown.
      const creatureSwing=(pairs>1||uneven)&&(z<=N||!!cut);
      const targetStart=start.flat??start.at,targetEnd=end.flat??end.at;
      const lift=creatureSwing?Math.max(0,...foot.slice(a+1,z).map(f=>f.at.y-Math.max(targetStart.y,targetEnd.y,land(f.at.x,f.at.z)+leg.foot.y))):0;
      const sprint=humanoid&&z<=N?ease((frames[a].b.v-3.2)/2.5):0;
      const clearance=sprint?Math.max(0,...foot.slice(a+1,z).map(f=>f.at.y-mix(start.flat?.y??start.at.y,end.flat?.y??end.at.y,.5))):0;
      // Up a step the foot rises before it goes forward; down a step it goes forward before it sinks.
      const step=creatureSwing&&uneven?targetEnd.y-targetStart.y:0,climbs=Math.abs(step)>.05*L?Math.sign(step):0,wait=climbs?.2:0;
      // The swing sets off from where the roll left the ankle and arrives where the next one starts.
      const off=f=>f.flat?f.at.clone().sub(f.flat):V(),left=off(start),next=off(end);
      for(let k=a+1;k<Math.min(z,N+1);k++){
        const f=foot[k],w=(k-a)/span,early=ease(w/(1-wait)),late=ease((w-wait)/(1-wait)),u=climbs>0?late:climbs<0?early:ease(w);
        if(creatureSwing){
          f.at=targetStart.clone().lerp(targetEnd,u);f.at.y=mix(targetStart.y,targetEnd.y,climbs>0?early:climbs<0?late:u);f.at.y=Math.max(f.at.y,land(f.at.x,f.at.z)+leg.foot.y)+lift*Math.sin(Math.PI*w)**2;
          f.yaw=mix(start.yaw,end.yaw,u);
        }
        f.at=f.at.clone().addScaledVector(left,1-u).addScaledVector(next,u);
        if(sprint){const eased=u*.85+w*.15,target=start.at.clone().lerp(end.at,eased);target.y=mix(start.at.y,end.at.y,u)+clearance*Math.sin(Math.PI*w)**2;f.at.lerp(target,sprint);}
        f.level=level(f.at,f.yaw);f.pitch=mix(start.pitch,end.pitch,u);f.toe=mix(0,end.toe??0,u);
      }
      for(let k=a+1;k<Math.min(z,N+1);k++){
        const f=foot[k],turn=rolled(f.level,f.pitch),{heel,ball,tip}=leg.sole,inner=ease(4*Math.min(k-a,a+span-k)/span);
        // A last point ahead of the toes, allowed lower by its distance, keeps the shin behind an edge.
        const points=[heel,heel.clone().lerp(ball,.5),ball].map(p=>p.clone().applyQuaternion(turn));
        // The toes turn on their own joint: they stay flat while the heel is up.
        points.push(tip.clone().sub(ball).applyQuaternion(leg.toe?rolled(f.level,f.toe):turn).add(points[2]));
        points.push(points.at(-1).clone().addScaledVector(FWD.clone().applyQuaternion(f.level),.6*tip.z));
        const lack=at=>Math.max(...points.map((p,j)=>land(at.x+p.x,at.z+p.z)-p.y-at.y-(j===4?.55*tip.z+(1-inner)*L:0)));
        // On the way to each neighbour too, or a quick foot cuts the edge between two keys. A planted neighbour cannot rise, so this one rises for both.
        const way=n=>foot[n]?Math.max(...(uneven?[.25,.5,.75]:[.5]).map(u=>lack(f.at.clone().lerp(foot[n].at,u))/(n===a||n===z?1-u:1))):0;
        y.push(Math.max(0,lack(f.at),way(k-1),way(k+1)));
      }
      // Only what the swing lacks is added, spread over its neighbours so that the foot does not hop at the edge.
      const extra=box([0,...y,0],3);
      for(let k=a+1;k<Math.min(z,N+1);k++) foot[k].at=foot[k].at.clone().setY(foot[k].at.y+Math.max(y[k-a-1],extra[k-a]*ease(Math.min(k-a,a+span-k)/4)));
    }
  });

  // ---- hips low enough for every foot, then the legs
  const need=frames.map(({feet},k)=>{
    pose(k);
    // At sprint speed leave a small flexion reserve even as a leg comes off support: near-straight
    // IK amplifies a small change in ankle position into a large knee acceleration. Fade the reserve
    // and airborne reach assistance in with actual speed, so jogging and walk contacts are untouched.
    const sprint=humanoid?ease((frames[k].b.v-3.2)/2.5):0;
    return Math.max(0,...legs.map((l,i)=>{const weight=feet[i].down||uneven?1:sprint;if(!weight)return 0;const h=rig.world(l.bones[0]).p,f=feet[i].at,d=Math.hypot(h.x-f.x,h.z-f.z),R=mix(.998,.965,sprint)*l.reach;return weight*(d<R?h.y-f.y-Math.sqrt(R*R-d*d):h.y-f.y-.2*l.reach);}));
  });
  const drop=box(need,uneven?5:1),keys=new Map(rig.order.map(id=>[id,[]]));let short=0;
  frames.forEach(({t,b,feet},k)=>{
    pose(k,drop[k]);
    legs.forEach((leg,i)=>{
      // The knee's side turns with the leg's own line, so it cannot flip when the leg swings towards that side.
      const f=feet[i],hip=rig.world(leg.bones[0]).p,turn=arc(leg.line.clone().applyQuaternion(b.q),f.at.clone().sub(hip));
      const pole=hip.clone().addScaledVector(leg.bend.clone().applyQuaternion(b.q).applyQuaternion(turn),2*leg.reach);
      reachChain(rig,leg.bones,f.at,pole);
      if(f.down) short=Math.max(short,rig.world(leg.bones.at(-1)).p.distanceTo(f.at));
      // The sole stays level with the ground it stands on, keeps the heading it landed with, and rolls from heel to toe.
      rig.setWorld(leg.bones.at(-1),rolled(f.level,f.pitch).multiply(rig.rest.get(leg.bones.at(-1)).q));
      if(leg.toe) rig.setWorld(leg.toe,rolled(f.level,f.toe??0).multiply(rig.rest.get(leg.toe).q));
    });
    for(const [id,list] of keys){
      const l=rig.local.get(id),q=l.q.clone().normalize(),last=list.at(-1)?.transform.quaternion;
      if(last&&q.x*last[0]+q.y*last[1]+q.z*last[2]+q.w*last[3]<0) q.set(-q.x,-q.y,-q.z,-q.w);
      list.push({time:t,transform:{position:l.p.toArray(),quaternion:q.toArray(),scale:[1,1,1]}});
    }
  });
  // A bone that never moves needs only its ends.
  const still=list=>list.every(k=>k.transform.position.every((v,i)=>Math.abs(v-list[0].transform.position[i])<1e-9)&&k.transform.quaternion.every((v,i)=>Math.abs(v-list[0].transform.quaternion[i])<1e-9));
  const tracks=[...keys].map(([id,list])=>createAnimationTrack(id,still(list)?[list[0],list.at(-1)]:list));
  return {tracks,duration,fps,ground:land,report:{events:raised,path:compiled.map(s=>s.name).filter(Boolean),legs:legs.map(l=>l.bones),legHeight:L,steps,plants:contacts,minPlanted,stepUp,accel,yaw:frames.at(-1).b.yaw,maxDrop:Math.max(...drop),short,closest:closestMover,speedLimit:segments.some(s=>s.speed>maxSpeed)?maxSpeed:null}};
}
