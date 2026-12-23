// Original Sculta sound cue model; no external assets or runtime dependency.
export const SFX_IDS=Object.freeze(['flame','crackle','wind','arc','sparks','rain','snow','impact','explosion','fireball','cloud','magic','whoosh','splash','ice','dissolve','shock','smoke','rumble','metal']);
export const MAX_SFX_CUES=32, MAX_SFX_CROSSINGS=2048;
const RATE=60;
const durationFrames=d=>{if(!Number.isFinite(d)||d<.05||d>600)throw new RangeError('Invalid SFX duration.');return Math.max(1,Math.round(d*RATE));};
const num=(v,fallback,lo,hi,label)=>{const x=v??fallback;if(!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('Invalid SFX '+label+'.');return x;};
export function normalizeSfx(input,duration) {
  durationFrames(duration); const cues=input??[];
  if(!Array.isArray(cues)||cues.length>MAX_SFX_CUES)throw new RangeError('SFX takes up to 32 cues.');
  const used=new Set();
  return cues.map(c=>{
    if(!c||typeof c!=='object'||Array.isArray(c))throw new TypeError('Invalid SFX cue.');
    const {id,sound}=c;
    if(typeof id!=='string'||!/^[A-Za-z0-9_.-]{1,48}$/.test(id)||used.has(id))throw new RangeError('Invalid or duplicate SFX cue id.');
    used.add(id);
    if(!SFX_IDS.includes(sound))throw new RangeError('Unknown SFX sound.');
    const time=num(c.time,0,0,600,'time');
    if(time>=duration)throw new RangeError('SFX cue '+id+' must precede effect end; move or delete the cue before shortening.');
    if(c.enabled!=null&&typeof c.enabled!=='boolean')throw new TypeError('Invalid SFX enabled flag.');
    return {id,sound,time,gain:num(c.gain,1,0,1,'gain'),pitch:num(c.pitch,1,.5,2,'pitch'),enabled:c.enabled!==false};
  });
}
// [from,to) are absolute elapsed effect seconds at fixed-step boundaries.
// Authored times match the nearest-frame/clamp rule of timeline bursts.
export function cuesBetween(cues,from,to,duration,loop=false) {
  const length=durationFrames(duration);
  if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to<0)throw new RangeError('Invalid SFX interval.');
  const a=Math.round(from*RATE),b=Math.round(to*RATE);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))throw new RangeError('SFX interval exceeds safe clock.');
  if(b<=a)return [];
  const hits=[];
  for(const cue of normalizeSfx(cues,duration)){
    if(!cue.enabled)continue;
    const f=Math.min(length-1,Math.round(cue.time*RATE));
    if(!loop){if(f>=a&&f<b)hits.push({cue,time:f/RATE});continue;}
    const first=Math.max(0,Math.ceil((a-f)/length)),last=Math.floor((b-1-f)/length);
    if(last<first)continue;
    if(last-first+1+hits.length>MAX_SFX_CROSSINGS)throw new RangeError('Too many SFX crossings; split playback interval.');
    for(let pass=first;pass<=last;pass++)hits.push({cue,time:(pass*length+f)/RATE});
  }
  return hits.sort((x,y)=>x.time-y.time);
}
