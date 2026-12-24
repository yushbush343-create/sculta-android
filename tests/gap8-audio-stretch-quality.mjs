// Reproducible offline fixture assessment; no listening judgement.
// Usage: node tests/gap8-audio-stretch-quality.mjs [stretchModulePath] [outputDirectory]
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
const {timeStretch,pitchShift}=process.argv[2]?await import(pathToFileURL(resolve(process.argv[2]))):await import('../app/src/main/assets/js/vfx-audio-stretch.mjs');
const rate=22050, secs=2, count=secs*rate;
let seed=42;const rng=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296*2-1);
const phases=[220,277.1826,329.6276,440];
const chord=Float32Array.from({length:count},(_,i)=>{
 const t=i/rate,fade=Math.min(1,t/.025,(secs-t)/.06);
 return fade*phases.reduce((s,f,k)=>s+(.16/(1+k*.2))*Math.sin(2*Math.PI*f*t),0);
});
const hits=[.18,.49,.81,1.19,1.6,1.84],drum=new Float32Array(count);
for(const [k,time] of hits.entries()){const at=Math.round(time*rate);for(let i=0;i<Math.min(rate*.09,count-at);i++){const t=i/rate;drum[at+i]+=(.5*Math.sin(2*Math.PI*(85*t-270*t*t))+.3*rng())*Math.exp(-t/.012)*(1-k*.05)}}
let low=0;const noise=Float32Array.from({length:count},(_,i)=>{const t=i/rate;low+=.15*(rng()-low);return low*.6*(.3+.7*Math.sin(Math.PI*t/secs)**2);});
const music=Float32Array.from({length:count},(_,i)=>{
 const t=i/rate,beat=Math.floor(t*4),env=(Math.sin(Math.PI*(t*4%1))*.65+.35);
 return .46*chord[i]+.7*drum[i]+.11*env*Math.sin(2*Math.PI*[110,98,130.8,146.8][beat%4]*t);
});
const fixtures={chord,drum,noise,music};
const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
const peak=x=>x.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
function sinusoid(x,f){
 const begin=Math.round(x.length*.2),end=Math.round(x.length*.75);let sin=0,cos=0,w=0;
 for(let i=begin;i<end;i++){const g=.5-.5*Math.cos(2*Math.PI*(i-begin)/(end-begin-1)),a=2*Math.PI*f*i/rate;sin+=x[i]*Math.sin(a)*g;cos+=x[i]*Math.cos(a)*g;w+=g;}
 return 2*Math.hypot(sin,cos)/w;
}
function bandPeak(x,f){let best={frequency:f,amplitude:0};for(let k=-8;k<=8;k++){const freq=f+k*.125,amplitude=sinusoid(x,freq);if(amplitude>best.amplitude)best={frequency:freq,amplitude};}return best;}
function transients(x,scale){
 const radius=.065;
 return hits.map(time=>{
  const expected=time*scale,lo=Math.max(0,Math.round((expected-radius)*rate)),hi=Math.min(x.length,Math.round((expected+radius)*rate));let strength=0,at=lo;
  for(let i=lo;i<hi;i++){const v=Math.abs(x[i]);if(v>strength){strength=v;at=i;}}
  return {expected,actual:at/rate,errorMs:(at/rate-expected)*1000,peak:strength};
 });
}
function broadBands(x){
 // direct short DFT sampled at octave centers is a coarse spectral profile,
 // not a subjective perceptual score.
 return [100,200,400,800,1600,3200,6400].map(f=>Math.max(...Array.from({length:7},(_,k)=>sinusoid(x,f*(.75+k/12)))));
}
const results={},outputs=[];
for(const [name,x] of Object.entries(fixtures)){
 const variants=[['stretch1.5',()=>timeStretch(x,rate,1.5),1.5,1],['stretch.7',()=>timeStretch(x,rate,.7),.7,1],['pitch+7',()=>pitchShift(x,rate,7),1,2**(7/12)]];
 outputs.push([name+'-source',x]);
 for(const [op,run,timeScale,pitchFactor] of variants){
  const start=performance.now(),y=run(),ms=performance.now()-start;
  const entry={length:y.length,expectedLength:Math.round(x.length*timeScale),ms,peak:peak(y),rmsRatio:rms(y)/rms(x),finite:y.every(Number.isFinite)};
  if(name==='chord')entry.tones=phases.map(f=>({expected:f*pitchFactor,...bandPeak(y,f*pitchFactor),retention:bandPeak(y,f*pitchFactor).amplitude/bandPeak(x,f).amplitude}));
  if(name==='drum')entry.hits=transients(y,timeScale);
  if(name==='noise'){entry.bands=broadBands(y);entry.referenceBands=broadBands(x);}
  results[name+'-'+op]=entry;outputs.push([name+'-'+op,y]);
 }
}
console.log(JSON.stringify(results,null,2));
if(process.argv[3]){
 const dir=resolve(process.argv[3]);await mkdir(dir,{recursive:true});
 function wav(x){const bytes=new Uint8Array(44+x.length*2),v=new DataView(bytes.buffer),put=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i)};put(0,'RIFF');v.setUint32(4,bytes.length-8,true);put(8,'WAVE');put(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);put(36,'data');v.setUint32(40,x.length*2,true);for(let i=0;i<x.length;i++)v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(.999,x[i]))*32767),true);return bytes;}
 for(const [key,x] of outputs)await writeFile(dir+'/'+key+'.wav',wav(x));
 await writeFile(dir+'/metrics.json',JSON.stringify(results,null,2));
}
