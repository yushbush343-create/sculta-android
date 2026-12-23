// Offline sound for observed Jolt contact additions; this does not pretend a
// measured normal approach speed is a solver impulse or live VFX contact.
import {relative,attenuation} from './audio-core.mjs';
import {soundForSurface} from './vfx-audio-events.mjs';
import {synthesizeSound} from './vfx-sfx-synth.mjs';
import {SFX_IDS} from './vfx-sfx.mjs';
export function mixContactSounds({left,right,rate},contacts,recipe,listener){
 if(recipe.contactSound==='off'||!recipe.contactSound)return 0;
 if(!Array.isArray(contacts)||contacts.length>4096||!(left instanceof Float32Array)||!(right instanceof Float32Array)||left.length!==right.length)throw Error('Invalid film contact audio.');
 const threshold=recipe.contactMinSpeed,cooldown=recipe.contactCooldown,gain=recipe.contactGain;
 if(![threshold,cooldown,gain].every(Number.isFinite)||threshold<0||cooldown<0||gain<0||gain>1)throw Error('Invalid contact audio controls.');
 const cache=new Map();let previous=-Infinity,voices=0;
 for(const c of [...contacts].sort((a,b)=>a.time-b.time)){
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
 return voices;
}
