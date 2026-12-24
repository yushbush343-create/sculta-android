// Layered facial performance: coarticulated speech curves, timed emotion layers and hand corrections
// compose into an ordinary facial clip. The layers live in clip.perf, which projects already save.
import {sample} from './morph.mjs';
import {correct,labels} from './performance-face.mjs';
import {MAX_CUE_BYTES} from './mouth-cues.mjs';
import {WIDE} from './person-face.mjs';
import {createFaceRigConfig,bakeFaceRigClip} from './face-rig.mjs';

export const SPEECH=['AA','EE','OH','MBP'];
// Teeth-on-lip and tongue need shapes of the wider set: [curve, shape].
export const EXTRA=[['FV','Lip to teeth'],['L','Tongue up']];
const CHANNELS=[...SPEECH,'FV','L','speaking'],RATE=30,HOLD=.12;
export const TOLERANCE=.02;
// Rhubarb A–H and X as [AA jaw, EE spread, OH round, MBP closure, FV teeth on lip, L tongue up].
// G and H keep their old EE/MBP stand-in; compose takes it out again where the dedicated shape exists.
const STAND_IN={EE:.25,MBP:.45};
const TARGETS={A:[0,0,0,1,0,0],B:[0,.55,0,0,0,0],C:[.35,.6,0,0,0,0],D:[1,0,0,0,0,0],E:[.35,0,.6,0,0,0],F:[0,0,1,0,0,0],G:[0,.25,0,.45,1,0],H:[.45,.3,0,0,0,1],X:[0,0,0,0,0,0]};
// Dominance after Cohen and Massaro (1993): [strength, lead seconds, trail seconds]. Rounding is heard early.
const REACH={A:[1,.06,.06],E:[.8,.18,.1],F:[.9,.2,.12],G:[.8,.08,.08],X:[1,.08,.08]};
const PRESETS={
  Happy:{'Grin':.8,'Smile left':.15,'Smile right':.15},
  Sad:{'Frown':.8,'Inner brows up':.8},
  Surprised:{'Lift brows':1,'AA':.35,'Wide eyes':.7},
  Angry:{'Frown':.5,'Brows down':.9,'Nose wrinkle':.3},
  Wink:{'Blink L':1,'Grin':.4},
  // One-sided shapes of the wider set.
  Skeptical:{'Brow up left':1,'Brow down right':.7,'Cheek up right':.5}
};
export const presets=Object.keys(PRESETS);
// Whether any shape of an emotion exists on this fitted face.
export const covered=(preset,fit)=>Object.keys(PRESETS[preset]).some(name=>slotOf(name,fit)>=0);

const ms=t=>Math.round(t*1000)/1000;
const clamp=v=>Math.min(1,Math.max(0,v));
export function sampleCurve(points,t){
  const i=points.findIndex(p=>p[0]>t);
  if(i<=0) return (i?points.at(-1):points[0])[1];
  const [a,x]=points[i-1],[b,y]=points[i];
  return x+(y-x)*(t-a)/(b-a);
}
// Ramer–Douglas–Peucker on values: keeps every sample within TOLERANCE.
function reduce(times,values){
  // Ends of silent stretches are fixed first, so silence stays exactly at rest.
  const fixed=times.map((_,i)=>i).filter(i=>!i||i===times.length-1||!values[i]&&(values[i-1]||values[i+1]));
  const keep=new Set(fixed),stack=fixed.slice(1).map((b,i)=>[fixed[i],b]);
  while(stack.length){
    const [a,b]=stack.pop();
    let worst=TOLERANCE,at;
    for(let i=a+1;i<b;i++){
      const v=values[a]+(values[b]-values[a])*(times[i]-times[a])/(times[b]-times[a]);
      const error=Math.abs(values[i]-v);
      if(error>worst){worst=error;at=i;}
    }
    if(at!==undefined){keep.add(at);stack.push([a,at],[at,b]);}
  }
  return [...keep].sort((a,b)=>a-b).map(i=>[times[i],values[i]]);
}
function readCues(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>MAX_CUE_BYTES) throw Error('Choose cue JSON up to 256 KiB.');
  let cues;
  try{cues=JSON.parse(text)?.mouthCues;}catch{throw Error('Invalid Rhubarb JSON.');}
  if(!Array.isArray(cues)||!cues.length||cues.length>1000) throw Error('Expected 1–1000 mouth cues.');
  const out=[];
  let end=0;
  for(const c of cues){
    const {start:a,end:b,value}=c??{};
    if(!Number.isFinite(a)||!Number.isFinite(b)||a<end||b<=a||b>30||typeof value!=='string'||!Object.hasOwn(TARGETS,value))
      throw Error('Use ordered, non-overlapping A–H or X cues within 30 seconds.');
    if(a>end) out.push({start:end,end:a,value:'X'});
    out.push({start:a,end:b,value});
    end=b;
  }
  return out;
}

export function coarticulate(text){
  const cues=readCues(text),end=cues.at(-1).end;
  const set=new Set();
  for(let i=0;i<=Math.floor(end*RATE);i++) set.add(ms(i/RATE));
  set.add(ms(end));
  for(const c of cues) if(c.value==='A') set.add(ms((c.start+c.end)/2));
  const times=[...set].sort((a,b)=>a-b),dense={times};
  for(const n of CHANNELS) dense[n]=[];
  for(const t of times){
    const sum=[0,0,0,0,0,0,0];
    let total=0,closed=0;
    for(const c of cues){
      const [strength,lead,trail]=REACH[c.value]??[.8,.1,.1];
      const gap=t<c.start?c.start-t:t>c.end?t-c.end:0,reach=t<c.start?lead:trail;
      if(gap>=reach) continue;
      const d=strength*(1-gap/reach)**2;
      total+=d;
      TARGETS[c.value].forEach((v,i)=>sum[i]+=d*v);
      if(c.value!=='X') sum[6]+=d;
      // Lips must really meet for p, b and m, whatever the neighbours want.
      if(c.value==='A'&&!gap){
        const half=(c.end-c.start)/2;
        closed=Math.max(closed,clamp(2*(1-Math.abs(t-c.start-half)/half)));
      }
    }
    // The end of the take returns to rest.
    const done=t>=ms(end);
    CHANNELS.forEach((n,i)=>{
      let v=done||!total?0:sum[i]/total;
      if(closed&&i<6) v=v*(1-closed)+TARGETS.A[i]*closed;
      dense[n].push(clamp(v));
    });
  }
  return {curves:Object.fromEntries(CHANNELS.map(n=>[n,reduce(times,dense[n])])),dense};
}

// Dragging keeps the order of points: each stays a frame's half away from its neighbours.
export function movePoint(points,index,time,value){
  if(!points[index]||!Number.isFinite(time)||!Number.isFinite(value)) throw Error('Pick a curve point.');
  const low=index?points[index-1][0]+.017:0,high=index<points.length-1?points[index+1][0]-.017:30;
  points[index]=[ms(Math.max(low,Math.min(high,time))),clamp(value)];
}
export function setPoint(points,time,value){
  if(!Number.isFinite(time)||time<0||time>30||!Number.isFinite(value)) throw Error('Use a time within 30 seconds.');
  time=ms(time);
  const near=points.findIndex(p=>Math.abs(p[0]-time)<.017);
  if(near>=0) points[near]=[points[near][0],clamp(value)];
  else points.splice(points.filter(p=>p[0]<time).length,0,[time,clamp(value)]);
}

// Layer data arrives inside project files, so check it before use.
export function validatePerformance(perf){
  const fail=()=>{throw Error('Damaged facial performance layers.');};
  const time=t=>Number.isFinite(t)&&t>=0&&t<=3600,unit=v=>Number.isFinite(v)&&v>=0&&v<=1;
  if(!Array.isArray(perf?.base)||perf.base.length>1000||!Array.isArray(perf.rest)||!perf.rest.every(unit)||
    !Array.isArray(perf.layers)||perf.layers.length>16||!Array.isArray(perf.corrections)||perf.corrections.length>2000) fail();
  for(const k of perf.base) if(!time(k?.time)||!Array.isArray(k.values)||!k.values.every(unit)) fail();
  for(const n of CHANNELS){
    const c=perf.speech?.[n];
    // Saved before these two curves existed.
    if(c===undefined&&perf.speech&&EXTRA.some(([e])=>e===n)) continue;
    if(!Array.isArray(c)||!c.length||c.length>1500||c.some((p,i)=>!time(p?.[0])||!unit(p[1])||i&&p[0]<=c[i-1][0])) fail();
  }
  for(const l of perf.layers) if(!Object.hasOwn(PRESETS,l?.preset)||!unit(l.weight)||!time(l.start)||!time(l.end)||
    !(l.fade>=.01)||!(l.end-l.start>=.02)) fail();
  const fit=perf.fit;
  if(!fit||!Number.isInteger(fit.start)||fit.start<0||fit.more&&!(Number.isInteger(fit.more.start)&&Number.isInteger(fit.more.count))) fail();
  for(const c of perf.corrections) if(!time(c?.time)||!Number.isInteger(c.slot)||c.slot<0||!unit(c.value)) fail();
  return perf;
}

function slotOf(name,fit){
  const i=labels.indexOf(name);
  if(i>=0) return fit.start+i;
  const w=WIDE.findIndex(([n])=>n===name);
  return fit.more&&w>=0&&w<fit.more.count?fit.more.start+w:-1;
}
const FADE=.12;
// A correction is exact at its time, joins a neighbour under 2×FADE away and otherwise fades out.
function corrected(list,t,v){
  const i=list.findIndex(c=>c.time>t);
  const a=list[(i<0?list.length:i)-1],b=list[i];
  if(a&&b&&b.time-a.time<=2*FADE) return a.value+(b.value-a.value)*(t-a.time)/(b.time-a.time);
  const near=!a||b&&b.time-t<t-a.time?b:a;
  const w=clamp(1-Math.abs(t-near.time)/FADE);
  return v+(near.value-v)*w;
}
export function compose(perf,fit,count){
  validatePerformance(perf);
  const times=new Set([0]);
  const add=t=>{if(t>=0&&t<=3600) times.add(ms(t));};
  perf.base.forEach(k=>add(k.time));
  for(const n of CHANNELS) perf.speech[n]?.forEach(p=>add(p[0]));
  for(const l of perf.layers){
    const fade=Math.min(l.fade,(l.end-l.start)/2);
    [l.start,l.start+fade,l.end-fade,l.end].forEach(add);
  }
  const bySlot=new Map();
  for(const c of [...perf.corrections].sort((a,b)=>a.time-b.time)){
    if(!bySlot.has(c.slot)) bySlot.set(c.slot,[]);
    bySlot.get(c.slot).push(c);
    [c.time-FADE,c.time,c.time+FADE].forEach(add);
  }
  if(times.size>1000) throw Error('Performance exceeds 1,000 keys. Shorten the take or remove layers.');
  const base={keyframes:perf.base},mouth=SPEECH.map((_,i)=>fit.start+5+i);
  const keyframes=[...times].sort((a,b)=>a-b).map(time=>{
    const values=sample(base,time)??perf.rest.slice();
    while(values.length<count) values.push(0);
    for(const l of perf.layers){
      const fade=Math.min(l.fade,(l.end-l.start)/2);
      const w=l.weight*clamp(Math.min((time-l.start)/fade,(l.end-time)/fade));
      if(!w) continue;
      for(const [name,v] of Object.entries(PRESETS[l.preset])){
        const slot=slotOf(name,fit);
        if(slot>=0&&slot<count) values[slot]=clamp(values[slot]+v*w);
      }
    }
    // Speech owns the mouth while talking; expression keeps it in pauses.
    const talk=sampleCurve(perf.speech.speaking,time),said=SPEECH.map(n=>sampleCurve(perf.speech[n],time));
    for(const [curve,name] of EXTRA){
      const slot=slotOf(name,fit),points=perf.speech[curve];
      if(slot<0||slot>=count||!points) continue;
      const v=sampleCurve(points,time);
      if(curve==='FV') for(const [n,share] of Object.entries(STAND_IN)) said[SPEECH.indexOf(n)]-=share*v;
      values[slot]=clamp(v+values[slot]*(1-talk));
    }
    mouth.forEach((slot,i)=>values[slot]=clamp(said[i]+values[slot]*(1-talk)));
    const shut=sampleCurve(perf.speech.MBP,time);
    for(const slot of [fit.start+3,fit.start+4]) values[slot]*=1-.5*shut;
    for(const [slot,list] of bySlot) if(slot<count) values[slot]=clamp(corrected(list,time,values[slot]));
    correct(values,fit.start);
    return {time,values};
  });
  return keyframes;
}

// Keys changed by hand since the last build become corrections, so a rebuild keeps them.
// perf.fit is the slot layout of that build: shapes fitted later must not read as hand edits.
// shortcut: a removed key comes back on rebuild; track removals if users ask for it.
function absorb(clip){
  const count=clip.keyframes[0]?.values.length;
  if(!count) return;
  const built={keyframes:compose(clip.perf,clip.perf.fit,count)};
  for(const key of clip.keyframes){
    const was=sample(built,key.time),time=ms(key.time);
    key.values.forEach((value,slot)=>{
      if(slot===clip.perf.fit.start+9||Math.abs(value-was[slot])<=1e-4) return;
      clip.perf.corrections=clip.perf.corrections.filter(c=>c.slot!==slot||c.time!==time);
      clip.perf.corrections.push({time,slot,value});
    });
  }
}
// The one way to change layers: hand edits are kept and a failed build leaves the clip as it was.
export function edit(clip,fit,change=()=>{},keepHandEdits=true){
  const next=structuredClone({keyframes:clip.keyframes,perf:clip.perf});
  next.perf.fit??={start:fit.start};
  validatePerformance(next.perf);
  if(keepHandEdits) absorb(next);
  change(next.perf);
  next.perf.fit=structuredClone({start:fit.start,...(fit.more?{more:fit.more}:{})});
  next.keyframes=compose(next.perf,fit,next.keyframes[0]?.values.length??next.perf.rest.length);
  return Object.assign(clip,next);
}
export function createPerformance(text,base,fit,weights){
  if(base?.step) throw Error('Use a linear clip to preserve stepped keys separately.');
  const rest=weights.slice();
  SPEECH.forEach((_,i)=>rest[fit.start+5+i]=0);
  // New speech over an earlier performance keeps its emotion layers and corrections.
  const old=base?.perf&&edit(structuredClone(base),fit).perf;
  const perf={base:structuredClone(old?.base??base?.keyframes??[]),rest,speech:coarticulate(text).curves,
    layers:old?.layers??[],corrections:old?.corrections??[]};
  return edit({name:'Performance',step:false,keyframes:[],perf},fit);
}

// The same performance on a face made of bones (face-rig.mjs). Smile and cheek shapes are keyed per side.
// Bones are found by ID or by name, so joints added by hand in the rig editor count.
export function faceBones(rig){
  const find=n=>rig.bones.find(b=>[b.id,b.name].some(x=>x?.toLowerCase()===n.toLowerCase()))?.id??'';
  return {jawBone:find('jaw'),eyeBones:['eye.L','eye.R'].map(find),browBones:['brow.L','brow.R'].map(find),cheekBones:['cheek.L','cheek.R'].map(find),
    lidBones:{upperL:find('lid_upper.L'),upperR:find('lid_upper.R'),lowerL:find('lid_lower.L'),lowerR:find('lid_lower.R')},
    lipBones:{upper:find('lip_upper'),lower:find('lip_lower'),cornerL:find('lip_corner.L'),cornerR:find('lip_corner.R')}};
}
export function bakeBoneFace(clip,rig,options={}){
  if(!clip?.perf?.fit) throw Error('Create a speech performance first.');
  const {fit}=clip.perf,config=createFaceRigConfig(rig,faceBones(rig),options).value;
  if(!config?.jawBone&&![...config?.browBones??[],...Object.values(config?.lidBones??{}),...Object.values(config?.lipBones??{})].some(Boolean))
    throw Error('This rig has no face bones. Name joints jaw, brow.L, lid_upper.L or lip_corner.L.');
  const keys=clip.keyframes.map(({time,values})=>{
    const v=name=>values[slotOf(name,fit)]??0,brow=side=>v('Lift brows')+v('Brow up '+side)-v('Brow down '+side)-v('Brows down');
    return {time,values:{jawOpen:v('AA')*(1-v('MBP')),smile:v('Grin')+.5*v('EE'),smileL:v('Smile left'),smileR:v('Smile right'),cheekL:v('Cheek up left'),cheekR:v('Cheek up right'),frown:v('Frown'),pucker:v('OH'),
      blinkL:v('Blink L'),blinkR:v('Blink R'),browRaiseL:brow('left'),browRaiseR:brow('right')}};
  });
  const baked=bakeFaceRigClip(rig,config,keys);
  if(!baked.ok) throw Error(baked.issues[0].message);
  const rest=new Map(rig.bones.map(b=>[b.id,[...b.restTransform.position,...b.restTransform.quaternion]]));
  // Bones that never leave rest keep whatever tracks they already have.
  return baked.value.tracks.filter(t=>t.keyframes.some(k=>[...k.transform.position,...k.transform.quaternion].some((x,i)=>Math.abs(x-rest.get(t.objectId)[i])>1e-6)));
}
// The shape keys to play beside those bone tracks: what a bone now moves is taken out, or it would move twice.
export function shapesBesideBones(clip,rig,tracks){
  const bones=faceBones(rig),moved=new Set(tracks.map(t=>t.objectId)),both=(a,b)=>moved.has(a)&&moved.has(b);
  const names=[];
  if(moved.has(bones.jawBone)) names.push('AA');
  if(moved.has(bones.lidBones.upperL)) names.push('Blink L');
  if(moved.has(bones.lidBones.upperR)) names.push('Blink R');
  if(moved.has(bones.cheekBones[0])) names.push('Cheek up left');
  if(moved.has(bones.cheekBones[1])) names.push('Cheek up right');
  if(both(bones.lipBones.cornerL,bones.lipBones.cornerR)) names.push('Smile left','Smile right');
  if(both(...bones.browBones)) names.push('Lift brows','Brows down','Brow up left','Brow up right','Brow down left','Brow down right');
  if(both(bones.lipBones.cornerL,bones.lipBones.cornerR)) names.push('Grin','Frown','OH','EE');
  const {fit}=clip.perf,slots=names.map(n=>slotOf(n,fit));
  return clip.keyframes.map(k=>{
    const values=k.values.map((v,i)=>slots.includes(i)?0:v);
    correct(values,fit.start);
    return {time:k.time,values};
  });
}
