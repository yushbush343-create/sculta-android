// Versioned, offline-editable sound document. Source WAV is bounded and held
// once as base64; clip edits store operations rather than duplicating PCM.
import { getAudioPreset, normalizeAudioPreset, renderAudioPreset } from './vfx-audio-library.mjs';
import { normalizeAudioGraph, renderAudioGraph } from './vfx-audio-graph.mjs';
import { normalizeAudioEffects, processAudioEffects } from './vfx-audio-effects.mjs';
import { normalizeAudioMixer, renderAudioMixer } from './vfx-audio-mixer.mjs';
import { createClip, normalizeClip, renderClip, decodeWav } from './vfx-audio-clip.mjs';
const MAX_BYTES=4*1024*1024;
const bounded=(n,lo,hi,name)=>{if(!Number.isFinite(n)||n<lo||n>hi)throw RangeError('Invalid '+name+'.');return n;};
const integer=(n,lo,hi,name)=>{bounded(n,lo,hi,name);if(!Number.isInteger(n))throw RangeError('Invalid '+name+'.');return n;};
const base64=bytes=>{
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
};
const unbase64=data=>{
 if(typeof data!=='string'||data.length>Math.ceil(MAX_BYTES/3)*4||data.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(data))throw RangeError('Invalid audio sample data.');
 const s=atob(data);if(s.length>MAX_BYTES)throw RangeError('Audio sample is too large.');
 return Uint8Array.from(s,c=>c.charCodeAt(0));
};
let sampleCache=null;
function sampleData(data){
 if(sampleCache?.data===data)return sampleCache.decoded;
 const decoded=decodeWav(unbase64(data));sampleCache={data,decoded};return decoded;
}
export function createAudioDocument(){
 return {version:1,mode:'preset',sampleRate:22050,seed:1,duration:1,preset:getAudioPreset('horror-breath'),
 graph:{version:1,nodes:[{id:'osc',type:'oscillator',params:{wave:'sine',frequency:220}},{id:'env',type:'envelope',params:{attack:.02,decay:.1,sustain:.5,release:.12}}],edges:[{from:'osc',to:'env',input:'signal'}],output:'env'},
 clip:null,sample:null,effects:[]};
}
export function normalizeAudioDocument(input){
 if(!input||input.version!==1||!['preset','graph','sample','mix'].includes(input.mode))throw RangeError('Invalid audio document version or mode.');
 const sampleRate=integer(input.sampleRate??22050,8000,48000,'sample rate'),seed=integer(input.seed??1,0,0xffffffff,'seed'),duration=bounded(input.duration??1,.01,10,'duration');
 const preset=input.preset==null?null:normalizeAudioPreset(input.preset),graph=input.graph==null?null:normalizeAudioGraph(input.graph),effects=normalizeAudioEffects(input.effects);
 let sample=null,clip=null;
 if(input.sample!=null){
  const {samples,sampleRate:rate}=sampleData(input.sample.data);
  sample={id:'sample',name:String(input.sample.name??'Sample').slice(0,100),data:input.sample.data};
  clip=normalizeClip(input.clip??createClip('sample',rate,samples.length));
  if(clip.sourceId!=='sample'||clip.sampleRate!==rate||clip.sourceLength!==samples.length)throw RangeError('Clip source does not match sample.');
 }else if(input.clip!=null)throw RangeError('Missing clip sample.');
 if(input.mode==='preset'&&!preset||input.mode==='graph'&&!graph||input.mode==='sample'&&!sample)throw RangeError('Missing source for audio mode.');
 const mixer=input.mixer==null?null:normalizeAudioMixer(input.mixer);
 if(mixer)for(const t of mixer.tracks){if(t.source==='sample'&&!sample||t.source==='graph'&&!graph||t.source==='preset'&&!preset)throw RangeError('Missing mixer source.');if(!['sample','graph','preset'].includes(t.source))getAudioPreset(t.source);}
 if(input.mode==='mix'&&!mixer)throw RangeError('Missing mixer.');
 return {version:1,mode:input.mode,sampleRate,seed,duration,preset,graph,clip,sample,effects,...(mixer?{mixer}:{})};
}
export function importAudioSample(bytes,name='Sample'){
 if(!(bytes instanceof Uint8Array)||bytes.length>MAX_BYTES)throw RangeError('WAV file is too large.');
 const {samples,sampleRate}=decodeWav(bytes),d=createAudioDocument();
 return normalizeAudioDocument({...d,mode:'sample',sampleRate,sample:{id:'sample',name,data:base64(bytes)},clip:createClip('sample',sampleRate,samples.length)});
}
export function renderAudioDocument(input){
 const d=normalizeAudioDocument(input);
 const source = id => {
   if(id==='preset')return renderAudioPreset(d.preset,{sampleRate:d.sampleRate,seed:d.seed});
   if(id==='graph')return renderAudioGraph(d.graph,{sampleRate:d.sampleRate,duration:d.duration,seed:d.seed,headroom:true});
   if(id==='sample')return renderClip(d.clip,sampleData(d.sample.data).samples,{sampleRate:d.sampleRate}).samples;
   return renderAudioPreset(id,{sampleRate:d.sampleRate,seed:d.seed});
 };
 let samples;
 if(d.mode==='mix'){
   const sources=new Map();
   for(const t of d.mixer.tracks)if(!sources.has(t.source))sources.set(t.source,{samples:source(t.source),sampleRate:d.sampleRate});
   samples=renderAudioMixer(d.mixer,sources,{sampleRate:d.sampleRate}).samples;
 }else samples=source(d.mode);
 return {samples:processAudioEffects(samples,d.sampleRate,d.effects),sampleRate:d.sampleRate};
}
// 10s studio exports (cue-specific encoder intentionally retains its 4s bound).
export function encodeAudioWav(samples,sampleRate){
 integer(sampleRate,8000,48000,'sample rate');
 if(!(samples instanceof Float32Array)||!samples.length||samples.length>sampleRate*10||!samples.every(Number.isFinite))throw RangeError('Invalid WAV samples.');
 const bytes=new Uint8Array(44+samples.length*2),v=new DataView(bytes.buffer),put=(i,s)=>{for(let j=0;j<s.length;j++)bytes[i+j]=s.charCodeAt(j);};
 put(0,'RIFF');v.setUint32(4,bytes.length-8,true);put(8,'WAVE');put(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);put(36,'data');v.setUint32(40,samples.length*2,true);
 for(let i=0;i<samples.length;i++)v.setInt16(44+i*2,Math.max(-32768,Math.min(32767,Math.round(samples[i]*32768))),true);
 return bytes;
}
