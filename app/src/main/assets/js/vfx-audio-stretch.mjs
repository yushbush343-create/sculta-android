// Offline mono WSOLA. Independently implemented from Verhelst & Roelands,
// ICASSP 1993; Driedger & Müller, Applied Sciences 2016 §3.2 (WSOLA).
// Pitch shift uses a bandlimited fractional sampler after time scaling.
// Bounded: 8–48 kHz, 10 s input/output, .5–2 ratio, ±12 semitones.
// Hybrid WSOLA / phase vocoder with isolated transient protection.
// Dense mixed sources are still not guaranteed transparent.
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
// Find isolated short attacks by energy contrast with the immediately
// preceding and following neighborhood. Each protected region is copied once
// at its target onset rather than fed repeatedly into overlap-add.
function protectedAttacks(input,rate){
  const block=Math.max(1,Math.round(rate*.002)),frames=Math.ceil(input.length/block),energy=new Float64Array(frames);
  let peak=0;
  for(let i=0;i<frames;i++){let e=0;for(let j=i*block;j<Math.min(input.length,(i+1)*block);j++)e+=input[j]*input[j];energy[i]=Math.sqrt(e/block);peak=Math.max(peak,energy[i]);}
  if(peak<1e-6)return [];
  const out=[],quiet=peak*.045,high=peak*.18;
  for(let i=0;i<frames;i++){
    if(energy[i]<high)continue;
    const first=i;
    let pre=0;for(let j=Math.max(0,i-5);j<i;j++)pre=Math.max(pre,energy[j]);
    if(pre>Math.max(quiet,energy[i]*.35))continue;
    let last=i,probe=i+1;
    for(;probe<frames&&probe-last<=5;probe++)if(energy[probe]>quiet)last=probe;
    i=last;
    // Preserve bounded attack regions; sustained notes should be time-scaled.
    if(i-first+1>Math.round(.08*rate/block))continue;
    let after=0;for(let j=i+1;j<Math.min(frames,i+6);j++)after=Math.max(after,energy[j]);
    if(after>quiet)continue;
    const start=Math.max(0,first*block-block),end=Math.min(input.length,(i+2)*block);
    if(out.length&&start<out.at(-1).end)continue;
    out.push({start,end,anchor:first*block});
    if(out.length>128)return [];
  }
  return out;
}
function fft(re,im,inverse=false){
 const n=re.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;while(j&bit){j^=bit;bit>>=1;}j^=bit;if(i<j){let v=re[i];re[i]=re[j];re[j]=v;v=im[i];im[i]=im[j];im[j]=v;}}
 for(let len=2;len<=n;len*=2){
   const angle=(inverse?2:-2)*Math.PI/len,wr=Math.cos(angle),wi=Math.sin(angle);
   for(let a=0;a<n;a+=len){let r=1,m=0;for(let k=0;k<len/2;k++){
     const x=a+k,y=x+len/2,tr=re[y]*r-im[y]*m,ti=re[y]*m+im[y]*r;
     re[y]=re[x]-tr;im[y]=im[x]-ti;re[x]+=tr;im[x]+=ti;
     const nr=r*wr-m*wi;m=r*wi+m*wr;r=nr;
   }}
 }
 if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
const wrapPhase=x=>x-2*Math.PI*Math.round(x/(2*Math.PI));
// Separate-bin phase vocoder protects simultaneous nonharmonic frequencies.
// Hann windows and overlap-energy normalization avoid amplitude modulation;
// use a quarter-window output hop and fractional source-center progression.
function phaseStretch(input,rate,target){
 const n=2**Math.round(Math.log2(rate*.064)),hop=n/4,half=n/2,ratio=target/input.length;
 const w=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));
 const out=new Float64Array(target+n),weight=new Float64Array(target+n),re=new Float64Array(n),im=new Float64Array(n),prev=new Float64Array(half+1),phase=new Float64Array(half+1);
 let previous=0,started=false;
 for(let center=0;center<target+half;center+=hop){
   const at=Math.round(center/ratio),delta=at-previous;
   for(let i=0;i<n;i++){re[i]=(input[at+i-half]??0)*w[i];im[i]=0;}
   fft(re,im);
   for(let k=0;k<=half;k++){
     const p=Math.atan2(im[k],re[k]),mag=Math.hypot(re[k],im[k]),omega=2*Math.PI*k/n;
     if(started&&delta){const f=omega+wrapPhase(p-prev[k]-omega*delta)/delta;phase[k]+=f*hop;}else phase[k]=p;
     prev[k]=p;re[k]=mag*Math.cos(phase[k]);im[k]=mag*Math.sin(phase[k]);
   }
   im[0]=im[half]=0;for(let k=1;k<half;k++){re[n-k]=re[k];im[n-k]=-im[k];}
   fft(re,im,true);previous=at;started=true;
   for(let i=0;i<n;i++){const j=center+i-half;if(j>=0&&j<target){out[j]+=re[i]*w[i];weight[j]+=w[i]*w[i];}}
 }
 const result=Float32Array.from({length:target},(_,i)=>weight[i]>1e-10?out[i]/weight[i]:0);
 // Preserve exact endpoint phase of an authored taper, crossfade only short edges.
 const edge=Math.min(Math.round(rate*.006),input.length,target);
 for(let i=0;i<edge;i++){const t=edge>1?i/(edge-1):1;result[i]=input[i]*(1-t)+result[i]*t;
   result[target-1-i]=input[input.length-1-i]*(1-t)+result[target-1-i]*t;}
 return result;
}
// Sustained tonal signals benefit from independent phase bins. A spectral
// concentration test prevents noisy/percussive material using this branch.
function representativePeaks(input,rate){
 const n=Math.min(4096,2**Math.floor(Math.log2(input.length)));
 if(n<512||input.length<rate*.12)return null;
 const re=new Float64Array(n),im=new Float64Array(n),start=Math.floor((input.length-n)/2);
 for(let i=0;i<n;i++)re[i]=input[start+i]*(.5-.5*Math.cos(2*Math.PI*i/n));
 fft(re,im);
 let total=0,peaks=0;const found=[];
 const a=Float64Array.from({length:n/2},(_,i)=>re[i]**2+im[i]**2);
 for(let i=1;i<a.length-1;i++){total+=a[i];if(a[i]>a[i-1]&&a[i]>=a[i+1])peaks+=a[i];}
 for(let i=1;i<a.length-1;i++)if(a[i]>a[i-1]&&a[i]>=a[i+1]&&a[i]>total*.035)found.push({freq:i*rate/n,power:a[i]});
 if(total<1e-10||peaks/total<.35||found.length<3)return null;
 // Strong peak neighborhoods must explain most spectral energy: random/noisy
 // signals can have local peaks, but do not pass this concentrated energy gate.
 let known=0;const bins=new Set();
 for(const p of found){const k=Math.round(p.freq*n/rate);for(let i=Math.max(1,k-2);i<=Math.min(a.length-1,k+2);i++)bins.add(i);}
 for(const i of bins)known+=a[i];
 return known/total>.8?{found,n}:null;
}
function peakRatios(input,output,rate,info){
 const n=info.n,offset=Math.floor((output.length-n)/2);
 if(offset<0)return null;
 const re=new Float64Array(n),im=new Float64Array(n);
 for(let i=0;i<n;i++)re[i]=output[offset+i]*(.5-.5*Math.cos(2*Math.PI*i/n));
 fft(re,im);
 return info.found.map(p=>{const k=Math.round(p.freq*n/rate);let max=0;for(let i=Math.max(1,k-1);i<=Math.min(n/2-1,k+1);i++)max=Math.max(max,re[i]**2+im[i]**2);return Math.sqrt(max/p.power);});
}
function stretchGap(samples,rate,target){
 if(target<=0)return new Float32Array(0);
 if(!samples.length)return new Float32Array(target);
 if(samples.length===target)return samples.slice();
 if(samples.length<rate*.05||target<rate*.05)return fractionalResample(samples,target);
 const ordinary=overlapStretch(samples,rate,target),peaks=representativePeaks(samples,rate);
 if(!peaks)return ordinary;
 const ratios=peakRatios(samples,ordinary,rate,peaks);
 if(!ratios||Math.min(...ratios)>=.72)return ordinary;
 const spectral=phaseStretch(samples,rate,target),alternative=peakRatios(samples,spectral,rate,peaks);
 // Select spectral branch only when every vulnerable peak is measurably improved
 // compared with the original WSOLA result. Preserve the established behavior otherwise.
 let energyA=0,energyB=0;for(let i=0;i<target;i++){energyA+=ordinary[i]**2;energyB+=spectral[i]**2;}
 // Up to 12% level compensation, not an unbounded normalization.
 if(energyB>=energyA*.86*.86&&alternative&&Math.min(...alternative)>Math.min(...ratios)+.08){
   const gain=Math.min(1.12,Math.sqrt(energyA/Math.max(energyB,1e-20)));
   if(gain>1)for(let i=0;i<spectral.length;i++)spectral[i]*=gain;
   return spectral;
 }
 return ordinary;
}
function hybridStretch(input,rate,target){
 if(input.length===target)return input.slice();
 const attacks=protectedAttacks(input,rate);
 if(!attacks.length)return stretchGap(input,rate,target);
 const result=new Float32Array(target),ratio=target/input.length;
 let source=0,dest=0;
 for(const attack of attacks){
   const at=Math.round(attack.anchor*ratio)-(attack.anchor-attack.start),len=attack.end-attack.start;
   // Preserve attacks only when they fit in time and do not overlap another
   // protected onset at the requested compression. Otherwise use the normal
   // stretch path; don't truncate or invent data.
   if(at<dest||at+len>target)return stretchGap(input,rate,target);
   result.set(stretchGap(input.subarray(source,attack.start),rate,at-dest),dest);
   result.set(input.subarray(attack.start,attack.end),at);
   source=attack.end;dest=at+len;
 }
 result.set(stretchGap(input.subarray(source),rate,target-dest),dest);
 return result;
}
function checkTarget(samples,rate,target){
  if(target<Math.ceil(rate*.05)||samples.length<Math.ceil(rate*.05)||target>rate*MAX_SECONDS)throw RangeError('Stretch needs 50 ms to 10 seconds of audio.');
}
export function timeStretch(samples,sampleRate,ratio){
  validate(samples,sampleRate,ratio,.5,2);
  if(ratio===1)return samples.slice();
  const target=Math.round(samples.length*ratio);checkTarget(samples,sampleRate,target);
  return hybridStretch(samples,sampleRate,target);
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
    return fractionalResample(hybridStretch(samples,sampleRate,intermediate),n);
  }
  const short=Math.round(n/factor);
  checkTarget(samples,sampleRate,short);
  return hybridStretch(fractionalResample(samples,short),sampleRate,n);
}
