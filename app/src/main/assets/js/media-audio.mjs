// Offline media PCM mixer. Reuses legacy WAV/spatial functions but retains
// integer sequence ticks and stateful bounded block rendering for long exports.
import {attenuation,relative,toWav,parseWav} from './audio-core.mjs';
export {toWav,parseWav};
export const AUDIO_TICKS=720000;
const TAU=2*Math.PI,clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
function check(v,msg){if(!v)throw Error(msg)}
function number(v,l,h,name){check(Number.isFinite(v)&&v>=l&&v<=h,'Invalid '+name);return v}
function tick(v,name){check(Number.isSafeInteger(v)&&v>=0,'Invalid '+name);return v}
function sampleRate(v){check(Number.isSafeInteger(v)&&v>=8000&&v<=96000,'Invalid sample rate');return v}
function pcm(a){check(a&&Array.isArray(a.channels)&&(a.channels.length===1||a.channels.length===2)&&a.channels.every(x=>x instanceof Float32Array&&x.length===a.channels[0].length)&&a.channels[0].length>0,'Invalid PCM asset');sampleRate(a.rate);return a}
function sinc(x){return Math.abs(x)<1e-8?1:Math.sin(Math.PI*x)/(Math.PI*x)}
// Windowed sinc, 32 taps each side. Per-sample table amortizes coefficient generation.
function kernel(step){
 const cutoff=Math.min(1,1/step)*.94,half=32,phases=256,table=[];
 for(let i=0;i<=phases;i++){const f=i/phases,row=new Float32Array(half*2);let sum=0;
  for(let k=-half+1;k<=half;k++){const x=k-f,w=cutoff*sinc(x*cutoff)*(.5+.5*Math.cos(Math.PI*x/half));row[k+half-1]=w;sum+=w}
  for(let k=0;k<row.length;k++)row[k]/=sum;table.push(row)}
 return {half,phases,table}
}
function readSample(a,pos,filter){
 if(pos<0||pos>=a.length)return 0;
 let i=Math.floor(pos),f=pos-i;
 if(!filter){const x=a[i]*(1-f)+a[Math.min(i+1,a.length-1)]*f;check(Number.isFinite(x),'Invalid PCM sample');return x}
 const row=filter.table[Math.round(f*filter.phases)];let s=0;
 for(let k=-filter.half+1;k<=filter.half;k++)s+=a[clamp(i+k,0,a.length-1)]*row[k+filter.half-1];
 check(Number.isFinite(s),'Invalid PCM sample');return s
}
export function resamplePCM(asset,rate){
 const a=pcm(asset);sampleRate(rate);const step=a.rate/rate,count=Math.round(a.channels[0].length/step);check(count>0&&count<=12e6,'Resample memory budget exceeded');
 const filter=step>1?kernel(step):null;
 return {rate,channels:a.channels.map(c=>Float32Array.from({length:count},(_,i)=>readSample(c,i*step,filter)))}
}
export function waveformPeaks(asset,bins=512,{start=0,end=null}={}){
 const a=pcm(asset),n=a.channels[0].length;end??=n;check(Number.isInteger(bins)&&bins>0&&bins<=16384&&Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>start&&end<=n,'Invalid waveform range');bins=Math.min(bins,end-start);
 return {rate:a.rate,start,end,bins,channels:a.channels.map(c=>{
  const min=new Float32Array(bins),max=new Float32Array(bins),rms=new Float32Array(bins);
  for(let b=0;b<bins;b++){const lo=start+Math.floor(b*(end-start)/bins),hi=start+Math.floor((b+1)*(end-start)/bins);let l=Infinity,h=-Infinity,s=0;
   for(let i=lo;i<hi;i++){const x=c[i];check(Number.isFinite(x),'Invalid PCM sample');l=Math.min(l,x);h=Math.max(h,x);s+=x*x}
   min[b]=l;max[b]=h;rms[b]=Math.sqrt(s/(hi-lo))}
  return {min,max,rms}
 })};
}
export function createWaveformCache({maxEntries=32,maxBytes=4*1024*1024}={}){
 check(Number.isInteger(maxEntries)&&maxEntries>0&&maxEntries<=512&&Number.isSafeInteger(maxBytes)&&maxBytes>0,'Invalid waveform cache budget');
 const entries=new Map();let bytes=0;
 return {get(id,asset,bins=512,options={}){check(typeof id==='string'&&id.length<=160,'Asset cache identity required');const k=JSON.stringify([id,bins,options.start??0,options.end??null]);if(entries.has(k)){const e=entries.get(k);entries.delete(k);entries.set(k,e);return structuredClone(e.value)}
  const value=waveformPeaks(asset,bins,options),size=value.bins*value.channels.length*12;if(size<=maxBytes){while(entries.size>=maxEntries||bytes+size>maxBytes){const first=entries.keys().next().value;bytes-=entries.get(first).size;entries.delete(first)}entries.set(k,{value,size});bytes+=size;}return structuredClone(value)},
  clear(){entries.clear();bytes=0},usage(){return {entries:entries.size,bytes}}}
}
function envelope(raw,base,lo,hi){
 number(base,lo,hi,'automation default');if(raw==null)return ()=>base;
 check(Array.isArray(raw)&&raw.length>0&&raw.length<=4096,'Invalid automation curve');
 let previous=-1;const points=raw.map(p=>{const t=tick(p.tick,'automation tick');check(t>previous,'Automation ticks must increase');previous=t;return [t,number(p.value,lo,hi,'automation value')]});
 return t=>{if(t<=points[0][0])return points[0][1];if(t>=points.at(-1)[0])return points.at(-1)[1];let l=0,r=points.length-1;while(r-l>1){let m=l+r>>1;if(points[m][0]<=t)l=m;else r=m}const a=points[l],b=points[r];return a[1]+(b[1]-a[1])*(t-a[0])/(b[0]-a[0])}
}
function lowpass(rate,f){const a=1-Math.exp(-TAU*f/rate);let z=0;return x=>z+=a*(x-z)}
function biquad(rate,frequency,q,gain,type){
 const w=TAU*frequency/rate,cos=Math.cos(w),sin=Math.sin(w),alpha=sin/(2*q),A=10**(gain/40);
 let b0,b1,b2,a0,a1,a2;
 if(type==='highpass'){b0=(1+cos)/2;b1=-(1+cos);b2=b0;a0=1+alpha;a1=-2*cos;a2=1-alpha}
 else if(type==='lowpass'){b0=(1-cos)/2;b1=1-cos;b2=b0;a0=1+alpha;a1=-2*cos;a2=1-alpha}
 else{b0=1+alpha*A;b1=-2*cos;b2=1-alpha*A;a0=1+alpha/A;a1=-2*cos;a2=1-alpha/A}
 b0/=a0;b1/=a0;b2/=a0;a1/=a0;a2/=a0;let z1=0,z2=0;
 return x=>{const y=b0*x+z1;z1=b1*x-a1*y+z2;z2=b2*x-a2*y;return y}
}
function chain(raw=[],rate){
 check(Array.isArray(raw)&&raw.length<=12,'Invalid effect chain');const processors=raw.map(e=>{
  const mix=number(e.mix??1,0,1,'effect mix');let process;
  if(['lowpass','highpass','eq'].includes(e.type)){
   const f=number(e.frequency??1000,10,rate*.49,'frequency'),q=number(e.q??.707,.1,16,'Q'),g=number(e.gainDb??0,-24,24,'EQ gain');
   const l=biquad(rate,f,q,g,e.type),r=biquad(rate,f,q,g,e.type);process=(a,b)=>[l(a),r(b)];
  }else if(e.type==='delay'){
   const time=number(e.time??.2,.001,2,'delay time'),feedback=number(e.feedback??.35,0,.95,'delay feedback'),n=Math.max(1,Math.round(time*rate)),left=new Float32Array(n),right=new Float32Array(n);let i=0;
   process=(a,b)=>{const l=left[i],r=right[i];left[i]=a+l*feedback;right[i]=b+r*feedback;i=(i+1)%n;return [l,r]};
  }else if(e.type==='reverb'){
   const decay=number(e.decay??.5,.05,5,'decay'),damping=number(e.damping??.5,0,.98,'damping');const lines=[.0297,.0371,.0411,.0437].map((s,k)=>{let i=0,z=0;const a=new Float32Array(Math.round(rate*s)),g=10**(-3*s/decay);return x=>{const d=a[i];z=d*(1-damping)+z*damping;a[i]=x+z*g;i=(i+1)%a.length;return d}});
   process=(a,b)=>{const x=(a+b)/2;const v=lines.map(f=>f(x));return[(v[0]+v[2])*.5,(v[1]+v[3])*.5]};
  }else if(e.type==='compressor'||e.type==='limiter'){
   const threshold=10**(number(e.thresholdDb??(e.type==='limiter'?-1:-18),-60,0,'threshold')/20),ratio=number(e.ratio??(e.type==='limiter'?100:4),1,100,'ratio');
   const attack=Math.exp(-1/(rate*number(e.attack??.005,.0001,1,'attack'))),release=Math.exp(-1/(rate*number(e.release??.08,.001,5,'release')));let level=0;
   process=(a,b)=>{const p=Math.max(Math.abs(a),Math.abs(b)),factor=p>level?attack:release;level=factor*level+(1-factor)*p;let g=level>threshold?(threshold/level)**(1-1/ratio):1;if(e.type==='limiter'&&p*g>threshold)g=threshold/p;return [a*g,b*g]};
  }else throw Error('Unsupported audio effect '+e.type);
  return (a,b)=>{const [x,y]=process(a,b);return [a*(1-mix)+x*mix,b*(1-mix)+y*mix]}
 });
 return (a,b)=>{for(const f of processors)[a,b]=f(a,b);return [a,b]}
}
function resolveTrack(tr,assets,rate,options){
 const clips=[];
 for(const c of tr.clips??[]){
  const raw=assets.get(c.assetId);if(!raw){if(tr.kind==='audio')throw Error('Missing audio asset '+c.assetId);continue}
  const a=pcm(raw),start=tick(c.start,'clip start'),duration=tick(c.duration,'clip duration'),source=tick(c.sourceIn??0,'source offset');check(duration>0,'Empty audio clip');
  const speed=number((c.rate?.num??1)/(c.rate?.den??1),.0625,16,'playback rate'),step=speed*a.rate/rate;
  const fadeIn=tick(c.fadeIn??0,'fade in'),fadeOut=tick(c.fadeOut??0,'fade out');check(fadeIn<=duration&&fadeOut<=duration,'Fade exceeds clip');
  const from=Math.ceil(start*rate/AUDIO_TICKS),to=Math.ceil((start+duration)*rate/AUDIO_TICKS);const filter=step>1?kernel(step):null;
  clips.push({c,a,start,duration,source,speed,fadeIn,fadeOut,from,to,filter,gain:envelope(c.automation?.gain??(c.keyframes?.some(k=>k.gain!==undefined)?c.keyframes.filter(k=>k.gain!==undefined).map(k=>({tick:k.tick,value:k.gain})):null),c.gain??1,0,8)})
 }
 const gain=envelope(tr.automation?.gain,tr.gain??1,0,8),pan=envelope(tr.automation?.pan,tr.pan??0,-1,1);
 const effect=chain(tr.effects,rate);return {tr,clips,gain,pan,effect}
}
export function* renderAudioBlocks(project,assets,{rate=48000,durationTicks,blockFrames=1024,positionAt=null,signal=null,limit=true}={}){
 sampleRate(rate);check(assets instanceof Map&&Array.isArray(project.tracks),'Invalid sequence audio');check(Number.isInteger(blockFrames)&&blockFrames>=32&&blockFrames<=8192,'Invalid audio block size');
 const selected=project.tracks.filter(t=>t.enabled!==false&&!t.mute&&(t.kind==='audio'||(t.kind==='video'&&t.clips?.some(c=>assets.has(c.assetId)))));
 const solo=selected.some(t=>t.solo),tracks=selected.filter(t=>!solo||t.solo).map(t=>resolveTrack(t,assets,rate,{positionAt}));
 const end=tracks.reduce((n,t)=>Math.max(n,...t.clips.map(c=>c.start+c.duration)),0);
 durationTicks??=end;tick(durationTicks,'mix duration');const frames=Math.ceil(durationTicks*rate/AUDIO_TICKS);check(Number.isSafeInteger(frames)&&frames>0,'Invalid mix length');
 check(tracks.length<=64,'Audio track budget exceeded');
 const buses=new Map();for(const b of project.audioBuses??[]){check(typeof b.id==='string'&&!buses.has(b.id)&&b.id!=='master'&&buses.size<32,'Invalid audio bus');buses.set(b.id,{gain:envelope(b.automation?.gain,b.gain??1,0,8),effects:chain(b.effects,rate),mute:b.mute})}
 for(const {tr} of tracks)if(tr.bus&&tr.bus!=='master')check(buses.has(tr.bus),'Unknown audio bus');
 const master=envelope(project.masterAutomation?.gain,project.masterGain??1,0,8),masterFX=chain(project.masterEffects,rate);
 const listener=project.listener??{position:[0,0,0],forward:[0,0,-1],up:[0,1,0]};
 const busInputs=new Map([...buses.keys()].map(id=>[id,[0,0]]));
 for(let first=0;first<frames;first+=blockFrames){if(signal?.aborted)throw Error('Audio render cancelled');const n=Math.min(blockFrames,frames-first),left=new Float32Array(n),right=new Float32Array(n);let peakBefore=0,clipped=0;
  for(let i=0;i<n;i++){
   const frame=first+i,t=frame*AUDIO_TICKS/rate;let L=0,R=0;for(const v of busInputs.values()){v[0]=0;v[1]=0}
   for(const {tr,clips,gain,pan,effect} of tracks){let a=0,b=0;
    let spatialGain=1,p=pan(t);
    if(tr.spatial){const at=positionAt?.(tr.spatial.object,t/AUDIO_TICKS)??tr.spatial.position;if(at){const l={...listener,position:listener.object?positionAt?.(listener.object,t/AUDIO_TICKS)??listener.position:listener.position};const rel=relative(l,at);spatialGain=attenuation(tr.spatial.model??'inverse',rel.distance,tr.spatial);p=clamp(p+rel.pan,-1,1)}}
    
    for(const x of clips){if(frame<x.from||frame>=x.to)continue;const local=t-x.start,src=(x.source+(x.c.reverse?(x.duration-local)*x.speed:local*x.speed))/AUDIO_TICKS*x.a.rate-(x.c.reverse?1:0);
      if(src<0||src>=x.a.channels[0].length)continue;
      const fade=Math.min(1,x.fadeIn?local/x.fadeIn:1,x.fadeOut?(x.duration-local)/x.fadeOut:1),w=x.gain(local)*fade*(x.a.channels.length===2?Math.SQRT2:1),cp=clamp(p+(x.c.pan??0),-1,1),ca=(cp+1)*Math.PI/4;
      a+=readSample(x.a.channels[0],src,x.filter)*w*(cp===1?0:Math.cos(ca));b+=readSample(x.a.channels.at(-1),src,x.filter)*w*(cp===-1?0:Math.sin(ca));
    }
    [a,b]=effect(a*gain(t)*spatialGain,b*gain(t)*spatialGain);if(tr.bus&&tr.bus!=='master'){const bus=busInputs.get(tr.bus);bus[0]+=a;bus[1]+=b}else{L+=a;R+=b}
   }
   for(const [id,bus]of buses){const v=busInputs.get(id),[a,b]=bus.effects(v[0]*bus.gain(t),v[1]*bus.gain(t));if(!bus.mute){L+=a;R+=b}}
   [L,R]=masterFX(L*master(t),R*master(t));const peak=Math.max(Math.abs(L),Math.abs(R));check(Number.isFinite(peak),'Audio mixer nonfinite sample');peakBefore=Math.max(peakBefore,peak);if(peak>1){clipped++;if(limit){L/=peak;R/=peak}}left[i]=L;right[i]=R;
  }
  yield {left,right,rate,firstFrame:first,peakBefore,clipped};
 }
}
export function mixMediaAudio(project,assets,options={}){
 const chunks=[];let count=0,peakBefore=0,clipped=0,maxFrames=options.maxFrames??12000000;
 for(const b of renderAudioBlocks(project,assets,options)){count+=b.left.length;check(count<=maxFrames,'Mix memory budget exceeded; use streaming audio blocks');chunks.push(b);peakBefore=Math.max(peakBefore,b.peakBefore);clipped+=b.clipped}
 const left=new Float32Array(count),right=new Float32Array(count);for(const c of chunks){left.set(c.left,c.firstFrame);right.set(c.right,c.firstFrame)}
 return {left,right,rate:options.rate??48000,peakBefore,clipped};
}

// Serialization-safe settings overlay, distinct from sequence geometry/video
// schema. The renderer consumes the resulting project without changing it.
export function applyMediaMixSettings(sequence,settings={}){
 check(sequence&&Array.isArray(sequence.tracks)&&settings&&typeof settings==='object'&&!Array.isArray(settings),'Invalid media mix settings');
 const own=(o,k)=>o!=null&&Object.hasOwn(o,k)?o[k]:undefined;
 const clone=x=>structuredClone(x);
 check(JSON.stringify(settings).length<=1024*1024,'Mix settings budget exceeded');
 const validateEffects=x=>{if(x!==undefined)chain(x,48000)};
 const validateCurve=(x,l,h)=>{if(x!==undefined)envelope(x,(l+h)/2,l,h)};
 const validateControls=(x,clip=false)=>{
  if(x.gain!==undefined)number(x.gain,0,8,'gain');if(x.pan!==undefined)number(x.pan,-1,1,'pan');
  if(x.mute!==undefined)check(typeof x.mute==='boolean','Invalid mute');if(x.solo!==undefined)check(typeof x.solo==='boolean','Invalid solo');
  if(x.automation){validateCurve(x.automation.gain,0,8);validateCurve(x.automation.pan,-1,1)}
  if(clip){if(x.fadeIn!==undefined)tick(x.fadeIn,'fade in');if(x.fadeOut!==undefined)tick(x.fadeOut,'fade out');}
  else validateEffects(x.effects);
 };
 if(settings.masterGain!==undefined)number(settings.masterGain,0,8,'master gain');validateCurve(settings.masterAutomation?.gain,0,8);validateEffects(settings.masterEffects);
 if(settings.listener){const l=settings.listener;for(const k of ['position','forward','up'])check(Array.isArray(l[k])&&l[k].length===3&&l[k].every(Number.isFinite),'Invalid listener');relative(l,l.position);}
 const busIds=new Set();check(Array.isArray(settings.audioBuses??[])&&(settings.audioBuses??[]).length<=32,'Invalid buses');
 for(const b of settings.audioBuses??[]){check(typeof b.id==='string'&&b.id.length>0&&b.id.length<=128&&b.id!=='master'&&!busIds.has(b.id),'Invalid bus');busIds.add(b.id);validateControls(b)}
 for(const track of sequence.tracks){const s=own(settings.tracks,track.id);if(s){validateControls(s);if(s.bus&&s.bus!=='master')check(busIds.has(s.bus),'Unknown audio bus');if(s.spatial){const x=s.spatial;check(typeof x.object==='string'&&['inverse','linear','exponential'].includes(x.model??'inverse'),'Invalid spatial source');number(x.ref??1,.01,1e4,'reference distance');number(x.max??50,(x.ref??1)+.001,1e5,'max distance');number(x.rolloff??1,0,10,'rolloff');if(x.position)check(Array.isArray(x.position)&&x.position.length===3&&x.position.every(Number.isFinite),'Invalid spatial position')}}
  for(const c of track.clips){const s=own(settings.clips,c.id);if(s){validateControls(s,true);check((s.fadeIn??0)<=c.duration&&(s.fadeOut??0)<=c.duration,'Fade exceeds clip')}}
 }

 const project={...sequence};
 for(const key of ['audioBuses','masterGain','masterAutomation','masterEffects','listener'])if(own(settings,key)!==undefined)project[key]=clone(settings[key]);
 project.tracks=sequence.tracks.map(track=>{
  const s=own(settings.tracks,track.id)??{},out={...track};
  for(const k of ['gain','pan','mute','solo','bus','effects','automation','spatial'])if(own(s,k)!==undefined)out[k]=clone(s[k]);
  out.clips=track.clips.map(c=>{const raw=own(settings.clips,c.id)??{},next={...c};for(const k of ['gain','pan','fadeIn','fadeOut','automation'])if(own(raw,k)!==undefined)next[k]=clone(raw[k]);return next});
  return out
 });
 return project;
}
