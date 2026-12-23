// Offline mono WSOLA. Independently implemented from Verhelst & Roelands,
// ICASSP 1993; Driedger & Müller, Applied Sciences 2016 §3.2 (WSOLA).
// Pitch shift uses a bandlimited fractional sampler after time scaling.
// Bounded: 8–48 kHz, 10 s input/output, .5–2 ratio, ±12 semitones.
// WSOLA prioritizes the dominant waveform; dense polyphony and sharp
// transients are not guaranteed transparent.
const MAX_SECONDS=10, clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function validate(samples,rate,value,min,max){
  if(!(samples instanceof Float32Array))throw TypeError('Expected Float32 PCM.');
  if(!Number.isInteger(rate)||rate<8000||rate>48000||!samples.length||samples.length>rate*MAX_SECONDS||!samples.every(Number.isFinite)||!Number.isFinite(value)||value<min||value>max)throw RangeError('Invalid audio stretch input.');
}
function overlapStretch(input,rate,target){
  if(target===input.length)return input.slice();
  // 40 ms window, 50% overlap; bounded ±12 ms source-frame search.
  // A fixed output hop and absolute expected input position prevent cumulative drift.
  const n=input.length, window=Math.min(Math.round(rate*.04),Math.floor(n/2),target);
  const hop=Math.floor(window/2), search=Math.max(1,Math.round(rate*.012)),out=new Float32Array(target);
  if(hop<2)throw RangeError('Clip is too short to stretch.');
  const ratio=target/n, limit=n-window;
  out.set(input.subarray(0,window));
  // Similarity is normalized cross-correlation; nearby position wins ties.
  const stride=Math.max(1,Math.floor(rate/8000));
  for(let pos=hop;pos<target;pos+=hop){
    const remaining=target-pos, take=Math.min(window,remaining),overlap=Math.min(hop,take);
    const expected=clamp(Math.round(pos/ratio),0,limit);
    let candidate=expected,best=-Infinity;
    // A new segment overlaps the immediately previous output, which already
    // contains all waveform continuity corrections from earlier frames.
    const from=Math.max(0,expected-search),to=Math.min(limit,expected+search);
    const evaluate=start=>{
      let cross=0,a2=0,b2=0;
      for(let k=0;k<overlap;k+=stride){const a=out[pos+k],b=input[start+k];cross+=a*b;a2+=a*a;b2+=b*b;}
      const score=(a2>1e-14&&b2>1e-14?cross/Math.sqrt(a2*b2):a2<=1e-14&&b2<=1e-14?1:0)
        -Math.abs(start-expected)*1e-7;
      if(score>best){best=score;candidate=start;}
    };
    // Coarse search followed by exact local refinement. All inner loops bounded.
    evaluate(expected);
    for(let i=from;i<=to;i+=stride)evaluate(i);
    const coarse=candidate;
    for(let i=Math.max(from,coarse-stride);i<=Math.min(to,coarse+stride);i++)evaluate(i);
    for(let k=0;k<take;k++){
      if(k<overlap){
        const blend=overlap>1?.5-.5*Math.cos(Math.PI*k/(overlap-1)):1;
        out[pos+k]=out[pos+k]*(1-blend)+input[candidate+k]*blend;
      }else out[pos+k]=input[candidate+k];
    }
  }
  // Keep the authored original endpoint (important for samples with tapered
  // tails). Blend only the terminal overlap to preserve the last local pitch.
  const tail=Math.min(hop,target,n);
  for(let i=0;i<tail;i++){
    const t=tail>1?.5-.5*Math.cos(Math.PI*i/(tail-1)):1;
    const j=target-tail+i;out[j]=out[j]*(1-t)+input[n-tail+i]*t;
  }
  return out;
}
function checkTarget(samples,rate,target){
  if(target<Math.ceil(rate*.05)||samples.length<Math.ceil(rate*.05)||target>rate*MAX_SECONDS)throw RangeError('Stretch needs 50 ms to 10 seconds of audio.');
}
export function timeStretch(samples,sampleRate,ratio){
  validate(samples,sampleRate,ratio,.5,2);
  if(ratio===1)return samples.slice();
  const target=Math.round(samples.length*ratio);checkTarget(samples,sampleRate,target);
  return overlapStretch(samples,sampleRate,target);
}
// Rational positioning is computed from exact source/output frame counts,
// not an integer fake sample rate. Blackman-sinc interpolation prevents alias
// on upward transposition and keeps DC gain normalized at boundaries.
function fractionalResample(input,target){
  if(input.length===target)return input.slice();
  const ratio=input.length/target, radius=24, cutoff=Math.min(1,1/ratio)*.94, phases=256;
  const kernels=Array.from({length:phases},(_,p)=>Float64Array.from({length:radius*2},(_,k)=>{
    const x=k-radius+1-p/phases,r=Math.abs(x)/radius,z=Math.PI*x*cutoff;
    return r>=1?0:cutoff*(Math.abs(z)<1e-12?1:Math.sin(z)/z)*(.42+.5*Math.cos(Math.PI*r)+.08*Math.cos(2*Math.PI*r));
  }));
  const out=new Float32Array(target);
  for(let i=0;i<target;i++){
    const at=i*ratio,base=Math.floor(at),phase=Math.min(phases-1,Math.round((at-base)*phases)),w=kernels[phase];
    let sum=0,total=0;
    for(let k=0;k<w.length;k++){const j=base+k-radius+1;if(j<0||j>=input.length)continue;sum+=input[j]*w[k];total+=w[k];}
    out[i]=Math.abs(total)>1e-12?sum/total:input[Math.min(input.length-1,base)];
  }
  return out;
}
export function pitchShift(samples,sampleRate,semitones){
  validate(samples,sampleRate,semitones,-12,12);
  if(semitones===0)return samples.slice();
  // Stretch then resample, or resample then stretch when the first intermediate
  // would exceed 10 seconds. Both preserve final sample count and ratio.
  const factor=2**(semitones/12),n=samples.length,intermediate=Math.round(n*factor);
  if(intermediate<=sampleRate*MAX_SECONDS&&intermediate>=sampleRate*.05){
    checkTarget(samples,sampleRate,intermediate);
    return fractionalResample(overlapStretch(samples,sampleRate,intermediate),n);
  }
  const short=Math.round(n/factor);
  checkTarget(samples,sampleRate,short);
  return overlapStretch(fractionalResample(samples,short),sampleRate,n);
}
