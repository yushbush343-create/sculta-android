// Nonlinear timeline: a JSON document of layered tracks and strips that reference imported clips.
// Pure and DOM-free; THREE is passed in. Sources are only ever read.
import {bezierProgress} from './animation-core.mjs';

export const HISTORY=32;
const MAX_SECONDS=600,MAX_VALUES=300_000,MAX_STRIPS=128,MAX_TRACKS=32,MAX_BYTES=200_000,EPS=1e-9;
const KIND={position:'position',quaternion:'quaternion',scale:'scale',morphTargetInfluences:'morph'};
const bad=message=>{throw Error(message);};
const num=(v,min,max,what)=>Number.isFinite(v)&&v>=min&&v<=max?v:bad('Invalid '+what+'.');
const text=(v,what,max=128)=>typeof v==='string'&&v.length<=max?v:bad('Invalid '+what+'.');
const list=(v,max,what)=>Array.isArray(v)&&v.length<=max?v:bad('Invalid or too many '+what+'.');

export const emptyNla=()=>({version:1,name:'Timeline',fps:30,snap:.1,next:1,markers:[],groups:[],tracks:[]});

const STRIP={start:0,in:0,out:1,speed:1,repeat:1,loop:'repeat',reverse:false,holdStart:0,holdEnd:0,
  head:0,tail:0,blendIn:0,blendOut:0,weight:1,sync:'',mute:false,curve:null,events:[],plants:[],limbs:[]};
const LIMITS={start:[0,MAX_SECONDS],in:[0,3600],out:[0,3600],speed:[.01,32],repeat:[1,600],holdStart:[0,MAX_SECONDS],
  holdEnd:[0,MAX_SECONDS],head:[0,20000],tail:[0,20000],blendIn:[0,MAX_SECONDS],blendOut:[0,MAX_SECONDS],weight:[0,1]};

function curve(points){
  if(points==null) return null;
  list(points,32,'curve points');
  if(points.length<2||points[0].u!==0||points.at(-1).u!==1) bad('A timing curve runs from 0 to 1.');
  return points.map((p,i)=>{
    const out={u:num(p.u,0,1,'curve time'),v:num(p.v,0,1,'curve value')};
    if(i&&p.u<=points[i-1].u) bad('Curve times must increase.');
    if(p.ease!=null) out.ease=list(p.ease,4,'ease').length===4?p.ease.map(n=>num(n,0,1,'ease')):bad('Invalid ease.');
    return out;
  });
}

// Typed "time:progress" points. An ease belongs to the segment that starts at its point, so it follows
// the point with the same time, or the same position when only times were edited.
export function retypeCurve(old,typed){
  if(!typed.trim()) return null;
  const points=typed.trim().split(/\s+/).map(pair=>{const [u,v]=pair.split(':').map(Number);return {u,v};});
  return points.map((p,i)=>{
    const from=old?.find(o=>o.u===p.u)??(old?.length===points.length&&!points.some(q=>q.u===old[i].u)?old[i]:null);
    return from?.ease?{...p,ease:from.ease.slice()}:p;
  });
}

function strip(s){
  const out={id:text(s?.id,'strip id'),clip:{index:num(s.clip?.index,0,9999,'clip index'),name:text(s.clip?.name,'clip name',512)}};
  for(const [key,initial] of Object.entries(STRIP)){
    const v=s[key]??initial;
    out[key]=LIMITS[key]?num(v,...LIMITS[key],key):v;
  }
  if(!(out.out>out.in)) bad('A strip needs source time.');
  if(out.loop!=='repeat'&&out.loop!=='pingpong') bad('Unknown loop mode.');
  out.reverse=out.reverse===true;out.mute=out.mute===true;
  text(out.sync,'sync group',40);
  out.curve=curve(out.curve);
  out.plants=list(out.plants,8,'foot plants').map(t=>num(t,0,3600,'foot plant'));
  out.limbs=list(out.limbs,16,'feet').map(l=>({nodes:list(l.nodes,64,'foot bones').map(n=>text(n,'foot bone',256)),
    land:num(l.land,0,3600,'foot landing'),lift:num(l.lift,0,3600,'foot lift-off')}));
  out.events=list(out.events,64,'events').map(e=>({time:num(e.time,0,3600,'event time'),name:text(e.name,'event name',64)}));
  return out;
}

export function validateNla(doc){
  if(doc==null) return null;
  if(doc.version!==1) bad('Unsupported timeline version.');
  const ids=new Set(),unique=id=>ids.has(id)?bad('Duplicate timeline id.'):(ids.add(id),id);
  let strips=0;
  const out={version:1,name:text(doc.name,'timeline name',40),fps:num(doc.fps,1,120,'frame rate'),
    snap:num(doc.snap,0,10,'snap'),next:num(doc.next,1,1e9,'id counter'),
    markers:list(doc.markers,200,'markers').map(m=>({time:num(m.time,0,MAX_SECONDS,'marker time'),name:text(m.name,'marker name',64)})),
    groups:list(doc.groups,32,'groups').map(g=>({id:unique(text(g.id,'group id')),name:text(g.name,'group name',40),collapsed:g.collapsed===true})),
    tracks:list(doc.tracks,MAX_TRACKS,'tracks').map(t=>{
      const channels={};
      for(const kind of Object.values(KIND)) channels[kind]=num(t.channels?.[kind]??1,0,1,'channel weight');
      const rows=list(t.strips,MAX_STRIPS,'strips').map(strip);
      strips+=rows.length;
      rows.forEach(s=>unique(s.id));
      return {id:unique(text(t.id,'track id')),name:text(t.name,'track name',40),group:text(t.group??'','group',128),
        mode:t.mode==='override'||t.mode==='additive'?t.mode:bad('Unknown layer mode.'),
        weight:num(t.weight,0,1,'layer weight'),mute:t.mute===true,solo:t.solo===true,lock:t.lock===true,
        mask:t.mask==null?null:list(t.mask,256,'mask').map(n=>text(n,'mask target',256)),channels,strips:rows};
    })};
  if(strips>MAX_STRIPS) bad('Keep the timeline at '+MAX_STRIPS+' strips or less.');
  if(JSON.stringify(out).length>MAX_BYTES) bad('The timeline is too large to save.');
  return out;
}

export const findStrip=(doc,id)=>{
  for(const track of doc.tracks) for(const s of track.strips) if(s.id===id) return {track,strip:s};
  return bad('Choose a strip.');
};

// Strips in one sync group share the first strip's cycle length, so footfalls stay in phase.
const leadOf=(doc,s)=>s.sync?doc.tracks.flatMap(t=>t.strips).find(o=>o.sync===s.sync):s;
function cycleOf(doc,s){
  const lead=leadOf(doc,s);
  return (lead.out-lead.in)/lead.speed;
}

// Foot plants as fractions of the strip's source cycle, or null when they cannot be used.
const frac=v=>((v%1)+1)%1;
function marks(s){
  const out=(s.plants??[]).map(t=>frac((t-s.in)/(s.out-s.in)));
  const round=out.reduce((sum,v,i)=>sum+frac(out[(i+1)%out.length]-v),0);
  return out.length===1||out.length>1&&Math.abs(round-1)<1e-6?out:null;
}
// Sync with marks on both strips stretches the follower between them, so the same foot lands together.
// A leg named in both strips' feet is stretched on its own, so its stance also lasts as long as the leader's.
function warpOf(doc,s,node){
  const lead=leadOf(doc,s);
  if(lead===s) return null;
  const mine=node!=null&&s.limbs.find(l=>l.nodes.includes(node)),theirs=mine&&lead.limbs.find(l=>l.nodes[0]===mine.nodes[0]);
  const stance=(strip,l)=>marks({in:strip.in,out:strip.out,plants:[l.land,l.lift]});
  const from=theirs?stance(lead,theirs):marks(lead),to=theirs?stance(s,mine):marks(s);
  return from&&to&&from.length===to.length&&from.some((v,i)=>v!==to[i])?{from,to}:null;
}
function warp(f,from,to){
  const n=from.length,span=(list,i)=>n>1?frac(list[(i+1)%n]-list[i]):1;
  // Measured from the first mark throughout, so rounding at a mark cannot wrap a whole lap.
  const at=frac(f-from[0]),start=i=>frac(from[i]-from[0]);
  let i=0;
  while(i<n-1&&at>=start(i+1)) i++;
  return frac(to[i]+(at-start(i))/span(from,i)*span(to,i));
}
const fullLength=(doc,s)=>s.holdStart+cycleOf(doc,s)*s.repeat+s.holdEnd;
export const stripLength=(doc,s)=>Math.max(0,fullLength(doc,s)-s.head-s.tail);
export const nlaDuration=doc=>Math.max(0,...doc.tracks.flatMap(t=>t.strips.map(s=>s.start+stripLength(doc,s))));

function segmentValue(a,b,u){
  const f=(u-a.u)/(b.u-a.u);
  return a.v+(b.v-a.v)*(a.ease?bezierProgress(a.ease,f):f);
}
function curveValue(points,u){
  let i=1;
  while(i<points.length-1&&points[i].u<u) i++;
  return segmentValue(points[i-1],points[i],u);
}

// Source clip time and envelope at a timeline time, or null outside the strip.
export function sourceAt(doc,s,time,node){
  const length=stripLength(doc,s),local=time-s.start;
  const slack=Math.max(Math.abs(time),length,1)*Number.EPSILON*8;
  if(length<=0||local<-slack||local>length+slack) return null;
  const at=Math.min(length,Math.max(0,local)),cycle=cycleOf(doc,s);
  let influence=s.weight;
  if(s.blendIn>0) influence=Math.min(influence,s.weight*at/s.blendIn);
  if(s.blendOut>0) influence=Math.min(influence,s.weight*(length-at)/s.blendOut);
  const played=Math.min(s.repeat,Math.max(0,(at+s.head-s.holdStart)/cycle));
  const whole=Math.round(played);
  let k=Math.floor(played),f=played-k;
  if(whole>0&&Math.abs(played-whole)*cycle<=slack){k=whole;f=0;}
  if(k>=s.repeat||(f===0&&k>0&&k>s.repeat-1e-12)){k=Math.ceil(s.repeat)-1;f=s.repeat-k;}
  if(s.curve) f=curveValue(s.curve,f);
  if(s.loop==='pingpong'&&k%2) f=1-f;
  if(s.reverse) f=1-f;
  const sync=warpOf(doc,s,node);
  if(sync) f=warp(f,sync.from,sync.to);
  return {time:s.in+f*(s.out-s.in),influence:Math.max(0,influence)};
}

// Every timeline time at which the strip shows the given source time.
export function timelineTimes(doc,s,sourceTime,node){
  const span=s.out-s.in,sync=warpOf(doc,s,node);
  let fraction=(sourceTime-s.in)/span;
  if(fraction<-EPS||fraction>1+EPS) return [];
  if(sync) fraction=warp(fraction,sync.to,sync.from);
  const cycle=cycleOf(doc,s),length=stripLength(doc,s),result=[];
  for(let k=0;k<Math.ceil(s.repeat);k++){
    let v=Math.min(1,Math.max(0,fraction));
    if(s.reverse) v=1-v;
    if(s.loop==='pingpong'&&k%2) v=1-v;
    const solutions=[];
    if(!s.curve) solutions.push(v);
    else for(let i=1;i<s.curve.length;i++){
      const a=s.curve[i-1],b=s.curve[i];
      if(v<Math.min(a.v,b.v)-EPS||v>Math.max(a.v,b.v)+EPS||a.v===b.v) continue;
      let low=a.u,high=b.u;
      for(let n=0;n<40;n++){
        const mid=(low+high)/2;
        if((segmentValue(a,b,mid)<v)===(b.v>a.v)) low=mid; else high=mid;
      }
      solutions.push((low+high)/2);
    }
    for(const f of solutions){
      if(k+f>s.repeat+EPS) continue;
      const local=s.holdStart+(k+f)*cycle-s.head;
      if(local>=-1e-7&&local<=length+1e-7) result.push(s.start+Math.min(length,Math.max(0,local)));
    }
  }
  return result;
}

const audible=doc=>{
  const solo=doc.tracks.some(t=>t.solo);
  return doc.tracks.filter(t=>!t.mute&&(!solo||t.solo));
};

export function events(doc,from,to){
  const found=new Map();
  const add=(time,name)=>{
    if(time<=to+1e-7&&(time>from+1e-7||from<=0&&time>=0)) found.set(name+'@'+time.toFixed(5),{time,name});
  };
  for(const m of doc.markers) add(m.time,m.name);
  for(const t of audible(doc)) for(const s of t.strips)
    if(!s.mute) for(const e of s.events) for(const time of timelineTimes(doc,s,e.time)) add(time,e.name);
  return [...found.values()].sort((a,b)=>a.time-b.time);
}

export function resolveClip(ref,clips){
  if(clips[ref.index]?.name===ref.name) return clips[ref.index];
  const same=clips.filter(c=>c.name===ref.name);
  return same.length===1?same[0]:bad('Missing source clip: '+ref.name+'.');
}

// label(nodeId) turns a track's node into the name masks are saved under.
export function compileNla(THREE,input,clips,label=id=>id){
  const doc=validateNla(input),duration=nlaDuration(doc);
  if(duration>MAX_SECONDS+1e-6) bad('Keep the timeline at '+MAX_SECONDS+' seconds or less.');
  const channels=new Map(),parsed=new Map(),layers=[];
  const sourceTracks=clip=>{
    if(!parsed.has(clip)) parsed.set(clip,clip.tracks.map(track=>{
      const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
      const kind=KIND[propertyName];
      if(!kind) bad('Unsupported animation channel: '+propertyName+'.');
      return {track,kind,node:nodeName,interpolant:track.createInterpolant(),
        step:track.getInterpolation()===THREE.InterpolateDiscrete};
    }));
    return parsed.get(clip);
  };
  for(const layer of audible(doc)){
    const mask=layer.mask&&new Set(layer.mask),rows=[];
    for(const s of [...layer.strips].sort((a,b)=>a.start-b.start)){
      const amount=s.weight*layer.weight;
      if(s.mute||!amount||!stripLength(doc,s)) continue;
      const tracks=new Map();
      for(const source of sourceTracks(resolveClip(s.clip,clips))){
        const weight=layer.channels[source.kind];
        if(!weight||mask&&!mask.has(label(source.node))) continue;
        const name=source.track.name;
        if(tracks.has(name)) bad('A source clip contains duplicate animation channels.');
        const ref=Array.from(source.interpolant.evaluate(s.in));
        if(!ref.length||!ref.every(Number.isFinite)) bad('A source clip contains invalid animation values.');
        let channel=channels.get(name);
        if(!channel) channels.set(name,channel={name,kind:source.kind,type:source.track.constructor,rest:ref,based:layer.mode==='override'});
        else if(channel.rest.length!==ref.length) bad('Source clips disagree on channel size.');
        else if(!channel.based&&layer.mode==='override'){channel.rest=ref;channel.based=true;}
        const bone=label(source.node);
        tracks.set(name,{...source,ref,weight,limb:s.limbs.some(l=>l.nodes.includes(bone))?bone:undefined});
      }
      rows.push({s,tracks,end:s.start+stripLength(doc,s)});
    }
    layers.push({layer,rows});
  }
  if(!channels.size) bad('Add a strip with a visible channel and nonzero weight.');
  const qa=new THREE.Quaternion(),qb=new THREE.Quaternion(),qc=new THREE.Quaternion(),identity=new THREE.Quaternion();

  function evaluate(time){
    const out=new Map();
    for(const [name,c] of channels) out.set(name,c.rest.slice());
    for(const {layer,rows} of layers) for(let i=0;i<rows.length;i++){
      const {s,tracks,end}=rows[i];
      // Abutting strips are half open, so an additive layer never applies twice.
      if(Math.abs(time-end)<1e-7&&rows.some((r,j)=>j>i&&Math.abs(r.s.start-end)<1e-7&&sourceAt(doc,r.s,time))) continue;
      const sample=sourceAt(doc,s,time);
      if(!sample) continue;
      const influence=sample.influence*layer.weight;
      if(!influence) continue;
      const legs=new Map();
      for(const [name,source] of tracks){
        let own=sample.time;
        if(source.limb!==undefined){
          if(!legs.has(source.limb)) legs.set(source.limb,sourceAt(doc,s,time,source.limb).time);
          own=legs.get(source.limb);
        }
        // Undo the ULPs lost by inverting a shifted and scaled time before a stepped key.
        const at=own+(source.step?Math.max(time*s.speed,own)*Number.EPSILON*4:0);
        const src=source.interpolant.evaluate(at),value=out.get(name),w=influence*source.weight,ref=source.ref;
        if(source.kind==='quaternion'){
          qa.fromArray(value);qb.fromArray(src);
          if(layer.mode==='override') qa.slerp(qb,w);
          else qa.multiply(qc.copy(identity).slerp(qb.premultiply(qc.fromArray(ref).invert()),w));
          qa.normalize().toArray(value);
        }else for(let n=0;n<value.length;n++){
          if(layer.mode==='override') value[n]+=(src[n]-value[n])*w;
          else if(source.kind==='scale'&&Math.abs(ref[n])>1e-7) value[n]*=1+w*(src[n]/ref[n]-1);
          else value[n]+=w*(src[n]-ref[n]);
        }
      }
    }
    return out;
  }

  function sampleTimes(){
    const times=new Map(),bits=new DataView(new ArrayBuffer(4));
    const mark=t=>{
      times.set(Math.fround(t),t);
      if(times.size*channels.size>MAX_VALUES) bad('Too many timeline keys. Shorten it or animate fewer channels.');
    };
    // One Float32 tick before or after is enough to keep a jump a jump.
    const guard=(t,side)=>{
      if(t<=0&&side<0) return;
      bits.setFloat32(0,t);bits.setUint32(0,bits.getUint32(0)+side);
      const near=bits.getFloat32(0);
      if(near>0&&near<duration&&!times.has(near)) mark(near);
    };
    mark(0);mark(duration);
    for(let i=1;i<duration*doc.fps;i++) mark(i/doc.fps);
    for(const {rows} of layers) for(const {s,tracks,end} of rows){
      for(const t of [s.start,s.start+s.blendIn,end-s.blendOut,end]) mark(Math.min(duration,t));
      if(!s.blendIn) guard(s.start,-1);
      if(!s.blendOut) guard(end,1);
      const cycle=cycleOf(doc,s);
      for(let k=0;k<=Math.ceil(s.repeat);k++){
        const t=s.start+s.holdStart+Math.min(k,s.repeat)*cycle-s.head;
        if(t<s.start||t>end) continue;
        mark(t);
        if(k>0&&k<s.repeat) guard(t,-1);
      }
      const keys=new Map();
      for(const {limb,step,track} of tracks.values()){
        if(!keys.has(limb)) keys.set(limb,new Map());
        for(const t of track.times) keys.get(limb).set(t,keys.get(limb).get(t)||step);
      }
      for(const [limb,own] of keys) for(const [key,step] of own) for(const t of timelineTimes(doc,s,key,limb)){
        mark(t);
        if(step) guard(t,-1);
      }
    }
    return [...times.keys()].sort((a,b)=>a-b).map(k=>[k,times.get(k)]);
  }

  function bake(name){
    const samples=sampleTimes(),values=new Map([...channels.keys()].map(key=>[key,[]]));
    for(const [,time] of samples) for(let [key,value] of evaluate(time)){
      const out=values.get(key);
      if(channels.get(key).kind==='quaternion'&&out.length){
        const o=out.length-4;
        if(value.reduce((dot,v,i)=>dot+v*out[o+i],0)<0) value=value.map(v=>-v);
      }
      for(const v of value) out.push(v);
    }
    const tracks=[...channels.values()].map(c=>new c.type(c.name,samples.map(s=>s[0]),values.get(c.name)));
    return new THREE.AnimationClip(name,samples.at(-1)[0],tracks);
  }
  return {duration,channels:[...channels.keys()],evaluate,bake};
}

// ---- Editing. Every operation returns a new validated document.

function change(doc,fn){
  const next=structuredClone(doc);
  fn(next);
  return validateNla(next);
}
const unlocked=(doc,id)=>{
  const found=findStrip(doc,id);
  return found.track.lock?bad('Unlock the track first.'):found;
};

export const updateDoc=(doc,patch)=>change(doc,d=>Object.assign(d,patch));
export const addTrack=(doc,patch={})=>change(doc,d=>d.tracks.push({id:'t'+d.next,name:'Layer '+(d.tracks.length+1),
  group:'',mode:'override',weight:1,mute:false,solo:false,lock:false,mask:null,channels:{},strips:[],...patch,id:'t'+d.next++}));
export const updateTrack=(doc,id,patch)=>change(doc,d=>Object.assign(d.tracks.find(t=>t.id===id)??bad('Choose a track.'),patch,{id}));
export const removeTrack=(doc,id)=>change(doc,d=>{d.tracks=d.tracks.filter(t=>t.id!==id);});
export const moveTrack=(doc,id,delta)=>change(doc,d=>{
  const i=d.tracks.findIndex(t=>t.id===id),j=i+delta;
  if(i>=0&&d.tracks[j]) [d.tracks[i],d.tracks[j]]=[d.tracks[j],d.tracks[i]];
});
export const groupTracks=(doc,ids,name)=>change(doc,d=>{
  const id=name?'g'+d.next++:'';
  if(name) d.groups.push({id,name,collapsed:false});
  for(const t of d.tracks) if(ids.includes(t.id)) t.group=id;
  d.groups=d.groups.filter(g=>d.tracks.some(t=>t.group===g.id));
});
export const addStrip=(doc,trackId,patch)=>change(doc,d=>{
  const track=d.tracks.find(t=>t.id===trackId)??bad('Choose a track.');
  if(track.lock) bad('Unlock the track first.');
  track.strips.push({...patch,id:'s'+d.next++});
});
export const updateStrips=(doc,ids,patch)=>change(doc,d=>{for(const id of ids) Object.assign(unlocked(d,id).strip,patch,{id});});
export const removeStrips=(doc,ids)=>change(doc,d=>{
  for(const id of ids){
    const {track}=unlocked(d,id);
    track.strips=track.strips.filter(s=>s.id!==id);
  }
});
export const duplicateStrips=(doc,ids)=>change(doc,d=>{
  for(const id of ids){
    const {track,strip:s}=unlocked(d,id);
    track.strips.push({...structuredClone(s),id:'s'+d.next++,start:s.start+stripLength(d,s)});
  }
});

export const addMarker=(doc,time,name)=>change(doc,d=>{d.markers.push({time,name});d.markers.sort((a,b)=>a.time-b.time);});
export const removeMarker=(doc,index)=>change(doc,d=>d.markers.splice(index,1));

// Nearest marker or strip edge within the threshold, else the grid.
export function snapTime(doc,time,threshold=doc.snap,exclude=[]){
  if(!threshold) return Math.max(0,time);
  const points=[0,...doc.markers.map(m=>m.time),...doc.tracks.flatMap(t=>t.strips)
    .filter(s=>!exclude.includes(s.id)).flatMap(s=>[s.start,s.start+stripLength(doc,s)])];
  const near=points.reduce((a,b)=>Math.abs(b-time)<Math.abs(a-time)?b:a);
  return Math.max(0,Math.abs(near-time)<=threshold+EPS?near:Math.round(time/threshold)*threshold);
}

// The first id leads: it snaps and the rest keep their spacing.
export function moveStrips(doc,ids,delta,{snap=0}={}){
  return change(doc,d=>{
    const rows=ids.map(id=>unlocked(d,id).strip);
    if(snap) delta=snapTime(doc,rows[0].start+delta,snap,ids)-rows[0].start;
    delta=Math.max(delta,-Math.min(...rows.map(s=>s.start)));
    for(const s of rows) s.start+=delta;
  });
}

// Trimming moves a window over the remapped strip, so speed, loops and curves play on unchanged.
export function trimStrip(doc,id,edge,time){
  return change(doc,d=>{
    const s=unlocked(d,id).strip,end=s.start+stripLength(d,s);
    if(edge==='start'){
      const next=Math.max(0,s.start-s.head,Math.min(time,end-.01));
      s.head=Math.max(0,s.head+next-s.start);s.start=next;
    }else{
      const next=Math.max(s.start+.01,Math.min(time,end+s.tail));
      s.tail=Math.max(0,s.tail+end-next);
    }
    const length=stripLength(d,s);
    s.blendIn=Math.min(s.blendIn,length);s.blendOut=Math.min(s.blendOut,length-s.blendIn);
  });
}

export function splitStrip(doc,id,time){
  return change(doc,d=>{
    const {track,strip:s}=unlocked(d,id),length=stripLength(d,s),at=time-s.start;
    if(!(at>.001&&at<length-.001)) bad('Move the playhead inside the strip.');
    if(at<s.blendIn||at>length-s.blendOut) bad('Split outside the fade regions.');
    track.strips.push({...structuredClone(s),id:'s'+d.next++,start:time,head:s.head+at,blendIn:0});
    s.tail+=length-at;s.blendOut=0;
  });
}

// The later strip fades in over the earlier one, which stays at full strength: no dip to the base.
export function crossfade(doc,a,b){
  return change(doc,d=>{
    const first=unlocked(d,a),second=unlocked(d,b);
    if(first.track!==second.track) bad('Crossfade two strips on the same track.');
    const [early,late]=[first.strip,second.strip].sort((x,y)=>x.start-y.start);
    const overlap=early.start+stripLength(d,early)-late.start;
    if(overlap<=0) bad('Overlap the two strips first.');
    early.blendOut=0;
    late.blendIn=Math.min(overlap,stripLength(d,late)-late.blendOut);
  });
}

// Shared undo ordering lives in history.mjs; this is the timeline's owner of it.
export function nlaHistory(view,get,set,stamp=entry=>entry){
  const history={scope:'timeline',undo:[],redo:[],
    commit(next){
      const before=get();
      set(next);
      history.undo.push(stamp({before,after:next}));
      if(history.undo.length>HISTORY) history.undo.shift();
      history.redo.length=0;
    },
    // Any other reversible edit, such as a key edit, shares the same stack.
    record(undo,redo){
      history.undo.push(stamp({run:{undo,redo}}));
      if(history.undo.length>HISTORY) history.undo.shift();
      history.redo.length=0;
    },
    apply(direction){
      const from=history[direction],entry=from.at(-1);
      if(!entry) return false;
      if(entry.run) entry.run[direction]();
      else set(direction==='undo'?entry.before:entry.after);
      from.pop();
      history[direction==='undo'?'redo':'undo'].push(entry);
      return true;
    }
  };
  return history;
}
