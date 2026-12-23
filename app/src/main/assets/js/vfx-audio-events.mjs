// Bounded audio event authoring and analysis. The actual playback/voice lifecycle
// lives in vfx-sfx-audio; spatial calculations reuse the existing audio timeline.
import { attenuation, relative } from './audio-core.mjs';
import { SFX_IDS, normalizeSoundVariation, resolveSoundVariation } from './vfx-sfx.mjs';

export const AUDIO_EVENT_LIMITS = Object.freeze({ bindings:32, reactive:16, batch:4096, outputs:32, crossings:2048, samples:8192 });
export const AUDIO_EVENT_TYPES = Object.freeze(['start','burst','collision','death','birth','impact','keyframe','marker','stop','effectStart','effectEnd','effectLoop','emitterEnabled','emitterDisabled','graphEvent']);
const BANDS = ['rms','low','mid','high','onset'], MODELS = ['inverse','linear','exponential'];
const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
const tick=t=>Math.round(t*60);
const number=(v,def,lo,hi,name)=>{
  const x=v??def;if(!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('Invalid audio '+name+'.');return x;
};
const ident=(v,name)=>{
  if(typeof v!=='string'||!/^[A-Za-z0-9_.-]{1,48}$/.test(v))throw new TypeError('Invalid audio '+name+'.');return v;
};
const list=(v,max,name)=>{
  if(v==null)return [];if(!Array.isArray(v)||v.length>max)throw new RangeError('Too many audio '+name+'.');return v;
};
const object=(v,name)=>{
  if(!v||typeof v!=='object'||Array.isArray(v))throw new TypeError('Invalid audio '+name+'.');return v;
};
const bool=(v,def)=>{
  if(v==null)return def;if(typeof v!=='boolean')throw new TypeError('Invalid audio flag.');return v;
};
const vec=(v,name)=>{
  if(!(Array.isArray(v)||ArrayBuffer.isView(v))||v.length!==3||[...v].some(n=>!Number.isFinite(n)||Math.abs(n)>1e6))throw new TypeError('Invalid audio '+name+'.');
  return [...v];
};

function normalizeSpatial(input={}) {
  object(input,'spatial settings');
  const model=input.model??'inverse';if(!MODELS.includes(model))throw new RangeError('Unknown audio attenuation.');
  const ref=number(input.ref,1,.01,1e4,'reference distance'),max=number(input.max,50,.02,1e5,'maximum distance');
  if(max<=ref)throw new RangeError('Audio maximum distance must exceed reference distance.');
  return {enabled:bool(input.enabled,false),model,ref,max,rolloff:number(input.rolloff,1,0,10,'rolloff'),doppler:bool(input.doppler,false),...(input.occlusion!=null?{occlusion:bool(input.occlusion,false)}:{}),...(input.reverb!=null?{reverb:number(input.reverb,0,0,1,'reverb')}:{}),...(input.zoneRadius!=null?{zoneRadius:number(input.zoneRadius,5,.1,100,'reverb zone radius')}:{}),...(input.follow!=null?{follow:bool(input.follow,true)}:{})};
}
export function normalizeAudioScene(input={}) {
  if(input==null)input={};object(input,'scene');
  const ids=new Set(),parameters=new Set();
  const bindings=list(input.bindings,AUDIO_EVENT_LIMITS.bindings,'bindings').map(b=>{
    object(b,'binding');const id=ident(b.id,'binding id');
    if(ids.has(id))throw new RangeError('Duplicate audio binding.');ids.add(id);
    if(!AUDIO_EVENT_TYPES.includes(b.event))throw new RangeError('Unknown audio event.');
    if(!(SFX_IDS.includes(b.sound)||(b.sound==='surface'&&b.event==='impact')))throw new RangeError('Unknown audio event sound.');
    return {id,event:b.event,sound:b.sound,emitter:b.emitter==null?null:ident(b.emitter,'emitter'),
      track:b.track==null?null:ident(b.track,'track'),...(['marker','graphEvent'].includes(b.event)?{name:b.name==null?null:(typeof b.name==='string'&&b.name.length>0&&b.name.length<=64?b.name:(()=>{throw RangeError('Invalid audio marker name.');})())}:{}),enabled:bool(b.enabled,true),gain:number(b.gain,.35,0,1,'gain'),
      pitch:number(b.pitch,1,.5,2,'pitch'),cooldown:number(b.cooldown,.15,0,60,'cooldown'),
      minCount:Math.round(number(b.minCount,1,1,4096,'minimum count')),minImpulse:number(b.minImpulse,0,0,1e6,'minimum impulse'),...(b.variation!=null?{variation:normalizeSoundVariation(b.variation)}:{}),...(b.priority!=null?{priority:number(b.priority,0,-100,100,'priority')}:{})};
  });
  const reactive=list(input.reactive,AUDIO_EVENT_LIMITS.reactive,'reactive mappings').map(m=>{
    object(m,'reactive mapping');const parameter=ident(m.parameter,'parameter');
    if(parameters.has(parameter))throw new RangeError('Duplicate audio-reactive parameter.');parameters.add(parameter);
    if(!BANDS.includes(m.band))throw new RangeError('Unknown audio band.');
    return {parameter,band:m.band,min:number(m.min,0,-1e6,1e6,'reactive minimum'),max:number(m.max,1,-1e6,1e6,'reactive maximum'),sensitivity:number(m.sensitivity,1,0,100,'sensitivity')};
  });
  return {bindings,reactive,spatial:normalizeSpatial(input.spatial??{}),...(input.syncAudio!=null?{syncAudio:bool(input.syncAudio,false)}:{})};
}

// CPU particles expose actual birth/death/collide. Started emission cycles and
// authored bursts instead use the same integer 60hz clocks as vfx-sim; do not
// infer bursts from a flood of individual birth records or GPU readbacks.
export function audioFrameCues(asset,from,to,types=AUDIO_EVENT_TYPES, bounded=false) {
  if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to<from||to>1e9)throw new RangeError('Invalid audio interval.');
  const begin=tick(from),end=tick(to),nominal=Math.max(1,tick(asset.duration)),result=[];
  const emitters=asset.emitters??[],period=emitters.reduce((n,e)=>e.loop?n:Math.max(n,tick(e.delay??0)+Math.max(1,tick(e.duration??asset.duration))),nominal);
  function add(type,offset,repeat,detail,limit=Infinity) {
    if(!types.includes(type))return;
    const first=repeat?Math.max(0,Math.ceil((begin-offset)/repeat)):0;
    const last=repeat?Math.floor((Math.min(end,limit)-1-offset)/repeat):0;
    if(!bounded&&last-first+1+result.length>AUDIO_EVENT_LIMITS.crossings)throw new RangeError('Too many audio emission crossings; split interval.');
    for(let j=first;j<=last;j++) {
      const f=offset+j*repeat;
      if(f>=begin&&f<end&&f<limit){if(result.length>=AUDIO_EVENT_LIMITS.crossings&&bounded)break;result.push({type,time:f/60,...detail});}
    }
  }
  add('effectStart',0,0,{count:1});
  if(asset.loop)add('effectLoop',nominal,nominal,{count:1});else add('effectEnd',nominal,0,{count:1});
  for(const e of emitters) {
    if(e.enabled===false)continue;
    const offset=tick(e.delay??0),len=Math.max(1,tick(e.duration??asset.duration));
    const looping=e.loop!==false,repeat=looping?len:asset.loop?period:0,limit=looping&&!asset.loop?nominal:Infinity;
    add('start',offset,repeat,{emitter:e.id,count:1},limit);
    if(!looping)add('stop',offset+len,repeat,{emitter:e.id,count:1});
    else if(!asset.loop&&offset<nominal)add('stop',nominal,0,{emitter:e.id,count:1});
    for(const b of e.spawn?.bursts??[])add('burst',offset+Math.min(len-1,tick(b.time)),repeat,{emitter:e.id,count:b.count},limit);
  }
  for(const t of asset.timeline?.triggers??[])if(t.time!==undefined&&emitters.some(e=>e.id===t.emitter&&e.enabled!==false))add('burst',Math.min(nominal-1,tick(t.time)),asset.loop?nominal:0,{emitter:t.emitter,count:t.count,position:t.position??null});
  for(const t of asset.timeline?.tracks??[])for(const k of t.keys??[]) {
    const off=Math.min(nominal-1,tick(k.time));
    add('keyframe',off,asset.loop?nominal:0,{emitter:t.emitter,track:t.id,count:1});
  }
  return result.sort((a,b)=>a.time-b.time);
}

export function soundForSurface(surface) {
  switch(String(surface??'').toLowerCase().trim()){
    case 'metal':case 'steel':case 'iron':case 'aluminum':case 'aluminium':return 'metal';
    case 'ice':case 'glass':case 'crystal':return 'ice';
    case 'water':case 'liquid':return 'splash';
    case 'wood':case 'rubber':case 'stone':case 'concrete':case 'dirt':case 'sand':default:return 'impact';
  }
}

// Consumer pushes actual events in chronological playback order. All matching
// records in one simulation tick aggregate, including contact impulse maximum.
// Physics contact producers must supply measured impulse; a missing number is not
// inferred from body motion. Receiver should reset on seek/restart.
export function createAudioEventRouter(scene={}) {
  const config=normalizeAudioScene(scene),last=new Map(),occurrences=new Map(); let lastFrame=-1;
  return {
    reset(){last.clear();occurrences.clear();lastFrame=-1;},
    ingest(events) {
      list(events,AUDIO_EVENT_LIMITS.batch,'events');
      const groups=new Map();
      for(const raw of events) {
        if(!raw||!Number.isFinite(raw.time)||raw.time<0||raw.time>1e9)continue;
        const event=raw.type==='collide'?'collision':raw.type==='event'?'graphEvent':raw.type;
        if(!AUDIO_EVENT_TYPES.includes(event))continue;
        const frame=tick(raw.time);if(frame<lastFrame)continue;
        const impulse=event==='impact'?raw.impulse:0;
        if(event==='impact'&&(!Number.isFinite(impulse)||impulse<0||impulse>1e6))continue;
        let position=null;
        if(raw.position!=null){try{position=vec(raw.position,'event position');}catch{continue;}}
        for(const b of config.bindings) {
          if(!b.enabled||!b.gain||b.event!==event||(['marker','graphEvent'].includes(event)&&b.name!=null&&b.name!==raw.name)||(b.emitter!==null&&b.emitter!==raw.emitter)||(b.track!==null&&b.track!==raw.track)||impulse<b.minImpulse)continue;
          const key=b.id+':'+frame;
          const n=Number.isFinite(raw.count)?Math.round(clamp(raw.count,1,4096)):1;
          const g=groups.get(key)??{binding:b,frame,count:0,pos:[0,0,0],posCount:0,impulse:0,surface:null,emitter:raw.emitter??null};
          g.count+=n;if(position){for(let i=0;i<3;i++)g.pos[i]+=position[i]*n;g.posCount+=n;}
          if(impulse>=g.impulse){g.impulse=impulse;g.surface=raw.surface;}
          groups.set(key,g);
        }
      }
      const ready=[...groups.values()].sort((a,b)=>a.frame-b.frame);
      const out=[];
      for(const g of ready) {
        lastFrame=Math.max(lastFrame,g.frame);
        const b=g.binding,cooldown=Math.max(1,Math.ceil(b.cooldown*60)),previous=last.get(b.id)??-Infinity;
        if(g.count<b.minCount||g.frame-previous<cooldown)continue;
        last.set(b.id,g.frame);
        // A 4096-particle impact must not create 4096 voices or linear gain.
        const gain=clamp(b.gain*Math.min(2,1+.18*Math.log2(g.count)),0,1);
        if(out.length<AUDIO_EVENT_LIMITS.outputs){
          const n=occurrences.get(b.id)??0;occurrences.set(b.id,n+1);
          out.push(resolveSoundVariation({id:b.id,sound:b.sound==='surface'?soundForSurface(g.surface):b.sound,time:g.frame/60,gain,pitch:b.pitch,enabled:true,count:g.count,impulse:g.impulse,
            emitter:g.emitter,position:g.posCount?g.pos.map(n=>n/g.posCount):null,...(b.variation?{variation:b.variation}:{}),...(b.priority!=null?{priority:b.priority}:{})},n));
        }
      }
      return out;
    }
  };
}

// Reuse core listener orientation and distance law. Doppler is opt-in and uses
// the standard source/listener radial velocity ratio; clamp each velocity to
// avoid unphysical supersonic denominators and stay within preview pitch limits.
export function spatialAudio(source,listener,settings={}) {
  const cfg=normalizeSpatial(settings);
  if(!cfg.enabled)return {gain:1,pan:0,pitch:1};
  const pos=vec(source.position,'source'),at=vec(listener.position,'listener');
  const pose={position:at,forward:vec(listener.forward??[0,0,-1],'listener forward'),up:vec(listener.up??[0,1,0],'listener up')};
  const {distance,pan}=relative(pose,pos);
  let pitch=1;
  if(cfg.doppler&&distance>1e-6) {
    const axis=pos.map((n,i)=>(n-at[i])/distance);
    const radial=v=>v.reduce((n,x,i)=>n+x*axis[i],0);
    const src=clamp(radial(vec(source.velocity??[0,0,0],'source velocity')),-171.5,171.5);
    const lst=clamp(radial(vec(listener.velocity??[0,0,0],'listener velocity')),-171.5,171.5);
    pitch=clamp((343+lst)/(343+src),.5,2);
  }
  return {gain:attenuation(cfg.model,distance,cfg),pan,pitch};
}

// Hann-windowed FFT (at most 8192 PCM samples, zero padded to next power-of-two).
// Returned bands are normalized amplitude energies with fixed frequency ranges:
// low 20–250 Hz, mid 250–2000 Hz, high 2000 Hz–Nyquist. Not microphone capture.
export function analyzeAudioBands(samples,rate) {
  if(!(samples instanceof Float32Array)||!samples.length||samples.length>AUDIO_EVENT_LIMITS.samples||!Number.isInteger(rate)||rate<8000||rate>96000)throw new RangeError('Invalid audio analysis window.');
  const len=samples.length,n=Math.max(2,2**Math.ceil(Math.log2(len))),re=new Float64Array(n),im=new Float64Array(n);
  let total=0,windowPower=0;
  for(let i=0;i<len;i++){
    const x=samples[i];if(!Number.isFinite(x)||Math.abs(x)>1)throw new RangeError('Invalid PCM sample.');
    const win=len<=2?1:.5-.5*Math.cos(2*Math.PI*i/(len-1));total+=x*x;windowPower+=win*win;re[i]=x*win;
  }
  for(let i=1,j=0;i<n;i++){let bit=n>>1;while(j&bit){j^=bit;bit>>=1;}j^=bit;if(i<j)[re[i],re[j]]=[re[j],re[i]];}
  for(let size=2;size<=n;size*=2){
    const half=size/2;
    for(let j=0;j<half;j++){
      const phase=-2*Math.PI*j/size,wr=Math.cos(phase),wi=Math.sin(phase);
      for(let k=j;k<n;k+=size){const p=k+half,r=wr*re[p]-wi*im[p],v=wr*im[p]+wi*re[p];re[p]=re[k]-r;im[p]=im[k]-v;re[k]+=r;im[k]+=v;}
    }
  }
  const energy={low:0,mid:0,high:0};
  for(let i=1;i<=n/2;i++){
    const hz=i*rate/n;if(hz<20)continue;
    const band=hz<250?'low':hz<2000?'mid':'high';
    energy[band]+=(re[i]**2+im[i]**2)*(i===n/2?1:2)/(n*windowPower||1);
  }
  return {rms:Math.sqrt(total/len),...Object.fromEntries(Object.entries(energy).map(([k,v])=>[k,clamp(Math.sqrt(v),0,1)]))};
}
export function audioReactiveValues(scene,bands) {
  const result=Object.create(null);
  for(const m of normalizeAudioScene(scene).reactive){
    const level=clamp(Number.isFinite(bands?.[m.band])?bands[m.band]:0,0,1);
    result[m.parameter]=m.min+(m.max-m.min)*clamp(level*m.sensitivity,0,1);
  }
  return result;
}

// Explicit editor changes only; loading/rebuilding/seeking are not transitions.
export function audioEnabledTransitions(before,after,time){
 if(!Number.isFinite(time)||time<0||time>1e9)throw RangeError('Invalid transition time.');
 if(!before||!after||before.id!==after.id)return [];
 const byId=new Map(before.emitters.map(e=>[e.id,e]));
 return after.emitters.flatMap(e=>{const prev=byId.get(e.id);return prev&&(prev.enabled!==false)!==(e.enabled!==false)?[{type:e.enabled===false?'emitterDisabled':'emitterEnabled',emitter:e.id,time:Math.round(time*60)/60,count:1}]:[];});
}
