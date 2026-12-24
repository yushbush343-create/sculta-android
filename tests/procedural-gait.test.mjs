// G6.19/20 acceptance. Every number here was chosen before the implementation:
// walk: knee at mid-stance <= 20 deg, mean hip drop <= 4 % and hip rise-and-fall <= 6 % of leg height;
// run: both soles >= 3 % of leg height up in >= 15 % of frames; planted foot never more than 0.45 leg heights behind its hip;
// planted drift <= 0.5 %, ground penetration <= 2 %; an ankle moves <= 0.3 leg heights per 1/30 s;
// gaits: touchdowns that belong together are within 0.2 (gallop) or 0.08 of a cycle; galloping spine pitches >= 10 deg;
// a paw lifts its heel >= 15 deg; a hopper is airborne >= 25 % of frames; a slithering joint slides sideways <= 15 % of its speed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';
import {monster} from '../app/src/main/assets/js/monster.mjs';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const sides=[['.L',1],['.R',-1]];
const biped=createRig([bone('hips',null,[0,1,0]),...sides.flatMap(([s,x])=>[bone('hip'+s,'hips',[.1*x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01]),bone('toes'+s,'foot'+s,[0,-.06,.14])])]);
const fk=(rig,made,t)=>{const pose=new Map(sampleRigPose(rig,made.tracks,t).map(p=>[p.boneId,p.transform])),m=worldPoseMatrices(rig,pose);return (id,v=[0,0,0])=>transformPoint(m[rig.boneIndexById.get(id)],v);};
const sub=(a,b)=>a.map((v,i)=>v-b[i]),len=v=>Math.hypot(...v);
const frames=made=>Array.from({length:Math.floor(made.duration*30)+1},(_,k)=>k/30);
function drift(rig,made){let worst=0;for(const p of made.report.plants) for(let t=p.from;t<=p.to;t+=1/30) worst=Math.max(worst,len(sub(fk(rig,made,t)(p.bone,p.local),p.at)));return worst/made.report.legHeight;}
const downAt=(made,side,t)=>made.report.plants.some(p=>p.bone.endsWith(side)&&t>=p.from-1e-6&&t<=p.to+1e-6);
const kneeBend=(p,s)=>{const a=sub(p('knee'+s),p('hip'+s)),b=sub(p('foot'+s),p('knee'+s));return Math.acos(Math.min(1,a.reduce((n,v,i)=>n+v*b[i],0)/len(a)/len(b)))*180/Math.PI;};

function midStance(made){
  const L=made.report.legHeight,bends=[],hips=[];
  for(const t of frames(made)){if(t<1.5||t>made.duration-1) continue;const p=fk(biped,made,t);hips.push(p('hips')[1]);
    for(const [s] of sides) if(downAt(made,s,t)&&Math.abs(p('foot'+s)[2]-p('hip'+s)[2])<.04*L) bends.push(kneeBend(p,s));}
  return {L,bends,hips};
}

test('a walk passes over a nearly straight knee and keeps its hips high',()=>{
  for(const speed of [1,1.2,1.4]){
    const made=proceduralMotion(biped,{segments:[{duration:6,speed}]}),{L,bends,hips}=midStance(made);
    assert.ok(bends.length>3&&Math.max(...bends)<=20,`${speed}: knee ${Math.max(...bends)}`);
    const mean=hips.reduce((a,b)=>a+b)/hips.length;
    assert.ok((1-mean)/L<=.04,`${speed}: drop ${(1-mean)/L}`);
    assert.ok((Math.max(...hips)-Math.min(...hips))/L<=.06,`${speed}: rise and fall ${(Math.max(...hips)-Math.min(...hips))/L}`);
    assert.ok(drift(biped,made)<=.005,'drift '+drift(biped,made));
  }
});

test('a run leaves the ground between steps',()=>{
  const made=proceduralMotion(biped,{segments:[{duration:6,speed:3.4}]}),L=made.report.legHeight,times=frames(made).filter(t=>t>2&&t<5);
  const up=times.filter(t=>{const p=fk(biped,made,t);return sides.every(([s])=>[p('foot'+s,[0,-.08,-.056]),p('toes'+s,[0,-.02,0]),p('toes'+s,[0,-.02,.07])].every(q=>q[1]>=.03*L));});
  assert.ok(up.length>=.15*times.length,`airborne ${up.length}/${times.length}`);
  const {bends}=midStance(made);assert.ok(Math.max(...bends)<=60,'knee '+Math.max(...bends));
  assert.ok(drift(biped,made)<=.005,'drift '+drift(biped,made));
});

test('through every change of pace no planted foot trails and no ankle jumps',()=>{
  const trip=[[.8,0],[2.5,1.1],[2.2,3.2],[2,1,60],[1.5,0],[2,0,90],[1,0]].map(([duration,speed,turn=0])=>({duration,speed,turn}));
  const made=proceduralMotion(biped,{segments:trip,variation:.2}),L=made.report.legHeight;let last;
  for(const t of frames(made)){
    const p=fk(biped,made,t),f=sub(p('hips',[0,0,1]),p('hips'));
    for(const [s] of sides){
      if(downAt(made,s,t)){const d=sub(p('hip'+s),p('foot'+s));assert.ok((d[0]*f[0]+d[2]*f[2])/L<=.45,`${s} trails ${(d[0]*f[0]+d[2]*f[2])/L} at ${t}`);}
      if(last) assert.ok(len(sub(p('foot'+s),last('foot'+s)))<=.3*L,`${s} jumps ${len(sub(p('foot'+s),last('foot'+s)))/L} at ${t}`);
      assert.ok(Math.min(p('foot'+s,[0,-.08,-.056])[1],p('toes'+s,[0,-.02,.07])[1])>=-.02*L,'under the floor at '+t);
    }
    last=p;
  }
  assert.ok(drift(biped,made)<=.005,'drift '+drift(biped,made));
});

const hound=createRig((await monster({kind:'Hound',size:100,bulk:100,detail:'mobile'})).animation.rigs[0].bones);
const FEET={LF:'LeftHand',RF:'RightHand',LH:'LeftFoot',RH:'RightFoot'};
// The phase of each foot's touchdowns against the left hind foot, in cycles (circular mean).
function phases(made){
  const downs=Object.fromEntries(Object.entries(FEET).map(([k,id])=>{const list=[];let end=-1;
    for(const p of made.report.plants.filter(p=>p.bone===id).sort((a,b)=>a.from-b.from)){if(p.from>end+.04&&p.from>1.5&&p.from<made.duration-1) list.push(p.from);end=Math.max(end,p.to);}
    return [k,list];}));
  const ref=downs.LH,period=(ref.at(-1)-ref[0])/(ref.length-1);
  return Object.fromEntries(Object.entries(downs).map(([k,list])=>{let x=0,y=0;for(const t of list){const a=(t-ref[0])/period*2*Math.PI;x+=Math.cos(a);y+=Math.sin(a);}return [k,Math.atan2(y,x)/2/Math.PI];}));
}
const apart=(a,b)=>Math.abs(a-b-Math.round(a-b));

test('a fast quadruped gallops: hind pair, then fore pair, with a flexing spine and time in the air',()=>{
  const made=proceduralMotion(hound,{segments:[{duration:6,speed:6}]}),f=phases(made);
  assert.ok(apart(f.LH,f.RH)<=.2&&apart(f.LF,f.RF)<=.2&&apart(f.LH,f.LF)>=.3&&apart(f.RH,f.RF)>=.3,JSON.stringify(f));
  let low=9,high=-9,air=0;
  for(const t of frames(made)){if(t<1.5||t>5) continue;const p=fk(hound,made,t),d=sub(p('Chest'),p('Spine')),h=sub(p('Spine'),p('Hips'));
    const bend=(Math.atan2(d[1],d[2])-Math.atan2(h[1],h[2]))*180/Math.PI;low=Math.min(low,bend);high=Math.max(high,bend);
    if(Object.values(FEET).every(id=>!made.report.plants.some(c=>c.bone===id&&t>=c.from&&t<=c.to))) air++;}
  assert.ok(high-low>=10,'spine '+(high-low));assert.ok(air>=5,'airborne frames '+air);
  assert.ok(drift(hound,made)<=.005,'drift '+drift(hound,made));
});

test('walk, trot, pace, bound and gallop can be chosen',()=>{
  const pairs={trot:[['LH','RF'],['RH','LF']],pace:[['LH','LF'],['RH','RF']],bound:[['LH','RH'],['LF','RF']]};
  for(const [gait,together] of Object.entries(pairs)){
    const f=phases(proceduralMotion(hound,{gait,segments:[{duration:7,speed:2}]}));
    for(const [a,b] of together) assert.ok(apart(f[a],f[b])<=.08,gait+' '+JSON.stringify(f));
    assert.ok(apart(f[together[0][0]],f[together[1][0]])>=.3,gait+' '+JSON.stringify(f));
  }
  const walk=phases(proceduralMotion(hound,{gait:'walk',segments:[{duration:7,speed:2}]}));
  assert.ok(apart(walk.LF,.25)<=.08&&apart(walk.RH,.5)<=.08&&apart(walk.RF,.75)<=.08,JSON.stringify(walk));
  assert.throws(()=>proceduralMotion(hound,{gait:'moonwalk',segments:[{duration:1,speed:1}]}),/gallop/);
});

test('paws without toe bones roll over their tips before lifting',()=>{
  const soles=Object.fromEntries(Object.values(FEET).map(id=>[id,{heel:-.04,toe:.12}]));
  const made=proceduralMotion(hound,{segments:[{duration:6,speed:1}]},{soles}),L=made.report.legHeight;
  for(const id of Object.values(FEET)){
    let lifted=0;
    for(const t of frames(made)){const p=fk(hound,made,t),a=p(id),tip=sub(p(id,[0,0,1]),a);
      if(made.report.plants.some(c=>c.bone===id&&t>=c.from&&t<=c.to)) lifted=Math.max(lifted,-Math.asin(tip[1])*180/Math.PI);
      const rest=fk(hound,{tracks:[],duration:0},0)(id)[1];
      assert.ok(p(id,[0,-rest,.12])[1]>=-.02*L,id+' tip under the floor at '+t);}
    assert.ok(lifted>=15,id+' lifts '+lifted);
  }
  assert.ok(drift(hound,made)<=.005,'drift '+drift(hound,made));
});

test('a one-legged body hops',()=>{
  const rig=createRig([bone('hips',null,[0,1,0]),bone('hip','hips',[0,0,0]),bone('knee','hip',[0,-.46,.02]),bone('foot','knee',[0,-.46,-.02]),bone('toes','foot',[0,-.06,.14])]);
  const made=proceduralMotion(rig,{segments:[{duration:5,speed:1.2}]}),times=frames(made).filter(t=>t>1&&t<4);
  const air=times.filter(t=>!made.report.plants.some(c=>t>=c.from&&t<=c.to));
  assert.ok(air.length>=.25*times.length,`airborne ${air.length}/${times.length}`);
  assert.ok(fk(rig,made,made.duration)('hips')[2]>4&&drift(rig,made)<=.005,'travel and drift '+drift(rig,made));
});

test('a legless body slithers along its own track',()=>{
  // Twelve joints along +Z, the head first; the other rig is the same snake parented from its middle.
  const at=i=>[0,.08,1.1-.2*i];
  const chain=createRig(Array.from({length:12},(_,i)=>bone('s'+i,i?'s'+(i-1):null,i?[0,0,-.2]:at(0))));
  const middle=createRig([bone('s6',null,at(6)),...[5,4,3,2,1,0].map(i=>bone('s'+i,'s'+(i+1),[0,0,.2])),...[7,8,9,10,11].map(i=>bone('s'+i,'s'+(i-1),[0,0,-.2]))]);
  for(const rig of [chain,middle]){
    const made=proceduralMotion(rig,{segments:[{duration:6,speed:.8,turn:10}]});let slide=0,speed=0,last;
    for(const t of frames(made)){
      const p=fk(rig,made,t),now=Array.from({length:12},(_,i)=>p('s'+i));
      for(let i=0;i<12;i++){assert.ok(Math.abs(now[i][1]-.08)<.001,'off the floor');if(i) assert.ok(Math.abs(len(sub(now[i],now[i-1]))-.2)<.002,'stretched '+len(sub(now[i],now[i-1])));}
      if(last&&t>1.5&&t<5) for(let i=1;i<11;i++){
        const v=sub(now[i],last[i]),along=sub(now[i-1],now[i+1]),d=len(along);
        slide+=Math.abs(v[0]*along[2]-v[2]*along[0])/d;speed+=len(v);
      }
      last=now;
    }
    assert.ok(len(sub(last[0],fk(rig,made,0)('s0')))>2,'travels');assert.ok(slide/speed<=.15,'slides '+slide/speed);
  }
});
