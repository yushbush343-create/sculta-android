import {parseWav} from './audio-core.mjs';
import {PRESETS,SHAPES} from './particles-core.mjs';
import {JOINTS,SHAPES as colliders} from './physics-core.mjs';
import {TIERS} from './fluid-core.mjs';
import {SFX_IDS} from './vfx-sfx.mjs';

// Numeric fields use [default, minimum, maximum, step]. Choices use their first item as default.
export const groups={
  'Film · inclusive frame range':{first:[0,0,359,1],last:[11,0,359,1]},
  'Motion · lift in mesh radii':{collider:['off',...colliders],mass:[1,.001,10000,.001],lift:[.35,0,100,.01],bounce:[.4,0,1,.01],joint:['none',...JOINTS]},
  'Contact sound · measured approach speed':{contactSound:['off','surface',...SFX_IDS],contactSurface:['metal','stone','wood','ice','water','rubber'],contactMinSpeed:[1,0,100,.1],contactGain:[.5,0,1,.01],contactCooldown:[.15,0,10,.01],contactFrictionGain:[0,0,1,.01],contactRollingGain:[0,0,1,.01],contactSlideSpeed:[0,0,100,.1],contactSpinSpeed:[0,0,100,.1]},
  'Particles · seconds':{particleBackend:['cpu','gpu'],preset:['off',...Object.keys(PRESETS)],shape:['preset',...SHAPES],spreadScale:[.35,.01,10,.01],life:[1,.05,30,.01],endSize:[0,0,2,.01],burstAt:[0,0,60,.01],count:[0,0,500,1],trail:[4,0,16,1],limit:[300,1,1000,1],smoke:['off',...TIERS.map(t=>t.name)]},
  'Light · enable shadows in Studio':{quality:['low','auto','medium','high','off'],indirect:[1,0,2,.01],groundBounce:[0,0,1,.01]},
  'Grade · focus and blur in Studio':{bloom:[0,0,2,.01],contrast:[1,.5,2,.01],saturation:[1,0,2,.01],temperature:[0,-1,1,.01],vignette:[0,0,1,.01]}
};
export const trackFields={start:[0,0,60,.01],gain:[1,0,4,.01],pan:[0,-1,1,.01],source:['stereo','inverse','linear','exponential'],ref:[1,.01,49,.01]};
function fields(spec,input){
  const o={};
  for(const [key,values] of Object.entries(spec)){
    const [def,min,max,step]=values,v=input[key]??def;
    if(typeof def==='string'?!values.includes(v):!Number.isFinite(v)||v<min||v>max||(step===1&&!Number.isInteger(v)))
      throw Error('Invalid effect setting '+key);
    o[key]=v;
  }
  return o;
}
export function decode(data){
  return parseWav(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));
}
export function recipe(input={}){
  const o=fields(Object.assign({},...Object.values(groups)),input);
  o.target=input.target??'';
  if(typeof o.target!=='string'||o.target.length>256) throw Error('Invalid effect target.');
  const tracks=input.tracks??[];
  if(!Array.isArray(tracks)||tracks.length>8) throw Error('Use up to eight WAV tracks.');
  let total=0;
  o.tracks=tracks.map(t=>{
    if(typeof t.data!=='string'||(total+=t.data.length)>4194304) throw Error('Use up to 3 MiB of WAV files.');
    return {...fields(trackFields,t),data:t.data};
  });
  return o;
}
