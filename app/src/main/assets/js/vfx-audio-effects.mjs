// Original, offline mono signal processing. No external assets, AudioContext,
// browser globals or third-party code. Frequencies use Hz, times seconds, levels dB.
export const AUDIO_EFFECT_TYPES = Object.freeze(['gain','filter','eq','distortion','delay','chorus','flanger','phaser','reverb','compressor','limiter','transient']);
const MAX_SECONDS = 10, MAX_EFFECTS = 16, MAX_POINTS = 128;
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
const dbGain = db => 10 ** (db / 20);
const num = (v,d,lo,hi,label) => {
  const x = v ?? d; if (!Number.isFinite(x) || x < lo || x > hi) throw new RangeError('Invalid audio effect '+label+'.'); return x;
};
function normalizeAutomation(input) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_POINTS) throw new RangeError('Invalid gain automation.');
  let last = -1;
  return input.map(p => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new TypeError('Invalid automation point.');
    const time = num(p.time,NaN,0,MAX_SECONDS,'automation time'), value = num(p.value,NaN,-60,24,'automation dB');
    if (time <= last) throw new RangeError('Automation times must increase.'); last = time;
    return {time,value};
  });
}
export function normalizeAudioEffects(chain=[]) {
  if (!Array.isArray(chain) || chain.length > MAX_EFFECTS) throw new RangeError('An audio chain takes at most 16 effects.');
  return chain.map(c => {
    if (!c || typeof c !== 'object' || Array.isArray(c) || !AUDIO_EFFECT_TYPES.includes(c.type)) throw new TypeError('Unknown audio effect.');
    if (c.enabled != null && typeof c.enabled !== 'boolean') throw new TypeError('Invalid audio effect enabled flag.');
    const param=(k,d,l,h)=>num(c[k],d,l,h,k), mix=()=>param('mix',.5,0,1), feedback=(d=.25)=>param('feedback',d,-.9,.9);
    const out={type:c.type,enabled:c.enabled!==false};
    switch(c.type) {
      case 'gain': return {...out,db:param('db',0,-60,24),automation:normalizeAutomation(c.automation)};
      case 'filter': {
        const mode=c.mode??'lowpass'; if(!['lowpass','highpass','bandpass','notch'].includes(mode))throw new RangeError('Invalid filter mode.');
        return {...out,mode,frequency:param('frequency',1000,20,20000),q:param('q',.707,.1,20)};
      }
      case 'eq':return {...out,frequency:param('frequency',1000,20,20000),q:param('q',1,.1,20),db:param('db',0,-24,24)};
      case 'distortion':return {...out,drive:param('drive',2,1,30),mix:mix()};
      case 'delay':return {...out,time:param('time',.2,.001,2),feedback:feedback(),mix:mix()};
      case 'chorus':case 'flanger': {
        const chorus=c.type==='chorus', delay=param('delay',chorus?.018:.004,.001,.06),depth=param('depth',chorus?.003:.002,0,.02);
        if(depth>=delay)throw new RangeError('Modulation depth must be smaller than delay.');
        return {...out,delay,depth,rate:param('rate',chorus?.7:.35,.01,10),feedback:feedback(chorus?0:.35),mix:mix()};
      }
      case 'phaser':return {...out,rate:param('rate',.5,.01,10),depth:param('depth',.7,0,1),feedback:feedback(.3),mix:mix()};
      case 'reverb':return {...out,room:param('room',.6,.1,1),decay:param('decay',1.5,.1,5),damping:param('damping',.4,0,.95),mix:mix()};
      case 'compressor':return {...out,threshold:param('threshold',-18,-60,0),ratio:param('ratio',4,1,20),attack:param('attack',.01,.0001,.5),release:param('release',.15,.001,2),makeup:param('makeup',0,-12,24)};
      case 'limiter':return {...out,ceiling:param('ceiling',-.3,-24,0),release:param('release',.05,.001,2)};
      case 'transient':return {...out,amount:param('amount',.5,-1,1),attack:param('attack',.005,.0001,.05),release:param('release',.1,.01,1)};
    }
  });
}
const wet = (dry, effect, mix) => dry*(1-mix)+effect*mix;
// RBJ-style normalized direct-form I biquad. Clamp valid authored Hz to
// 49% Nyquist-safe sampling frequency when processing a low-rate source.
function biquad(x,sr,e) {
  const w=2*Math.PI*Math.min(e.frequency,sr*.49)/sr,c=Math.cos(w),a=Math.sin(w)/(2*e.q);
  let b0,b1,b2,a0,a1=-2*c,a2;
  if(e.type==='eq'){
    const A=10**(e.db/40);b0=1+a*A;b1=-2*c;b2=1-a*A;a0=1+a/A;a2=1-a/A;
  }else{
    a0=1+a;a2=1-a;
    switch(e.mode){
      case 'lowpass': b0=b2=(1-c)/2;b1=1-c;break;
      case 'highpass':b0=b2=(1+c)/2;b1=-(1+c);break;
      case 'bandpass':b0=a;b1=0;b2=-a;break;
      case 'notch':b0=b2=1;b1=-2*c;break;
    }
  }
  b0/=a0;b1/=a0;b2/=a0;a1/=a0;a2/=a0;
  let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<x.length;i++){const v=x[i],y=b0*v+b1*x1+b2*x2-a1*y1-a2*y2;x[i]=y;x2=x1;x1=v;y2=y1;y1=y;}
}
function delay(x,sr,e) {
  const mod=e.type!=='delay',base=mod?e.delay:e.time,depth=mod?e.depth:0;
  const size=Math.max(4,Math.ceil((base+depth)*sr)+2), ring=new Float32Array(size);let pos=0;
  for(let i=0;i<x.length;i++){
    const t=mod?base+depth*Math.sin(2*Math.PI*e.rate*i/sr):base;
    const at=pos-Math.max(1,t*sr),ip=Math.floor(at),f=at-ip;
    const a=ring[(ip%size+size)%size],b=ring[((ip+1)%size+size)%size],d=a+(b-a)*f;
    const dry=x[i];ring[pos]=dry+e.feedback*d;x[i]=wet(dry,d,e.mix);if(++pos===size)pos=0;
  }
}
function phaser(x,sr,e) {
  const prevX=new Float64Array(4),prevY=new Float64Array(4);let feedback=0;
  for(let i=0;i<x.length;i++){
    const f=Math.min(sr*.49,350*2**(e.depth*(1+Math.sin(2*Math.PI*e.rate*i/sr)))),t=Math.tan(Math.PI*f/sr),a=(t-1)/(t+1);
    const dry=x[i];let v=dry+feedback*e.feedback;
    for(let k=0;k<4;k++){const y=a*v+prevX[k]-a*prevY[k];prevX[k]=v;prevY[k]=y;v=y;}
    feedback=v;x[i]=wet(dry,v,e.mix);
  }
}
function reverb(x,sr,e) {
  // Parallel damped feedback combs, followed by serial diffusion all-passes.
  // Gain from target 60dB amplitude decay, with conservative feedback ceiling.
  const comb=[.0297,.0371,.0411,.0437].map(t=>{const n=Math.max(1,Math.round(sr*t*(.65+e.room)));return {ring:new Float32Array(n),i:0,low:0,g:Math.min(.95,10**(-3*n/(sr*e.decay)))}}),
    allpass=[.005,.0017].map(t=>({ring:new Float32Array(Math.max(1,Math.round(sr*t))),i:0}));
  for(let i=0;i<x.length;i++){
    const dry=x[i];let v=0;
    for(const c of comb){const y=c.ring[c.i];c.low=y*(1-e.damping)+c.low*e.damping;c.ring[c.i]=dry+c.g*c.low;v+=y*.25;if(++c.i===c.ring.length)c.i=0;}
    for(const a of allpass){const d=a.ring[a.i],y=d-.5*v;a.ring[a.i]=v+.5*y;v=y;if(++a.i===a.ring.length)a.i=0;}
    x[i]=wet(dry,v,e.mix);
  }
}
const smooth = (seconds,sr) => Math.exp(-1/(seconds*sr));
function dynamics(x,sr,e) {
  if(e.type==='limiter'){
    const ceiling=dbGain(e.ceiling),release=smooth(e.release,sr);let gain=1;
    for(let i=0;i<x.length;i++){const v=x[i],want=Math.min(1,ceiling/Math.max(Math.abs(v),1e-20));gain=want<gain?want:want+(gain-want)*release;x[i]=clamp(v*gain,-ceiling,ceiling);}
    return;
  }
  const attack=smooth(e.attack,sr),release=smooth(e.release,sr);
  let env=0,fast=0,slow=0,gain=1;
  const threshold=e.threshold??0,ratio=e.ratio??1,makeup=dbGain(e.makeup??0);
  for(let i=0;i<x.length;i++){
    const v=x[i],a=Math.abs(v);
    if(e.type==='compressor'){
      const db=20*Math.log10(Math.max(a,1e-12)),want=dbGain(Math.min(0,(threshold-db)*(1-1/ratio)));
      const p=want<gain?attack:release;gain=want+(gain-want)*p;x[i]=v*gain*makeup;
    }else{
      fast=a+(fast-a)*attack;slow=a+(slow-a)*release;env=Math.max(0,fast-slow);
      x[i]=v*(1+e.amount*clamp(env/Math.max(fast,1e-12),0,1));
    }
  }
}
function gain(x,sr,e){
  let next=0;const p=e.automation;
  for(let i=0;i<x.length;i++){
    const t=i/sr;while(next+1<p.length&&p[next+1].time<=t)next++;
    let db=e.db;
    if(p.length){const a=p[next],b=p[next+1];db+=!b||t<=a.time?a.value:a.value+(b.value-a.value)*(t-a.time)/(b.time-a.time);}
    x[i]*=dbGain(db);
  }
}
// Offline processing returns a detached copy, same samples/length. Reserve
// trailing silence in the source buffer to retain effect tails. Unclipped
// floating-point processing is intentional; put a limiter last for PCM output.
export function processAudioEffects(samples,sampleRate,chain=[]){
  if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000)throw new RangeError('Invalid audio sample rate.');
  if(!(samples instanceof Float32Array)||samples.length>sampleRate*MAX_SECONDS||!samples.every(Number.isFinite)||samples.some(x=>Math.abs(x)>16))throw new RangeError('Invalid audio PCM (mono Float32, <=10s, bounded finite samples).');
  const effects=normalizeAudioEffects(chain),out=new Float32Array(samples);
  for(const e of effects){if(!e.enabled)continue;
    switch(e.type){
      case 'gain':gain(out,sampleRate,e);break;
      case 'filter':case 'eq':biquad(out,sampleRate,e);break;
      case 'distortion':{const norm=Math.tanh(e.drive);for(let i=0;i<out.length;i++)out[i]=wet(out[i],Math.tanh(out[i]*e.drive)/norm,e.mix);break;}
      case 'delay':case 'chorus':case 'flanger':delay(out,sampleRate,e);break;
      case 'phaser':phaser(out,sampleRate,e);break;
      case 'reverb':reverb(out,sampleRate,e);break;
      default:dynamics(out,sampleRate,e);
    }
    if(!out.every(Number.isFinite)||out.some(x=>Math.abs(x)>1e12))throw new RangeError('Audio processing exceeded its finite headroom.');
  }
  return out;
}
