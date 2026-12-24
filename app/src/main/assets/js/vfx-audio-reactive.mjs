// Feed-forward analysis of an independently authored sound, not mixed particle output.
import {analyzeAudioBands,normalizeAudioScene} from './vfx-audio-events.mjs';
const RATE=20,STEP=1/RATE,ATTACK=.025,RELEASE=.15;
const BANDS=['rms','low','mid','high','onset'];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const zero=()=>({rms:0,low:0,mid:0,high:0,onset:0});
export function createAudioReaction({samples,sampleRate,scene,parameters=[],loop=false}){
 if(!(samples instanceof Float32Array)||!samples.length||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000||samples.length>sampleRate*10||!samples.every(Number.isFinite))throw new RangeError('Invalid reactive PCM.');
 const config=normalizeAudioScene(scene),byId=new Map(parameters.filter(p=>p.type==='float'&&Number.isFinite(p.min)&&Number.isFinite(p.max)&&p.min<=p.max&&Number.isFinite(p.value)).map(p=>[p.id,p]));
 const ignored=config.reactive.filter(m=>!byId.has(m.parameter)).map(m=>m.parameter),maps=config.reactive.filter(m=>byId.has(m.parameter));
 const duration=samples.length/sampleRate,frames=Math.ceil(duration*RATE),width=Math.min(8192,Math.max(256,2**Math.ceil(Math.log2(sampleRate*.05)))),window=new Float32Array(width);
 const history=[],smooth=zero();let previous=0;
 if(maps.length)for(let i=0;i<frames+1;i++){
  const at=Math.round(i*STEP*sampleRate);window.fill(0);for(let k=0;k<width;k++){const j=at+k-(width>>1);if(j>=0&&j<samples.length)window[k]=clamp(samples[j],-1,1);}
  const raw=analyzeAudioBands(window,sampleRate);raw.onset=clamp((raw.rms-previous)*4,0,1);previous=raw.rms;
  for(const b of BANDS){const factor=1-Math.exp(-STEP/(raw[b]>smooth[b]?ATTACK:RELEASE));smooth[b]+=(raw[b]-smooth[b])*factor;}
  history.push({...smooth});
 }
 const last=new Map();
 function bandsAt(time){if(!Number.isFinite(time)||time<0)throw new RangeError('Invalid reactive time.');if(!history.length)return zero();const t=loop?time%duration:time;
  if(t>duration){const fade=Math.exp(-(t-duration)/RELEASE);return Object.fromEntries(BANDS.map(k=>[k,history.at(-1)[k]*fade]));}
  const index=Math.min(frames,t*RATE),a=Math.floor(index),b=Math.min(frames,a+1),f=index-a;
  return Object.fromEntries(BANDS.map(k=>[k,history[a][k]*(1-f)+history[b][k]*f]));
 }
 function restore(){last.clear();return Object.fromEntries(maps.map(m=>[m.parameter,byId.get(m.parameter).value]));}
 return {active:maps.length>0,ignored,duration,bandsAt,restore,
  sample(time){const bands=bandsAt(time),out=Object.create(null);for(const m of maps){const p=byId.get(m.parameter),v=clamp(m.min+(m.max-m.min)*clamp(bands[m.band]*m.sensitivity,0,1),p.min,p.max),deadband=Math.max(1e-6,Math.min(.01,(p.max-p.min)*.002));if(!last.has(m.parameter)||Math.abs(v-last.get(m.parameter))>=deadband){out[m.parameter]=v;last.set(m.parameter,v);}}return out;}
 };
}
