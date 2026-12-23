import {sample} from './morph.mjs';
import {correct} from './performance-face.mjs';

export const MAX_CUE_BYTES=256*1024;
// Rhubarb A–H and X approximated with fitted AA, EE, OH and MBP channels.
// G and H have no dedicated teeth/lip or tongue control in this rig.
const shapes={
  A:[0,0,0,1], B:[0,.55,0,0], C:[.35,.6,0,0], D:[1,0,0,0],
  E:[.35,0,.6,0], F:[0,0,1,0], G:[0,.25,0,.45], H:[.45,.3,0,0], X:[0,0,0,0]
};

export function bakeMouthCues(text,base,start,weights){
  if(typeof text!=='string'||text.length>MAX_CUE_BYTES||new TextEncoder().encode(text).length>MAX_CUE_BYTES)
    throw Error('Choose cue JSON up to 256 KiB.');
  let cues;
  try { cues=JSON.parse(text)?.mouthCues; }
  catch { throw Error('Invalid Rhubarb JSON.'); }
  if(!Array.isArray(cues)||!cues.length||cues.length>1000) throw Error('Expected 1–1000 mouth cues.');
  if(base?.step) throw Error('Use a linear clip to preserve stepped keys separately.');
  if(!Array.isArray(base?.keyframes)||!Number.isInteger(start)||start<0||!Array.isArray(weights)||start+10>weights.length)
    throw Error('Select a fitted face with an active clip.');

  // Hold the middle of each sound. Blend across adjacent edges for up to
  // 40 ms on each side. Short sounds retain a plateau at full weight.
  const keys=[];
  function add(time,values){
    time=Math.fround(time);
    if(keys.length&&time<=keys.at(-1).time) throw Error('Cue times are too close together.');
    keys.push({time,values});
  }
  function segment(a,b,value){
    const fade=Math.min(.04,(b-a)/3);
    add(a+fade,shapes[value]);
    add(b-fade,shapes[value]);
  }
  let end=0;
  for(const cue of cues){
    const {start:a,end:b,value}=cue??{};
    if(!Number.isFinite(a)||!Number.isFinite(b)||a<end||b<=a||b>30||
       typeof value!=='string'||!Object.hasOwn(shapes,value))
      throw Error('Use ordered, non-overlapping A–H or X cues within 30 seconds.');
    if(a>end) segment(end,a,'X');
    segment(a,b,value);
    end=b;
  }
  add(end,shapes.X);
  const mouth={keyframes:keys};
  const times=new Set([0,...keys.map(k=>k.time),...base.keyframes.map(k=>Math.fround(k.time))]);
  if(times.size>1000) throw Error('Combined clip exceeds 1,000 keys. Shorten the cue sequence.');
  const keyframes=[...times].sort((a,b)=>a-b).map(time=>{
    const values=sample(base,time)??weights.slice();
    if(values.length!==weights.length) throw Error('Facial clip target count changed.');
    values.splice(start+5,4,...sample(mouth,time));
    correct(values,start);
    return {time,values};
  });
  return {step:false,keyframes};
}
