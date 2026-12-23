// Offline mono bus mixer. Reuses clip resampling/meter and validated DSP inserts.
// Acyclic routing and sidechains guarantee bounded processing with no feedback.
import {resample,measureAudio} from './vfx-audio-clip.mjs';
import {normalizeAudioEffects,processAudioEffects} from './vfx-audio-effects.mjs';
const MAX_TRACKS=32,MAX_BUSES=12,MAX_SECONDS=10,MAX_SENDS=6;
const db=x=>10**(x/20);
const number=(v,d,a,b,name)=>{v=v??d;if(!Number.isFinite(v)||v<a||v>b)throw new RangeError('Invalid mixer '+name);return v;};
const id=(v,name)=>{if(typeof v!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(v))throw new TypeError('Invalid mixer '+name);return v;};
const arr=(v,max,name)=>{if(v==null)return [];if(!Array.isArray(v)||v.length>max)throw new RangeError('Invalid mixer '+name);return v;};
const bool=(v,name)=>{if(v!=null&&typeof v!=='boolean')throw new TypeError('Invalid mixer '+name);return v===true;};
const volume=v=>number(v,0,-60,24,'gain dB');
function automation(input){
 let last=-1;return arr(input,128,'automation').map(p=>{const time=number(p?.time,NaN,0,MAX_SECONDS,'automation time'),value=number(p?.value,NaN,-60,24,'automation gain dB');if(time<=last)throw new RangeError('Automation must be ordered');last=time;return {time,value};});
}
const controls=v=>({gainDb:volume(v?.gainDb),automation:automation(v?.automation),mute:bool(v?.mute,'mute'),effects:normalizeAudioEffects(v?.effects)});
const sends=v=>arr(v,MAX_SENDS,'sends').map(s=>({bus:id(s?.bus,'send bus'),gainDb:volume(s?.gainDb),automation:automation(s?.automation)}));
function sidechain(v){
 if(v==null)return null;
 return {bus:id(v.bus,'sidechain bus'),threshold:number(v.threshold,-18,-60,0,'sidechain threshold'),ratio:number(v.ratio,4,1,20,'sidechain ratio'),
 attack:number(v.attack,.01,.0001,.5,'sidechain attack'),release:number(v.release,.15,.001,2,'sidechain release')};
}
function order(buses){
 const names=new Set(buses.map(b=>b.id)),edges=new Map(buses.map(b=>[b.id,new Set()])),indegree=new Map(buses.map(b=>[b.id,0]));
 const add=(from,to)=>{if(!names.has(to)||!names.has(from))throw new RangeError('Unknown mixer bus');if(!edges.get(from).has(to)){edges.get(from).add(to);indegree.set(to,indegree.get(to)+1);}};
 for(const b of buses){
  if(b.output&&b.output!=='master')add(b.id,b.output);
  for(const s of b.sends)if(s.bus!=='master')add(b.id,s.bus);
  if(b.sidechain)add(b.sidechain.bus,b.id);
 }
 const queue=buses.map(b=>b.id).filter(k=>!indegree.get(k));
 for(let i=0;i<queue.length;i++)for(const to of edges.get(queue[i]))if(indegree.set(to,indegree.get(to)-1).get(to)===0)queue.push(to);
 if(queue.length!==buses.length)throw new RangeError('Cyclic mixer routing or sidechain');
 return queue;
}
export function normalizeAudioMixer(config={}){
 if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Invalid mixer');
 const known=new Set(['master']);
 const buses=arr(config.buses,MAX_BUSES,'buses').map(b=>{
  const name=id(b?.id,'bus ID');if(known.has(name))throw new RangeError('Duplicate/reserved bus');known.add(name);
  return {id:name,output:b.output===null?null:id(b.output??'master','output bus'),...controls(b),sends:sends(b.sends),sidechain:sidechain(b.sidechain)};
 });
 const used=new Set();
 const tracks=arr(config.tracks,MAX_TRACKS,'tracks').map(t=>{
  const name=id(t?.id,'track ID');if(used.has(name))throw new RangeError('Duplicate track');used.add(name);
  const bus=id(t.bus??'master','track bus');if(!known.has(bus))throw new RangeError('Unknown track bus');
  const trimStart=number(t.trimStart,0,0,MAX_SECONDS,'trim start'),trimEnd=t.trimEnd==null?null:number(t.trimEnd,NaN,0,MAX_SECONDS,'trim end');
  const duration=t.duration==null?null:number(t.duration,NaN,1/48000,MAX_SECONDS,'track duration'),loop=bool(t.loop,'loop');
  if(trimEnd!==null&&trimEnd<=trimStart)throw new RangeError('Track trim end must follow trim start');
  if(loop&&duration===null)throw new RangeError('Looped track needs a duration');
  return {id:name,source:id(t.source,'source ID'),bus,offset:number(t.offset,0,0,MAX_SECONDS,'offset'),trimStart,trimEnd,duration,loop,
    fadeIn:number(t.fadeIn,0,0,MAX_SECONDS,'fade in'),fadeOut:number(t.fadeOut,0,0,MAX_SECONDS,'fade out'),...controls(t),solo:bool(t.solo,'solo')};
 });
 order(buses);
 return {version:1,tracks,buses,master:controls(config.master)};
}
function fader(samples,rate,c){
 let at=0;const points=c.automation,gain=db(c.gainDb);
 if(c.mute){samples.fill(0);return;}
 if(!points.length){if(gain!==1)for(let i=0;i<samples.length;i++)samples[i]*=gain;return;}
 for(let i=0;i<samples.length;i++){
  const t=i/rate;while(at+1<points.length&&t>points[at+1].time)at++;
  const a=points[at],b=points[at+1],f=b?Math.min(1,Math.max(0,(t-a.time)/(b.time-a.time))):0;
  samples[i]*=gain*db(a.value+(b?f*(b.value-a.value):0));
 }
}
function duck(samples,key,rate,c){
 // Feed-forward peak detector, dB gain reduction smoothed independently at
 // attack/release. External sources are post-fader, pre-output-route.
 const attack=Math.exp(-1/(rate*c.attack)),release=Math.exp(-1/(rate*c.release));let gain=1;
 for(let i=0;i<samples.length;i++){
  const level=20*Math.log10(Math.max(1e-12,Math.abs(key[i])));
  const want=db(Math.min(0,(c.threshold-level)*(1-1/c.ratio)));
  gain=want+(gain-want)*(want<gain?attack:release);samples[i]*=gain;
 }
}
const add=(to,from,gain=1,offset=0)=>{for(let i=0;i<from.length&&offset+i<to.length;i++)to[offset+i]+=from[i]*gain;};
const inserts=(samples,rate,effects)=>effects.length?processAudioEffects(samples,rate,effects):samples;
function addTrack(to,source,t,rate,offset){
 const first=Math.round(t.trimStart*rate),last=t.trimEnd===null?source.length:Math.round(t.trimEnd*rate);
 if(first>=source.length||last>source.length||last<=first)throw new RangeError('Track trim is outside source PCM');
 const span=last-first,requested=t.duration===null?span:Math.max(1,Math.round(t.duration*rate)),length=t.loop?requested:Math.min(span,requested);
 if(offset+length>rate*MAX_SECONDS)throw new RangeError('Mixed source exceeds 10 seconds');
 if(to){
  const fi=Math.round(t.fadeIn*rate),fo=Math.round(t.fadeOut*rate);
  for(let i=0;i<length&&offset+i<to.length;i++){
   const fade=Math.min(fi?Math.min(1,i/Math.max(1,fi-1)):1,fo?Math.min(1,(length-1-i)/Math.max(1,fo-1)):1);
   to[offset+i]+=source[first+i%span]*fade;
  }
 }
 return length;
}
export function renderAudioMixer(config,sources,{sampleRate=22050,duration}={}){
 const mixer=normalizeAudioMixer(config);
 sampleRate=number(sampleRate,22050,8000,48000,'sample rate');if(!Number.isInteger(sampleRate))throw new RangeError('Integer sample rate required');
 const solo=mixer.tracks.some(t=>t.solo&&!t.mute),parts=[],known=new Map();let end=1;
 for(const t of mixer.tracks){
  const source=sources instanceof Map?sources.get(t.source):Object.hasOwn(sources??{},t.source)?sources[t.source]:null;
  if(!source||!(source.samples instanceof Float32Array)||!source.samples.length||!source.samples.every(Number.isFinite))throw new TypeError('Invalid or missing mixer PCM: '+t.source);
  const rate=number(source.sampleRate,NaN,8000,48000,'source sample rate');
  if(!Number.isInteger(rate)||source.samples.length>rate*MAX_SECONDS)throw new RangeError('Invalid mixer source length/rate');
  const offset=Math.round(t.offset*sampleRate);
  if(t.mute||(solo&&!t.solo))continue;
  if(!known.has(t.source))known.set(t.source,resample(source.samples,rate,sampleRate));
  const data=known.get(t.source);
  const length=addTrack(null,data,t,sampleRate,offset);
  end=Math.max(end,offset+length);parts.push({t,data,offset});
 }
 const length=duration===undefined?end:Math.max(1,Math.round(number(duration,NaN,1/sampleRate,MAX_SECONDS,'duration')*sampleRate));
 const master=new Float32Array(length),byId=new Map(mixer.buses.map(b=>[b.id,b])),buffers=new Map(mixer.buses.map(b=>[b.id,new Float32Array(length)])),processed=new Map(),busMeters=Object.create(null);
 for(const {t,data,offset} of parts){
  if(offset>=length)continue;
  // Track inserts, including tails, and gain automation operate on the mix clock.
  let track=new Float32Array(length);addTrack(track,data,t,sampleRate,offset);
  track=inserts(track,sampleRate,t.effects);fader(track,sampleRate,t);
  add(t.bus==='master'?master:buffers.get(t.bus),track);
 }
 for(const name of order(mixer.buses)){
  const b=byId.get(name);let data=inserts(buffers.get(name),sampleRate,b.effects);
  if(b.sidechain)duck(data,processed.get(b.sidechain.bus),sampleRate,b.sidechain);
  fader(data,sampleRate,b);processed.set(name,data);busMeters[name]=measureAudio(data);
  if(b.output)add(b.output==='master'?master:buffers.get(b.output),data);
  for(const s of b.sends){
  const to=s.bus==='master'?master:buffers.get(s.bus);
  if(s.automation.length){const sent=data.slice();fader(sent,sampleRate,s);add(to,sent);}
  else add(to,data,db(s.gainDb));
 }
 }
 // Master fader precedes the final limiter. Any configured limiter is also a
 // final safety ceiling after later inserts, so makeup gain cannot undo it.
 const limiters=mixer.master.effects.filter(e=>e.type==='limiter'&&e.enabled);
 const samples=inserts(master,sampleRate,mixer.master.effects.filter(e=>e.type!=='limiter'));fader(samples,sampleRate,mixer.master);
 if(limiters.length){
  const ceiling=Math.min(...limiters.map(e=>e.ceiling)),release=Math.max(...limiters.map(e=>e.release));
  const cap=db(ceiling),recover=Math.exp(-1/(sampleRate*release));let gain=1;
  for(let i=0;i<samples.length;i++){
   const want=Math.min(1,cap/Math.max(Math.abs(samples[i]),1e-20));
   gain=want<gain?want:want+(gain-want)*recover;
   samples[i]=Math.min(cap,Math.max(-cap,samples[i]*gain));
  }
 }
 return {samples,sampleRate,meter:measureAudio(samples),busMeters};
}
