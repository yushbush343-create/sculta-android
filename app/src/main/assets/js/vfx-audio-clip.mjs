import {timeStretch,pitchShift} from './vfx-audio-stretch.mjs';
// Non-destructive mono clip editing and bounded offline analysis.
// RIFF/WAVE header semantics: Microsoft WAVEFORMATEX, RIFF overview.
// Windowed sinc: Smith, DSP Guide chapter 16. Standard independently written
// radix-2 FFT, Hann amplitude correction and short-time Fourier transform.
const MAX_SECONDS=10, MAX_RATE=48000, MAX_SAMPLES=MAX_SECONDS*MAX_RATE, MAX_OPS=64, MAX_LAYERS=16;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const finite=(x,a,b,name)=>{if(!Number.isFinite(x)||x<a||x>b)throw RangeError('Invalid '+name+'.');return x;};
const integer=(x,a,b,name)=>{finite(x,a,b,name);if(!Number.isInteger(x))throw RangeError('Invalid '+name+'.');return x;};
const rateOf=x=>integer(x,8000,MAX_RATE,'sample rate');
const samplesOf=(x,max=MAX_SAMPLES)=>{
  if(!(x instanceof Float32Array))throw TypeError('Expected Float32 PCM.');
  if(!x.length||x.length>max)throw RangeError('Invalid PCM length.');
  if(!x.every(Number.isFinite))throw RangeError('Nonfinite PCM sample.');
  return x;
};
const freezeClip=c=>Object.freeze({...c,operations:Object.freeze(c.operations.map(o=>Object.freeze(o)))});
export function createClip(sourceId,sampleRate,length){
  if(typeof sourceId!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(sourceId))throw TypeError('Invalid sample source ID.');
  rateOf(sampleRate);integer(length,1,sampleRate*MAX_SECONDS,'sample length');
  return freezeClip({version:1,sourceId,sampleRate,sourceLength:length,length,operations:[]});
}
function normalizeOp(op,length,rate){
  if(!op||typeof op!=='object')throw TypeError('Invalid clip operation.');
  switch(op.type){
    case 'trim':{const start=integer(op.start,0,length-1,'trim start'),end=integer(op.end,start+1,length,'trim end');return {type:'trim',start,end};}
    case 'reverse':return {type:'reverse'};
    case 'stretch':{const ratio=finite(op.ratio,.5,2,'stretch ratio');if(length<rate*.05||Math.round(length*ratio)>rate*MAX_SECONDS)throw RangeError('Stretch exceeds clip limits.');return {type:'stretch',ratio};}
    case 'pitch':{if(length<rate*.05)throw RangeError('Clip is too short for pitch shift.');return {type:'pitch',semitones:finite(op.semitones,-12,12,'pitch shift')};}
    case 'gain':return {type:'gain',gain:finite(op.gain,0,16,'gain')};
    case 'normalize':return {type:'normalize',peak:finite(op.peak??1,0,1,'peak')};
    case 'fade':return {type:'fade',in:integer(op.in??0,0,length,'fade in'),out:integer(op.out??0,0,length,'fade out')};
    default:throw TypeError('Unknown clip operation.');
  }
}
export function normalizeClip(clip){
  if(!clip||clip.version!==1||!Array.isArray(clip.operations)||clip.operations.length>MAX_OPS)throw RangeError('Invalid clip recipe.');
  const base=createClip(clip.sourceId,clip.sampleRate,clip.sourceLength);
  let length=base.length;
  const operations=clip.operations.map(op=>{const o=normalizeOp(op,length,base.sampleRate);if(o.type==='trim')length=o.end-o.start;else if(o.type==='stretch')length=Math.round(length*o.ratio);return o;});
  if(clip.length!==length)throw RangeError('Invalid clip length.');
  return {...base,length,operations};
}
export function editClip(clip,op){
  const c=normalizeClip(clip);
  if(c.operations.length>=MAX_OPS)throw RangeError('Too many clip operations.');
  const next=normalizeOp(op,c.length,c.sampleRate);
  return freezeClip({...c,length:next.type==='trim'?next.end-next.start:next.type==='stretch'?Math.round(c.length*next.ratio):c.length,operations:[...c.operations,next]});
}
export function splitClip(clip,at){
  const c=normalizeClip(clip);integer(at,1,c.length-1,'split position');
  return [editClip(c,{type:'trim',start:0,end:at}),editClip(c,{type:'trim',start:at,end:c.length})];
}
export function renderClip(clip,source,{sampleRate=clip?.sampleRate}={}){
  const c=normalizeClip(clip),src=samplesOf(source,c.sampleRate*MAX_SECONDS);
  rateOf(sampleRate);if(src.length!==c.sourceLength)throw RangeError('Sample length does not match recipe.');
  let data=src.slice();
  for(const op of c.operations){
    switch(op.type){
      case 'trim': data=data.slice(op.start,op.end);break;
      case 'reverse':data.reverse();break;
      case 'stretch':data=timeStretch(data,c.sampleRate,op.ratio);break;
      case 'pitch':data=pitchShift(data,c.sampleRate,op.semitones);break;
      case 'gain':for(let i=0;i<data.length;i++)data[i]*=op.gain;break;
      case 'normalize':{let peak=0;for(const v of data)peak=Math.max(peak,Math.abs(v));if(peak)for(let i=0;i<data.length;i++)data[i]=data[i]/peak*op.peak;break;}
      case 'fade':for(let i=0;i<data.length;i++){
        const a=op.in?clamp(i/Math.max(1,op.in-1),0,1):1,b=op.out?clamp((data.length-1-i)/Math.max(1,op.out-1),0,1):1;
        data[i]*=Math.min(a,b);
      }break;
    }
    if(!data.every(Number.isFinite))throw RangeError('Clip operation overflowed PCM.');
  }
  if(sampleRate!==c.sampleRate)data=resample(data,c.sampleRate,sampleRate);
  return {samples:data,sampleRate};
}
// Symmetric Blackman-windowed low-pass sinc, with DC normalization at edges.
// Bounded 24-tap each side; more taps can improve steep transition bands.
export function resample(samples,from,to){
  rateOf(from);rateOf(to);samplesOf(samples,from*MAX_SECONDS);
  if(from===to)return samples.slice();
  const n=Math.max(1,Math.round(samples.length*to/from)),out=new Float32Array(n), cutoff=Math.min(1,to/from)*.94;
  const radius=24;
  // Precompute phase kernels for efficient mobile-sized offline renders.
  const phaseCount=256,kernels=Array.from({length:phaseCount},(_,p)=>Float64Array.from({length:radius*2},(_,k)=>{
    const x=k-radius+1-p/phaseCount,r=Math.abs(x)/radius;
    if(r>=1)return 0;
    const z=Math.PI*x*cutoff;
    return cutoff*(Math.abs(z)<1e-12?1:Math.sin(z)/z)*(.42+.5*Math.cos(Math.PI*r)+.08*Math.cos(2*Math.PI*r));
  }));
  for(let i=0;i<n;i++){
    const at=i*from/to,base=Math.floor(at),phase=Math.min(phaseCount-1,Math.round((at-base)*phaseCount)),w=kernels[phase];
    let sum=0,weight=0;
    for(let k=0;k<w.length;k++){const j=base+k-radius+1;if(j<0||j>=samples.length)continue;sum+=samples[j]*w[k];weight+=w[k];}
    out[i]=Math.abs(weight)>1e-12?sum/weight:samples[Math.min(samples.length-1,base)];
  }
  return samplesOf(out,to*MAX_SECONDS);
}
export function measureAudio(samples){
  samplesOf(samples);let sum=0,peak=0,clipped=0,dc=0;
  for(const value of samples){const a=Math.abs(value);peak=Math.max(peak,a);sum+=value*value;dc+=value;if(a>1)clipped++;}
  const rms=Math.sqrt(sum/samples.length);
  return {peak,rms,dc:dc/samples.length,clipped,peakDb:peak?20*Math.log10(peak):-Infinity,rmsDb:rms?20*Math.log10(rms):-Infinity};
}
export function mixClips(layers,{sampleRate=22050,duration}={}){
  rateOf(sampleRate);
  if(!Array.isArray(layers)||!layers.length||layers.length>MAX_LAYERS)throw RangeError('Invalid audio layers.');
  const full=duration===undefined?null:Math.max(1,Math.round(finite(duration,1/sampleRate,MAX_SECONDS,'mix duration')*sampleRate));
  const parts=[];let end=0;
  for(const l of layers){
    if(!l||typeof l!=='object')throw TypeError('Invalid audio layer.');
    const offset=Math.round(finite(l.offset??0,0,MAX_SECONDS,'layer offset')*sampleRate), gain=finite(l.gain??1,0,16,'layer gain');
    const data=renderClip(l.clip,l.source,{sampleRate}).samples;
    if(offset+data.length>sampleRate*MAX_SECONDS)throw RangeError('Mixed audio exceeds 10 seconds.');
    end=Math.max(end,offset+data.length);parts.push({offset,data,gain:l.mute===true?0:gain});
  }
  const samples=new Float32Array(full??end);
  for(const {offset,data,gain} of parts)for(let i=0;i<data.length&&offset+i<samples.length;i++)samples[offset+i]+=data[i]*gain;
  return {samples,sampleRate,meter:measureAudio(samples)};
}
export function waveformPeaks(samples,bins=256){
  samplesOf(samples);integer(bins,1,4096,'waveform bins');
  bins=Math.min(bins,samples.length);const result=new Float32Array(bins*2);
  for(let i=0;i<bins;i++){
    let lo=Infinity,hi=-Infinity;
    for(let k=Math.floor(i*samples.length/bins);k<Math.floor((i+1)*samples.length/bins);k++){lo=Math.min(lo,samples[k]);hi=Math.max(hi,samples[k]);}
    result[i*2]=lo;result[i*2+1]=hi;
  }
  return result;
}
const fftLength=n=>{integer(n,64,4096,'FFT size');if(n&(n-1))throw RangeError('FFT size must be a power of two.');return n;};
function fftAt(samples,offset,n){
  const real=new Float64Array(n),imag=new Float64Array(n);let weight=0;
  for(let i=0;i<n;i++){const w=.5-.5*Math.cos(2*Math.PI*i/(n-1));real[i]=(samples[offset+i]??0)*w;weight+=w;}
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
    if(i<j){const r=real[i];real[i]=real[j];real[j]=r;}
  }
  for(let step=2;step<=n;step*=2){
    const angle=-2*Math.PI/step,cr=Math.cos(angle),ci=Math.sin(angle);
    for(let i=0;i<n;i+=step){
      let wr=1,wi=0;
      for(let k=0;k<step/2;k++){
        const a=i+k,b=a+step/2,r=wr*real[b]-wi*imag[b],m=wr*imag[b]+wi*real[b];
        real[b]=real[a]-r;imag[b]=imag[a]-m;real[a]+=r;imag[a]+=m;
        const v=wr*cr-wi*ci;wi=wr*ci+wi*cr;wr=v;
      }
    }
  }
  return Float32Array.from({length:n/2+1},(_,i)=>Math.hypot(real[i],imag[i])*(i===0||i===n/2?1:2)/weight);
}
export function spectrum(samples,sampleRate,{fftSize=1024,offset=0}={}){
  rateOf(sampleRate);samplesOf(samples,sampleRate*MAX_SECONDS);fftLength(fftSize);integer(offset,0,samples.length-1,'FFT offset');
  return {magnitudes:fftAt(samples,offset,fftSize),binHz:sampleRate/fftSize};
}
export function spectrogram(samples,sampleRate,{fftSize=1024,hop=Math.floor(fftSize/2)}={}){
  rateOf(sampleRate);samplesOf(samples,sampleRate*MAX_SECONDS);fftLength(fftSize);integer(hop,1,fftSize,'spectrogram hop');
  const frames=Math.max(1,1+Math.floor((samples.length-fftSize)/hop)),bins=fftSize/2+1;
  if(frames*bins>2e6)throw RangeError('Spectrogram too dense.');
  const magnitudes=new Float32Array(frames*bins);
  for(let i=0;i<frames;i++)magnitudes.set(fftAt(samples,i*hop,fftSize),i*bins);
  return {magnitudes,frames,bins,binHz:sampleRate/fftSize,stepSeconds:hop/sampleRate};
}
export function decodeWav(input){
  const bytes=input instanceof ArrayBuffer?new Uint8Array(input):input;
  if(!(bytes instanceof Uint8Array))throw TypeError('Expected WAV bytes.');
  if(bytes.length>4*1024*1024)throw RangeError('WAV file too large.');
  if(bytes.length<12)throw RangeError('Truncated RIFF header.');
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),text=(a,b)=>String.fromCharCode(...bytes.subarray(a,b));
  if(text(0,4)!=='RIFF'||text(8,12)!=='WAVE')throw TypeError('Invalid RIFF/WAVE.');
  const limit=d.getUint32(4,true)+8;
  if(limit!==bytes.length)throw RangeError('Invalid RIFF length.');
  let fmt=null,pcm=null;
  for(let at=12;at<limit;){
    if(at+8>limit)throw RangeError('Truncated chunk header.');
    const tag=text(at,at+4),size=d.getUint32(at+4,true),start=at+8,end=start+size;
    if(end>limit||end+(size&1)>limit)throw RangeError('Truncated WAV chunk.');
    if(tag==='fmt '){if(fmt||size<16)throw RangeError('Invalid format chunk.');fmt={start,size};}
    if(tag==='data'){if(pcm)throw RangeError('Duplicate sample chunk.');pcm={start,size};}
    at=end+(size&1);
  }
  if(!fmt||!pcm)throw RangeError('Missing WAV chunks.');
  const p=fmt.start,kind=d.getUint16(p,true),channels=d.getUint16(p+2,true),sampleRate=rateOf(d.getUint32(p+4,true)),byteRate=d.getUint32(p+8,true),block=d.getUint16(p+12,true),bits=d.getUint16(p+14,true);
  if(![1,2].includes(channels)||!(kind===1&&[8,16,24,32].includes(bits)||kind===3&&bits===32)||block!==channels*bits/8||byteRate!==sampleRate*block||pcm.size%block)throw RangeError('Unsupported or invalid WAV format.');
  const n=integer(pcm.size/block,1,sampleRate*MAX_SECONDS,'WAV sample length'),samples=new Float32Array(n),step=bits/8;
  const value=i=>{
    if(kind===3)return d.getFloat32(i,true);
    if(bits===8)return(d.getUint8(i)-128)/128;
    if(bits===16)return d.getInt16(i,true)/32768;
    if(bits===24)return ((d.getUint8(i)|d.getUint8(i+1)<<8|d.getUint8(i+2)<<16)<<8>>8)/8388608;
    return d.getInt32(i,true)/2147483648;
  };
  for(let i=0;i<n;i++){
    let sum=0;for(let c=0;c<channels;c++){const v=value(pcm.start+i*block+c*step);if(!Number.isFinite(v))throw RangeError('Nonfinite WAV sample.');sum+=v;}
    samples[i]=clamp(sum/channels,-1,1);
  }
  return {samples,sampleRate};
}
