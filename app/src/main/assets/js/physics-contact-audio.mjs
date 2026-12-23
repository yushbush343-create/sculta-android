// Offline sound for observed Jolt contact additions; this does not pretend a
// measured normal approach speed is a solver impulse or live VFX contact.
import {relative,attenuation} from './audio-core.mjs';
import {soundForSurface} from './vfx-audio-events.mjs';
import {synthesizeSound} from './vfx-sfx-synth.mjs';
import {SFX_IDS} from './vfx-sfx.mjs';
export function mixContactSounds({left,right,rate},contacts,recipe,listener){
 if((recipe.contactSound==='off'||!recipe.contactSound)&&!recipe.contactFrictionGain&&!recipe.contactRollingGain)return 0;
 if(!Array.isArray(contacts)||contacts.length>4096||!(left instanceof Float32Array)||!(right instanceof Float32Array)||left.length!==right.length)throw Error('Invalid film contact audio.');
 const threshold=recipe.contactMinSpeed??1,cooldown=recipe.contactCooldown??.15,gain=recipe.contactGain??.5;
 if(![threshold,cooldown,gain].every(Number.isFinite)||threshold<0||cooldown<0||gain<0||gain>1)throw Error('Invalid contact audio controls.');
 const cache=new Map();let previous=-Infinity,voices=0;
 if(recipe.contactSound&&recipe.contactSound!=='off')for(const c of [...contacts].sort((a,b)=>a.time-b.time)){
  if(c.type!=='contact'||!Number.isFinite(c.speed)||c.speed<threshold||c.speed<=.01||!Number.isFinite(c.time)||c.time<0||c.time-previous<cooldown||!Array.isArray(c.position)||c.position.length!==3||!c.position.every(Number.isFinite))continue;
  const first=Math.round(c.time*rate);if(first>=left.length)break;
  const sound=recipe.contactSound==='surface'?soundForSurface(c.surface):recipe.contactSound;
  if(!SFX_IDS.includes(sound))throw Error('Invalid contact sound.');
  let samples=cache.get(sound);if(!samples){samples=synthesizeSound(sound,{sampleRate:rate});cache.set(sound,samples);}
  const rel=relative(listener,c.position),angle=(rel.pan+1)*Math.PI/4;
  const strength=Math.min(1,c.speed/5),g=gain*strength*attenuation('inverse',rel.distance,{ref:2,max:100,rolloff:1});
  const l=g*Math.cos(angle),r=g*Math.sin(angle);
  for(let i=0;i<samples.length&&first+i<left.length;i++){left[first+i]+=samples[i]*l;right[first+i]+=samples[i]*r;}
  previous=c.time;if(++voices>=64)break;
 }
 mixContactMotion({left,right,rate},contacts,recipe,listener);
 return voices;
}

// Continuous procedural contact bed. Each sampled contact supplies measured
// velocities for a short bounded simulation interval. Missing contacts break the
// envelope; no repeated impact samples, no extrapolation through air. This is
// a sonification of motion + combined friction, not measured acoustic energy.
export function mixContactMotion({left,right,rate},contacts,recipe,listener){
 const frictionGain=recipe.contactFrictionGain??0,rollingGain=recipe.contactRollingGain??0;
 if(![frictionGain,rollingGain].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error('Invalid contact motion gains.');
 if(!frictionGain&&!rollingGain)return 0;
 if(!Array.isArray(contacts)||contacts.length>4096||!(left instanceof Float32Array)||!(right instanceof Float32Array)||left.length!==right.length||!Number.isInteger(rate)||rate<8000||rate>48000)throw Error('Invalid contact motion mix.');
 const groups=new Map();
 for(const e of contacts){
  if(e.type!=='contact-motion'||![e.time,e.dt,e.tangentSpeed,e.rollingSpeed,e.friction].every(Number.isFinite)||e.time<0||e.dt<=0||e.dt>.1||e.tangentSpeed<0||e.rollingSpeed<0||!Array.isArray(e.bodies)||e.bodies.length!==2||!Array.isArray(e.position)||e.position.length!==3||!e.position.every(Number.isFinite))continue;
  const key=JSON.stringify([...e.bodies].sort());if(!groups.has(key)&&groups.size>=64)continue;
  if(!groups.has(key))groups.set(key,[]);groups.get(key).push(e);
 }
 let sounding=0;
 for(const [key,events] of groups){
  events.sort((a,b)=>a.time-b.time);
  let seed=2166136261;for(const c of key)seed=Math.imul(seed^c.charCodeAt(0),16777619);
  let low=0,mid=0,phase=0,last=-1,gF=0,gR=0;
  const noise=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/2147483648-1;};
  for(let j=0;j<events.length;j++){
   const e=events[j],start=Math.round(e.time*rate),end=Math.min(left.length,start+Math.round(e.dt*rate));
   if(end<=start||start>=left.length)continue;
   if(start-last>Math.round(rate*.002)){gF=gR=0;}
   const rel=relative(listener,e.position),angle=(rel.pan+1)*Math.PI/4,dist=attenuation('inverse',rel.distance,{ref:2,max:100,rolloff:1});
   const f=frictionGain*Math.min(1,Math.max(0,e.tangentSpeed-.03)/2)*Math.sqrt(Math.min(1,Math.max(0,e.friction)))*.24;
   const r=rollingGain*Math.min(1,Math.max(0,e.rollingSpeed-.1)/7)*.24;
   if(f>0||r>0)sounding++;
   const material=String(e.surface??'').toLowerCase(),bright=['metal','ice','glass'].includes(material),cut=bright?1800:550;
   const k1=1-Math.exp(-2*Math.PI*cut/rate),k2=1-Math.exp(-2*Math.PI*110/rate);
   const next=events[j+1],continuous=next&&Math.abs(next.time-e.time-e.dt)<.002;
   for(let i=Math.max(start,last);i<end;i++){
    const x=noise();low+=(x-low)*k2;mid+=(x-mid)*k1;phase+=(12+Math.min(32,e.rollingSpeed*1.4))/rate;
    gF+=(f-gF)*.025;gR+=(r-gR)*.025;
    const fade=continuous?1:Math.min(1,(end-i)/Math.max(1,rate*.005));
    const sample=(gF*(bright?(x-mid)*.8:(mid-low)) + gR*(low*.7+Math.sin(phase*2*Math.PI)*.3))*dist*fade;
    left[i]+=sample*Math.cos(angle);right[i]+=sample*Math.sin(angle);
   }
   last=end;
  }
 }
 return sounding;
}
