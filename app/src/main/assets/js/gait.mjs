// Motion for anything whose bones rest without rotation: generated creatures and people. Feet that stand on the ground at rest
// are held there by inverse kinematics. While a foot stands it moves back exactly as fast as the body would travel, so a game
// that moves the character at `speed` sees it planted. Clips stay in place and close their loops.
import {AnimationClip,Euler,Quaternion,QuaternionKeyframeTrack,Vector3,VectorKeyframeTrack} from '../vendor/three/build/three.module.js';
import {bakeSprings,clipPose,prepareSprings,springTracks} from './springs.mjs';

const TAU=2*Math.PI,RATE=30,onGrid=seconds=>Math.round(seconds*RATE)/RATE,clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,ease=t=>{t=clamp(t);return t*t*(3-2*t);};
const turn=(x=0,y=0,z=0)=>new Quaternion().setFromEuler(new Euler(x,y,z)),wave=(t,phase=0)=>Math.sin(TAU*(t+phase)),V=(x=0,y=0,z=0)=>new Vector3(x,y,z);
// Up from a to b, held to c, down to d.
const pulse=(t,a,b,c,d)=>ease((t-a)/(b-a))*(1-ease((t-c)/(d-c)));

// ---- skeleton ---------------------------------------------------------------------------------------------------

// list: [id, parent, place at rest], parents first.
function skeleton(list){
  const bones=new Map(list.map(([id,parent,at])=>[id,{id,parent,at:V(...at)}])),turns=new Map(),move=V(),root=list[0][0];
  for(const b of bones.values()) b.offset=b.parent?b.at.clone().sub(bones.get(b.parent).at):b.at.clone();
  const world=id=>{const b=bones.get(id),up=b.parent?world(b.parent):{p:V(),q:new Quaternion()},p=b.offset.clone();if(id===root) p.add(move);return {p:p.applyQuaternion(up.q).add(up.p),q:up.q.clone().multiply(turns.get(id)??new Quaternion())};};
  const set=(id,q)=>{if(bones.has(id)) turns.set(id,q);};
  // Turns a bone so that the line to its end swings part of the way from where the parent holds it towards a direction.
  const aim=(id,end,way,share)=>{const up=world(bones.get(id).parent).q,now=bones.get(end).at.clone().sub(bones.get(id).at).applyQuaternion(up).normalize(),part=new Quaternion().slerp(new Quaternion().setFromUnitVectors(now,way.clone().normalize()),share);set(id,up.clone().invert().multiply(part).multiply(up));};
  return {bones,root,move,turns,world,has:id=>bones.has(id),at:id=>bones.get(id).at,set,aim,reset(){turns.clear();move.set(0,0,0);}};
}

// Bends a two-bone limb so that its third joint reaches a place, in the plane it bends in at rest. `splay` then swings the middle
// joint away from the body about the line from first to last joint, which keeps limbs out of the trunk.
function limbOf(rig,[upper,lower,foot],s=1,axis=V(1,0,0)){
  const H=rig.at(upper),K=rig.at(lower),A=rig.at(foot),line=A.clone().sub(H),a=K.distanceTo(H),b=A.distanceTo(K),d0=line.length(),n=line.clone().cross(K.clone().sub(H));
  if(n.length()<.03*a*d0) n.copy(axis);n.normalize();
  const angles=d=>[Math.acos(clamp((a*a+d*d-b*b)/(2*a*d),-1,1)),Math.acos(clamp((a*a+b*b-d*d)/(2*a*b),-1,1))],[hip0,knee0]=angles(d0),most=a+b;
  const flat=v=>v.sub(line.clone().multiplyScalar(v.dot(line)/(d0*d0))),knee=flat(K.clone().sub(H)),out=flat(V(s)),side=line.dot(knee.clone().cross(out))/d0,room=Math.atan2(Math.abs(side),knee.dot(out));
  return {upper,lower,foot,most,rest:A.clone(),need:target=>target.distanceTo(rig.world(upper).p)/most,
    reach(target,footTurn,splay=0){
      const {p}=rig.world(upper),up=rig.world(rig.bones.get(upper).parent).q,want=target.clone().sub(p).applyQuaternion(up.clone().invert()),d=clamp(want.length(),Math.abs(a-b)*1.02+1e-4,most*.9995),[hip,knee]=angles(d);
      const swing=new Quaternion().setFromUnitVectors(line.clone().normalize(),want.normalize()),wide=new Quaternion().setFromAxisAngle(want,Math.sign(side)*Math.min(splay,room));
      rig.set(upper,wide.multiply(swing).multiply(new Quaternion().setFromAxisAngle(n,hip-hip0)));rig.set(lower,new Quaternion().setFromAxisAngle(n,knee-knee0));
      rig.set(foot,rig.world(lower).q.invert().multiply(footTurn));
    }};
}

// Plays fn over a clip and records every bone. fn poses the rig for a share of the clip from 0 to 1.
function record(rig,seconds,fn,rate=RATE){
  const duration=onGrid(seconds),N=Math.round(duration*rate),times=Array.from({length:N+1},(_,k)=>Math.fround(duration*k/N)),turns=new Map(),places=[];
  for(let k=0;k<=N;k++){
    rig.reset();fn(k/N);
    for(const id of rig.bones.keys()){
      const q=(rig.turns.get(id)??new Quaternion()).clone();let list=turns.get(id);if(!list) turns.set(id,list=[]);
      if(list.length&&list.at(-1).dot(q)<0) q.set(-q.x,-q.y,-q.z,-q.w);list.push(q);
    }
    places.push(rig.move.clone().add(rig.bones.get(rig.root).offset));
  }
  for(const [id,list] of turns) if(list.every(q=>Math.abs(q.w)>1-1e-10)) turns.delete(id);
  return {duration,times,turns,places};
}

// ---- walking ----------------------------------------------------------------------------------------------------

// One foot through a cycle. u from 0: it lands, stands until `duty`, then swings forward again.
function footAt(leg,u,{duty,travel,lift,roll}){
  let z,y=0,pitch;
  if(u<duty){const s=u/duty;z=travel*(.5-s);pitch=roll(s);}
  else{
    // The swing leaves and lands with the speed of the ground, so nothing jerks.
    const w=(u-duty)/(1-duty),slope=-travel*(1-duty)/duty,w2=w*w,w3=w2*w;
    z=-travel/2*(2*w3-3*w2+1)+slope*(w3-2*w2+w)+travel/2*(3*w2-2*w3)+slope*(w3-w2);y=lift*(4*w*(1-w))**1.15*mix(1.12,.88,w); // picked up and put down smartly, so it does not skim the ground
    pitch=mix(roll(1),roll(0),ease(w*1.15))+leg.drag*Math.sin(Math.PI*w)*(1-w);
  }
  // Heel up turns around the ball, toes up around the heel.
  const spin=turn(pitch),pivot=pitch>0?leg.ball:leg.heel,at=leg.limb.rest.clone().sub(pivot).applyQuaternion(spin).add(pivot);
  // A leg that bends above the hip folds into the trunk when its foot comes up, so that foot swings out instead.
  at.x+=leg.shift+(leg.high?1.3*leg.s*y*y/lift:0);at.y+=y*(leg.lift??1)*(leg.high?.6:1);at.z+=z+(leg.back??0);
  return {at,spin,pitch,down:u<duty};
}

// legs: [{limb, ball, heel, phase, shift, drag, toe}]
function walk(rig,legs,o,body){
  const duration=onGrid(o.duration),speed=o.travel/(o.duty*duration),step=(c,drop)=>{
    body(c);rig.move.y-=drop;
    return legs.map(leg=>[leg,footAt(leg,(c+leg.phase)%1,o)]);
  };
  // Sink the hips until every foot can be reached.
  let drop=0;for(;drop<.35*o.tall;drop+=.004*o.tall){let ok=true;for(let k=0;k<24&&ok;k++){rig.reset();for(const [leg,f] of step(k/24,drop)) if(leg.limb.need(f.at)>.992) ok=false;}if(ok) break;}
  const made=record(rig,duration,c=>{
    for(const [leg,f] of step(c%1,drop)){leg.limb.reach(f.at,f.spin,leg.splay);if(leg.toe) rig.set(leg.toe,turn(-Math.max(0,f.pitch)*(f.down?1:1-ease(((c+leg.phase)%1-o.duty)/(1-o.duty)*3))));}
    o.after?.(c%1);
  });
  return {...made,speed};
}

// ---- creatures --------------------------------------------------------------------------------------------------

const SIDES=[['Left',1],['Right',-1]];
// What a generated creature can do, from the names of its bones and where its skin touches the ground.
function creature(body){
  const list=body.skeleton.bones.filter(b=>b.name!=='Root').map(b=>[b.name,b.parent?.isBone&&b.parent.name!=='Root'?b.parent.name:null,b.getWorldPosition(V()).toArray()]),rig=skeleton(list);
  const {position:p,skinIndex:j,skinWeight:w}=body.geometry.attributes,low=new Map();
  for(let i=0;i<p.count;i++) for(let k=0;k<4;k++) if(w.getComponent(i,k)>.6){const name=body.skeleton.bones[j.getComponent(i,k)].name;if(!low.has(name)) low.set(name,[]);low.get(name).push(V().fromBufferAttribute(p,i));}
  const hips=rig.at('Hips').y,limbs=[];
  for(const [side,s] of SIDES) for(const [kind,ids] of [['arm',['UpperArm','Forearm','Hand']],['arm',['MidUpperArm','MidForearm','MidHand']],['arm',['LowUpperArm','LowForearm','LowHand']],['leg',['Thigh','Shin','Foot']]]){
    const bones=ids.map(n=>side+n);if(!bones.every(rig.has)) continue;
    const skin=low.get(bones[2])??[],floor=Math.min(...skin.map(v=>v.y)),sole=skin.filter(v=>v.y<floor+.03*hips),ground=floor<.12*hips,centre=sole.reduce((a,v)=>a.add(v),V()).divideScalar(sole.length||1);
    limbs.push({side,s,kind,bones,limb:limbOf(rig,bones,s),ground,ball:V(centre.x,floor,centre.z),heel:V(centre.x,floor,centre.z),shift:0,back:0,splay:0,drag:.5,z:rig.at(bones[0]).z,high:rig.at(bones[1]).y>rig.at(bones[0]).y});
  }
  // Pairs from front to back. An uneven body still walks in pairs.
  const pair=l=>l.bones[2].slice(l.side.length),spot=new Map();for(const l of limbs) if(l.ground) spot.set(pair(l),(spot.get(pair(l))??0)+l.z);
  const order=[...spot].sort((a,b)=>b[1]-a[1]).map(([k])=>k);for(const l of limbs) l.pair=order.indexOf(pair(l));
  return {rig,hips,limbs,pairs:order.length,legs:limbs.filter(l=>l.ground),arms:limbs.filter(l=>!l.ground),wings:rig.has('LeftWing')};
}

// When each foot lands, and where. At speed the hind feet land outside the front ones, which keeps them apart when the back curls.
function phases(legs,pairs,run,L){
  for(const l of legs){
    const p=l.pair,left=l.s>0;
    if(pairs===1) l.phase=left?0:.5;
    else if(pairs===2){l.phase=run?(p?0:.5)+(left?0:.12):(p?0:.75)+(left?0:.5);l.shift=run?l.s*L*(p?.13:-.04):0;l.back=run?L*(p?-.16:.08):0;l.splay=run?(p?.7:.45):p?.15:.2;l.lift=run&&p?.6:1;}
    else l.phase=(p%2?.5:0)+(left?0:.5)+p*.03;
  }
}

// Clips for one creature: {name: {duration, times, turns, places, speed, planted}}.
export function creatureMotion(body){
  const c=creature(body),{rig,hips:L,limbs,legs,arms,wings}=c,out={},upright=legs.length<=2,many=legs.length>4,lean=(x,y=0,z=0)=>{rig.set('Spine',turn(x*.5,y*.5,z*.5));rig.set('Chest',turn(x*.5,y*.5,z*.5));};
  // Head and neck undo most of what the trunk does, so the eyes stay on their prey.
  const steady=(x=0,y=0,share=.75)=>{const q=rig.world('Chest').q.invert(),half=new Quaternion().slerp(q,share/2);rig.set('Neck',half.clone().multiply(turn(x/2,y/2)));rig.set('Head',half.multiply(turn(x/2,y/2)));};
  const idleArms=(t,much=1)=>arms.forEach((a,i)=>{const w=wave(t,i*.13);rig.set(a.bones[0],turn(.05*much*w,0,.05*much*a.s*wave(t,.2+i*.1)));rig.set(a.bones[1],turn(-.07*much*wave(t,.35+i*.12)));rig.set(a.bones[2],turn(.09*much*wave(t,.5+i*.1)));});
  const tail=(t,much)=>{rig.set('Tail1',turn(0,much*wave(t),0));rig.set('Tail2',turn(0,much*.8*wave(t,-.15),0));};
  const fold=(t,much)=>{for(const [side,s] of SIDES){rig.set(side+'Wing',turn(0,.1*s*much*wave(t),.06*s*wave(t,.1)));rig.set(side+'WingMid',turn(0,-.08*s*much*wave(t,-.1),0));}};
  // Feet that stay on the ground. The body sinks as far as the most stretched leg asks for, and no further.
  const planted=(list,splay=0)=>{
    const far=()=>list.some(l=>l.limb.need(l.limb.rest)>.99),y=rig.move.y;
    if(far()){let low=0,high=.45*L;for(let k=0;k<14;k++){const d=(low+high)/2;rig.move.y=y-d;if(far()) low=d;else high=d;}rig.move.y=y-high;}
    for(const l of list) l.limb.reach(l.limb.rest.clone(),new Quaternion(),l.kind==='arm'?splay:0);
  };
  const names=list=>list.map(l=>l.bones[2]);

  out.Idle={...record(rig,3.2,t=>{
    rig.move.set(.014*L*wave(t),-.012*L*(1+wave(t,.25)),.008*L*wave(2*t));
    lean(.022*wave(t,.1),.02*wave(t,.3),0);steady(.05*wave(t,.4),.2*wave(t)+.09*wave(2*t,.2));rig.set('Jaw',turn(.05+.04*wave(2*t)));
    idleArms(t);tail(t,.22);fold(t,1);planted(legs);
  }),planted:names(legs)};

  if(legs.length){
    const bob=upright?2:many?4:2,flat=upright?s=>.10*(ease((s-.6)/.4)):()=>0;
    const go=(run)=>{
      const o={tall:L,duration:run?(upright?.62:many?.44:.5):upright?1.15:many?1.1:1.2,duty:run?(upright?.38:many?.5:.31):upright?.62:many?.62:.66,travel:L*(run?(upright?.95:many?.85:.72):upright?.72:many?.62:.62),lift:L*(run?.24:.15),roll:run&&upright?s=>.22*ease((s-.5)/.5):flat};
      phases(legs,c.pairs,run,L);
      return walk(rig,legs,o,t=>{
        const beat=bob*t;
        rig.move.set(upright?-.03*L*wave(t,.25-o.duty/2)*(run?.4:1):.012*L*wave(t),(run?.045:.018)*L*wave(beat,run?.05:-.3),0);
        rig.set('Hips',turn(run&&!many?.07*wave(t,.1)*(upright?0:1.6):0,upright?.10*wave(t,.25):.03*wave(t),upright?.05*wave(t,.0):.02*wave(t,.25)));
        lean((upright?(run?.24:.08):0)+(run&&!upright&&!many?-.12*wave(t,.12):0),upright?-.2*wave(t,.25):-.04*wave(t),0);
        steady(run&&upright?-.1:0,0,.85);rig.set('Jaw',turn(run?.28+.1*wave(beat):.06));
        arms.forEach((a,i)=>{const w=wave(t,(a.s>0?.75:.25)+i*.04);rig.set(a.bones[0],turn((run?.5:.26)*w,0,-.05*a.s));rig.set(a.bones[1],turn(-(run?.45:.2)*(1+w)*.5));rig.set(a.bones[2],turn(.12*wave(t,.1*i)));});
        tail(t,run?.3:.2);fold(t,1);
      });
    };
    out.Walk={...go(false),planted:names(legs)};out.Run={...go(true),planted:names(legs)};
  }else out.Glide={...record(rig,2.4,t=>{
    // A robe without feet drifts.
    rig.move.set(.02*L*wave(t),.02*L*(1+wave(2*t)),0);rig.set('Hips',turn(.06,0,.02*wave(t)));lean(.12+.02*wave(2*t),.05*wave(t));steady(-.05,.05*wave(t,.3),.9);
    arms.forEach(a=>{rig.set(a.bones[0],turn(-.35+.08*wave(t,a.s>0?0:.4),0,.12*a.s));rig.set(a.bones[1],turn(-.3+.08*wave(t,.2)));rig.set(a.bones[2],turn(.25+.12*wave(t,.35)));});fold(t,1);
  }),speed:.55*L,planted:[]};

  // Strike: a pull back, a blow, a return to rest.
  const front=many?legs.filter(l=>l.pair<2):[],stay=legs.filter(l=>!front.includes(l));
  out.Attack={...record(rig,1.3,t=>{
    const wind=pulse(t,0,.3,.36,.48),hit=pulse(t,.36,.47,.6,.98),snap=pulse(t,.2,.34,.44,.52);
    if(legs.length>2){
      rig.move.set(0,L*((legs[0].high?-.04:-.12)*wind+(many?.06:.03)*hit),L*(many?-.08*wind+.12*hit:-.13*wind+.2*hit));rig.set('Hips',turn(many?-.26*wind+.1*hit:.10*wind-.08*hit));
      lean(many?-.12*wind:.10*wind-.14*hit);rig.set('Neck',turn(-.22*wind+.24*hit));rig.set('Head',turn(-.2*wind+.12*hit));rig.set('Jaw',turn(.55*snap+.05*hit));
      planted(stay,.6*wind+.2*hit);
      // Spiders threaten with both front pairs in the air.
      for(const l of front){const up=l.limb.rest.clone(),first=l.pair===0;up.y+=L*((first?.95:.55)*wind+.02*hit);up.z+=L*((first?.12:.18)*wind+(first?.34:.2)*hit);if(first) up.x*=1-.35*wind-.3*hit;l.limb.reach(up,turn((first?-.9:-.5)*wind+.1*hit));}
    }else{
      const robe=!legs.length;
      // The right side draws back and then leads the blow. Every arm lifts away from the body and comes down in front of it.
      rig.move.set(.02*L*(wind-hit),-L*(.05*wind+.07*hit),L*(-.05*wind+.12*hit));if(!robe) rig.set('Hips',turn(0,-.12*wind+.18*hit));lean(-.1*wind+(robe?.16:.26)*hit,robe?0:-.34*wind+.42*hit);steady(.04*hit,0,.8);rig.set('Jaw',turn(.42*pulse(t,.15,.34,.62,.9)));
      arms.forEach((a,i)=>{
        const late=.03*(i%3),w=pulse(t-late,0,.3,.36,.48),h=pulse(t-late,.36,.47,.6,.92),lead=robe||a.s<0?1:.6,high=rig.at(a.bones[2]).y-rig.at(a.bones[0]).y,[upper,fore,hand]=a.bones;
        const way=V(a.s*mix(.9,.3,h),mix(high>0?.9:.35,-.12,h),mix(-.5,1,h)),share=lead*(1-(1-.45*w)*(1-(robe?.75:.62)*h));
        rig.aim(upper,fore,way,share);rig.aim(fore,hand,V(a.s*.12,mix(.8,-.3,h),mix(.1,1,h)),lead*(1-(1-.2*w)*(1-.55*h)));rig.set(hand,turn(-.35*w+.4*h));
      });
      planted(stay);
    }
    tail(t*2,.25*(1-ease((t-.9)/.1))*ease(t/.1));
  },2*RATE),planted:names(stay)}; // a lunge is fast, so standing legs need twice the keys

  if(wings){
    const high=legs.length?.45*L:.25*L;
    out.Fly={...record(rig,.9,t=>{
      const beat=wave(t);
      rig.move.set(0,high-.07*L*wave(t,-.05),0);rig.set('Hips',turn(.22));lean(.1+.03*beat);steady(-.12,0,.8);rig.set('Jaw',turn(.1));
      for(const [side,s] of SIDES){rig.set(side+'Wing',turn(0,-.12*s*wave(t,.25),s*(.12+.62*beat)));rig.set(side+'WingMid',turn(0,0,s*(-.12+.42*wave(t,-.17))));rig.set(side+'WingTip',turn(0,0,s*(-.05+.34*wave(t,-.3))));}
      limbs.forEach((l,i)=>{if(l.kind==='leg'||l.ground){rig.set(l.bones[0],turn(-.32+.05*wave(t,.1*i)));rig.set(l.bones[1],turn(.8+.08*wave(t,-.1)));rig.set(l.bones[2],turn(.35));}else{rig.set(l.bones[0],turn(-.12+.05*wave(t,.1*i)));rig.set(l.bones[1],turn(-.2));}});
      tail(t,.12);
    }),planted:[]};
  }
  return out;
}

// Tails, tentacles and hems trail behind the body. This is worked out for the ready clips only: in the editor these bones are the user's to pose.
export function looseCreature(body){
  const chains=[],{bones}=body.skeleton,trail=[[/^Tail/,.45,.12],[/^Tentacle/,.6,.25],[/^Hem/,.55,.2]];
  for(const [name,swing,gravity] of trail) for(const first of bones) if(name.test(first.name)&&!name.test(first.parent?.name??'')){
    const list=[first];for(;;){const next=list.at(-1).children.find(b=>b.isBone&&name.test(b.name));if(!next) break;list.push(next);}
    const step=list.length>1?list.at(-1).position:V(0,-.6*Math.abs(first.getWorldPosition(V()).y),0);
    chains.push({ids:list.map(b=>b.name),parent:first.parent.name,rest:list.map(b=>b.position.toArray()),tip:step.toArray(),swing,gravity});
  }
  return chains;
}

const tracksOf=(made,uuid,root)=>[...[...made.turns].map(([id,list])=>new QuaternionKeyframeTrack(uuid(id)+'.quaternion',made.times,list.flatMap(q=>q.toArray()))),new VectorKeyframeTrack(uuid(root)+'.position',made.times,made.places.flatMap(p=>p.toArray()))];
// Ready clips. Each carries what a game needs to know: whether it loops, how fast the ground passes, and which feet stay put.
export function creatureClips(root,body){
  root.updateMatrixWorld(true);
  const chains=looseCreature(body),bones=new Map(body.skeleton.bones.map(b=>[b.name,b])),above=bones.get('Hips').parent.getWorldPosition(V()),ready=chains.length&&prepareSprings(body,{chains});
  return Object.entries(creatureMotion(body)).map(([name,made])=>{
    for(const p of made.places) p.sub(above);
    const clip=new AnimationClip(name,made.duration,tracksOf(made,id=>bones.get(id).uuid,'Hips'));
    if(chains.length){const loose=new Set(chains.flatMap(c=>c.ids.map(id=>bones.get(id).uuid))),trail=springTracks(bakeSprings(body,clipPose(root,clip),made.duration,ready));clip.tracks=clip.tracks.filter(t=>!loose.has(t.name.split('.')[0])).concat(trail);}
    clip.userData={loop:name!=='Attack',...(made.speed?{speed:made.speed}:{}),planted:made.planted};
    return clip;
  });
}

// ---- people -----------------------------------------------------------------------------------------------------

// A relaxed walk for a person standing with the arms out. joints: places of the posable bones as [id, parent, place].
export function personWalk(joints,{heel,ball,toe},height){
  // Fingers are modelled apart and lie together on a relaxed hand.
  const fan=(f,side,s)=>{if(!rig.has(f+'2'+side)) return 0;const d=rig.at(f+'2'+side).clone().sub(rig.at(f+'1'+side));return Math.atan2(d.z,d.x*s);};
  const rig=skeleton(joints),L=rig.at('hip.L').y-rig.at('foot.L').y,toes=rig.has('toes.L'),spine=['spine','spine2','chest'].filter(rig.has);
  const legs=[['.L',1,0],['.R',-1,.5]].map(([side,s,phase])=>{
    const at=v=>V(s*v[0],v[1],v[2]),A=rig.at('foot'+side);
    return {limb:limbOf(rig,['hip'+side,'knee'+side,'foot'+side],s),phase,ball:toes?rig.at('toes'+side).clone():at(toe),heel:at(heel),shift:-A.x*.52,drag:.35,toe:toes?'toes'+side:null};
  });
  // Lands on the heel, stands flat, leaves over the ball.
  const roll=s=>-.30*(1-ease(s/.16))+(toes?.62:.30)*ease((s-.58)/.42)**1.4;
  const made=walk(rig,legs,{tall:L,duration:1.08*Math.sqrt(height/1.75),duty:.61,travel:.80*L,lift:.085*L,roll,after:c=>{
    // Eyes stay level.
    const q=rig.world(spine.at(-1)).q.invert(),half=new Quaternion().slerp(q,.45);rig.set('neck',half);rig.set('head',half.clone().multiply(turn(.02)));
  }},c=>{
    rig.move.set(.022*L*wave(c,-.055),.020*L*wave(2*c,-.36),0);
    rig.set('hips',turn(.02,.09*wave(c,.25),.045*wave(c,-.02)));
    for(const id of spine) rig.set(id,turn(.03/spine.length,-.19*wave(c,.25)/spine.length,-.04*wave(c,-.02)/spine.length));
    for(const [side,s,phase] of [['.L',1,.25],['.R',-1,.75]]){
      const w=wave(c,phase+.02),back=Math.max(0,w),fore=Math.max(0,-w);
      rig.set('shoulder'+side,turn(.34*w-.03).multiply(turn(0,0,-s*1.30)));
      rig.set('elbow'+side,turn(0,-s*(.26+.24*fore-.08*back)));rig.set('hand'+side,turn(0,0,-s*.08));
      for(const [f,k] of [['index',.3],['middle',.36],['ring',.42],['pinky',.48]]) for(const n of [1,2,3]) rig.set(f+n+side,turn(0,n===1?s*.75*(fan(f,side,s)-fan('middle',side,s)):0,-s*k*(n===2?1.15:.8)));
      rig.set('thumb1'+side,turn(0,s*.25,-s*.2));
    }
  });
  return made;
}
