// Original bounded procedural mono SFX. All synthesis is deterministic and offline;
// no recordings, sample libraries, model downloads, or audio device are required.
const TAU = Math.PI * 2;
const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
const smooth = x => { x=clamp(x,0,1);return x*x*(3-2*x); };
const decay = (t,life) => Math.exp(-t/life);
const hash = s => { let h=2166136261; for(const c of s) h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0; };
function rng(seed) {
  let x=seed>>>0;
  return () => { x=(x+0x6D2B79F5)>>>0; let t=Math.imul(x^(x>>>15),1|x);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296; };
}
const sampleRateCheck = rate => {
  if (!Number.isInteger(rate)||rate<8000||rate>48000) throw new RangeError('Sample rate must be an integer from 8000 to 48000 Hz.');
  return rate;
};

// Filters are one-pole, with sample-rate-invariant coefficients. Noise bands come
// from the difference of independently tracked low-pass states.
const coefficient = (hz,rate) => 1-Math.exp(-TAU*Math.min(hz,rate*.45)/rate);
function makeVoice(rate,random) {
  const hz=[28,60,115,180,350,600,950,1500,2600,4300];
  const a=hz.map(f=>coefficient(f,rate)), state=new Float64Array(hz.length);
  let white=0;
  return {
    update() { white=2*random()-1;for(let j=0;j<a.length;j++)state[j]+=a[j]*(white-state[j]); },
    low: k=>state[k],
    band: (lo,hi)=>state[hi]-state[lo],
    high: k=>white-state[k],
    random
  };
}
const chirp = (t,from,to,span) => {
  // Integrated linear instantaneous frequency, avoiding discontinuity at the sweep end.
  const u=Math.min(t,span), phase=from*u+(to-from)*u*u/(2*span)+to*Math.max(0,t-span);
  return Math.sin(TAU*phase);
};
// Precomputed sparse grains. Different mechanisms are used for crackles, drops,
// arcs and debris; each carries an independently seeded pitch/strength.
function grains({rate,random,duration,count,minLength,maxLength,minHz,maxHz,fall=0,attack=.004,grainNoise=.6}) {
  const out=new Float32Array(Math.ceil(duration*rate));
  for(let j=0;j<count;j++){
    const at=Math.floor(random()*(out.length-1)), len=minLength+random()*(maxLength-minLength);
    const frequency=Math.min(rate*.4,minHz+random()*(maxHz-minHz)), end=Math.min(rate*.4,frequency*(1-fall));
    const gain=.15+random()*.85, total=Math.min(out.length-at,Math.ceil(len*rate));let low=0;
    for(let i=0;i<total;i++){
      const t=i/rate, noise=random()*2-1;
      low+=(noise-low)*coefficient(frequency*.7,rate);
      const env=smooth(t/attack)*decay(t,len*.22)*smooth((len-t)/Math.min(len*.2,.018));
      out[at+i]+=gain*env*(grainNoise*(noise-low)+(1-grainNoise)*chirp(t,frequency,end,len));
    }
  }
  return out;
}
const swells = (t,d)=>smooth(t/(d*.22))*smooth((d-t)/(d*.22));
const lowPulse=(t,d)=>chirp(t,90,32,Math.min(d,.56))*decay(t,.24);
const oscillation=(t,f,p=0)=>Math.sin(TAU*f*t+p);

// Each recipe combines physically suggestive bands, resonances, sparse grains,
// transient envelopes and evolving pitches instead of sharing a renamed beep.
const RECIPES = {
 flame: {d:2.8, g:{count:34,minLength:.018,maxLength:.085,minHz:700,maxHz:2800}, voice:(v,t,d)=>swells(t,d)*(.55*v.low(4)+.20*v.band(3,7))*(.85+.15*oscillation(t,4.1))},
 crackle: {d:1.65,g:{count:48,minLength:.009,maxLength:.065,minHz:850,maxHz:3900,grainNoise:.86},voice:(v,t)=>.10*v.band(2,7)*decay(t,1.1)},
 wind: {d:3.4,voice:(v,t,d,p)=>swells(t,d)*(.75*v.band(1,6)+.27*v.low(3))*(.64+.27*oscillation(t,.8,p)+.09*oscillation(t,2.6))},
 arc: {d:1.2,g:{count:24,minLength:.01,maxLength:.075,minHz:1200,maxHz:3900,grainNoise:.75},voice:(v,t,d)=>swells(t,d)*(.24*chirp(t,88,170,d)+.07*oscillation(t,340)+.45*v.high(5))*(.5+.5*Math.abs(oscillation(t,51)))},
 sparks: {d:1.1,g:{count:16,minLength:.01,maxLength:.07,minHz:1700,maxHz:4700,fall:.42,grainNoise:.45},voice:(v,t)=>.25*v.high(7)*decay(t,.055)},
 rain: {d:3.6,g:{count:105,minLength:.012,maxLength:.06,minHz:1100,maxHz:3000,fall:.6,grainNoise:.42},voice:(v,t,d)=>swells(t,d)*(.42*v.band(4,8)+.14*v.high(7))},
 snow: {d:2.8,g:{count:10,minLength:.05,maxLength:.16,minHz:400,maxHz:1100,grainNoise:.92},voice:(v,t,d,p)=>swells(t,d)*(.70*v.low(3)+.19*v.band(2,5))*(.8+.2*oscillation(t,1.2,p))},
 impact: {d:.95,g:{count:5,minLength:.025,maxLength:.16,minHz:250,maxHz:1200,grainNoise:.7},voice:(v,t)=>.72*lowPulse(t,.6)+.8*v.band(1,8)*decay(t,.065)},
 explosion: {d:3.3,g:{count:21,minLength:.03,maxLength:.14,minHz:60,maxHz:1000,grainNoise:.94},voice:(v,t)=>.76*chirp(t,76,25,1.4)*decay(t,.75)+1.2*v.low(4)*decay(t,.67)+.82*v.high(4)*decay(t,.065)+.45*v.low(1)*decay(t,1.5)},
 fireball: {d:2.3,g:{count:26,minLength:.022,maxLength:.09,minHz:450,maxHz:2000,grainNoise:.8},voice:(v,t,d)=>.8*v.band(1,7)*swells(t,d)*(.5+.4*oscillation(t,1.1))+.65*chirp(t,142,39,.7)*decay(t,.48)},
 cloud: {d:3.8,voice:(v,t,d,p)=>swells(t,d)*(.64*v.low(2)+.31*v.band(1,4))*(.7+.2*oscillation(t,.52,p)+.1*oscillation(t,1.6))},
 magic: {d:2.5,g:{count:10,minLength:.07,maxLength:.24,minHz:540,maxHz:1400,fall:.16,grainNoise:.12},voice:(v,t,d,p)=>swells(t,d)*(.17*chirp(t,180,520,d)+.13*chirp(t,270,780,d)+.08*chirp(t,540,1040,d)+.06*v.band(4,8))*(.85+.15*oscillation(t,4,p))},
 whoosh: {d:1.3,voice:(v,t,d,p)=>{const u=t/d, rise=Math.sin(Math.PI*u)**1.8;return rise*(.6*v.band(1,6)+.5*u*v.high(4)+.07*chirp(t,100,320,d))*(.9+.1*oscillation(t,8,p));}},
 splash: {d:1.5,g:{count:31,minLength:.018,maxLength:.09,minHz:350,maxHz:2300,fall:.76,grainNoise:.45},voice:(v,t)=>.9*v.band(2,8)*decay(t,.15)+.38*v.low(3)*decay(t,.42)+.27*chirp(t,160,48,.4)*decay(t,.21)},
 ice: {d:1.6,g:{count:13,minLength:.022,maxLength:.15,minHz:1250,maxHz:3800,fall:.18,grainNoise:.2},voice:(v,t,d,p)=>.7*v.high(5)*decay(t,.025)+(.20*oscillation(t,610,p)+.12*oscillation(t,1001)+.10*oscillation(t,1576))*decay(t,.5)},
 dissolve: {d:2.9,g:{count:32,minLength:.035,maxLength:.16,minHz:800,maxHz:3100,fall:.3,grainNoise:.8},voice:(v,t,d)=>swells(t,d)*(.63*v.high(4)+.17*v.band(2,5))*(1-.65*t/d)},
 shock: {d:.85,voice:(v,t)=>.8*v.high(3)*decay(t,.034)+.8*chirp(t,112,29,.26)*decay(t,.19)+.18*oscillation(t,49)*decay(t,.3)},
 smoke: {d:3.2,voice:(v,t,d,p)=>swells(t,d)*(.65*v.band(2,6)+.22*v.low(3))*(.74+.18*oscillation(t,1.35,p)+.08*oscillation(t,6.4))},
 rumble: {d:3.6,voice:(v,t,d,p)=>swells(t,d)*(.66*v.low(2)+.42*v.low(0)+.15*oscillation(t,37,p)+.10*oscillation(t,55.8))*(.72+.28*oscillation(t,1.1,p))},
 metal: {d:1.9,g:{count:4,minLength:.015,maxLength:.055,minHz:1700,maxHz:3200,grainNoise:.82},voice:(v,t,d,p)=>.72*v.high(5)*decay(t,.017)+(.34*oscillation(t,390,p)+.23*oscillation(t,671)+.15*oscillation(t,1057)+.10*oscillation(t,1830))*decay(t,.47)}
};
export const SOUND_IDS=Object.freeze(Object.keys(RECIPES));

export function synthesizeSound(id,{sampleRate=22050,seed=1}={}) {
  sampleRateCheck(sampleRate);
  if(!Object.hasOwn(RECIPES,id))throw new RangeError('Unknown procedural sound.');
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('Seed must be an unsigned 32-bit integer.');
  const recipe=RECIPES[id],random=rng(seed^hash(id)), voice=makeVoice(sampleRate,random), duration=recipe.d;
  const data=new Float32Array(Math.ceil(duration*sampleRate)), phase=random()*TAU;
  const grain=recipe.g?grains({rate:sampleRate,random,duration,...recipe.g}):null;
  let peak=0,dc=0;
  const dcRate=coefficient(12,sampleRate);
  for(let i=0;i<data.length;i++){
    const t=i/sampleRate;voice.update();
    let value=recipe.voice(voice,t,duration,phase)+(grain?grain[i]*.35:0);
    dc+=(value-dc)*dcRate; value-=dc;
    // A mild soft saturation prevents clicks from grain overlap. Smooth endpoints
    // are short enough to retain transient character, but stop at exactly zero.
    const fade=Math.min(smooth(i/Math.max(1,sampleRate*.006)),smooth((data.length-1-i)/Math.max(1,sampleRate*.045)));
    data[i]=Math.tanh(value)*fade;
    peak=Math.max(peak,Math.abs(data[i]));
  }
  const gain=peak>0?.77/peak:0;
  for(let i=0;i<data.length;i++)data[i]*=gain;
  return data;
}

export function encodeWav(samples,sampleRate=22050) {
  sampleRateCheck(sampleRate);
  if (!(samples instanceof Float32Array) || samples.length>sampleRate*4 || !samples.every(Number.isFinite)) throw new TypeError('Expected finite mono Float32 PCM of at most four seconds.');
  const bytes=new Uint8Array(44+2*samples.length),v=new DataView(bytes.buffer);
  const text=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);};
  text(0,'RIFF');v.setUint32(4,bytes.length-8,true);text(8,'WAVE');text(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  text(36,'data');v.setUint32(40,samples.length*2,true);
  for(let i=0;i<samples.length;i++)v.setInt16(44+i*2,Math.round(clamp(samples[i],-1,1)*32768)>32767?32767:Math.round(clamp(samples[i],-1,1)*32768),true);
  return bytes;
}
