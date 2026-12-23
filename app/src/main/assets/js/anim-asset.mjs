// Portable, versioned animation assets. Targets are scene labels, not node ids, so they survive reload.
import {validateNla} from './nla-core.mjs';

const FORMAT='sculta-animation-assets',MAX_ASSETS=200,MAX_VALUES=300_000,MAX_JSON=12*1024*1024;
const SIZES={position:3,quaternion:4,scale:3};
const bad=message=>{throw Error(message);};
const text=(v,max,what,required=false)=>typeof v==='string'&&v.length<=max&&(!required||v.trim())?v.trim():bad('Invalid asset '+what+'.');

export function validateAsset(a){
  const out={name:text(a?.name,64,'name',true),kind:['pose','clip','action'].includes(a?.kind)?a.kind:bad('Unknown asset kind.'),
    tags:text(a.tags??'',200,'tags'),category:text(a.category??'',64,'category'),credit:text(a.credit??'',200,'credit'),
    created:Number.isFinite(a.created)&&a.created>=0?a.created:bad('Invalid asset date.'),image:a.image??''};
  if(typeof out.image!=='string'||out.image.length>200_000||out.image&&!/^data:image\/(png|jpeg);base64,[\w+/=]*$/.test(out.image))
    bad('Invalid asset thumbnail.');
  if(out.kind==='action') return {...out,nla:validateNla(a.nla)??bad('Missing arrangement.')};
  if(!Array.isArray(a.tracks)||!a.tracks.length||a.tracks.length>500) bad('Invalid asset tracks.');
  let total=0;
  out.duration=Number.isFinite(a.duration)&&a.duration>0&&a.duration<=3600?a.duration:bad('Invalid asset duration.');
  out.tracks=a.tracks.map(t=>{
    const {times,values,property}=t??{};
    if(!Array.isArray(times)||!Array.isArray(values)||!times.length||(total+=values.length)>MAX_VALUES) bad('Invalid or excessive asset keys.');
    const size=values.length/times.length;
    if(property==='morphTargetInfluences'?!Number.isInteger(size)||size<1:size!==SIZES[property]) bad('Invalid asset channel.');
    if(!values.every(Number.isFinite)||!times.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=out.duration+1e-4&&(!i||v>times[i-1])))
      bad('Invalid asset key data.');
    return {target:text(t.target,256,'target',true),property,times:[...times],values:[...values],step:t.step===true};
  });
  return out;
}

const header=(meta,kind)=>({tags:'',category:'',credit:'',image:'',created:0,...meta,kind});

export function assetFromClip(clip,label,meta){
  const kind=meta.kind??'clip',{time,...rest}=meta;
  const tracks=clip.tracks.map(t=>{
    const dot=t.name.lastIndexOf('.'),target=label(t.name.slice(0,dot)),property=t.name.slice(dot+1);
    if(t.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline) bad('Bake cubic spline clips before saving them.');
    if(kind!=='pose') return {target,property,times:Array.from(t.times),values:Array.from(t.values),step:t.getInterpolation()===2300};
    const value=Array.from(t.createInterpolant().evaluate(time??0));
    return {target,property,times:[0,1],values:[...value,...value],step:false};
  });
  const seen=new Set();
  for(const t of tracks) if(seen.has(t.target+'.'+t.property)) bad('Two targets are both named "'+t.target+'". Rename one first.');
    else seen.add(t.target+'.'+t.property);
  return validateAsset({...header(rest,kind),duration:kind==='pose'?1:clip.duration,tracks});
}

export const actionAsset=(doc,meta)=>validateAsset({...header(meta,'action'),nla:doc});

export function clipFromAsset(THREE,asset,nodes,name){
  const tracks=[],missing=new Set();
  for(const t of validateAsset(asset).tracks){
    const node=nodes.get(t.target);
    if(!node){missing.add(t.target);continue;}
    const Type=t.property==='quaternion'?THREE.QuaternionKeyframeTrack:
      t.property==='morphTargetInfluences'?THREE.NumberKeyframeTrack:THREE.VectorKeyframeTrack;
    tracks.push(new Type(node+'.'+t.property,t.times,t.values,t.step?THREE.InterpolateDiscrete:THREE.InterpolateLinear));
  }
  if(!tracks.length) bad('No matching targets in this scene for '+asset.name+'.');
  return {clip:new THREE.AnimationClip(name,asset.duration,tracks),missing:[...missing]};
}

export const serializeAssets=assets=>JSON.stringify({format:FORMAT,version:1,assets:assets.map(validateAsset)});
export function parseAssets(json){
  if(typeof json!=='string'||json.length>MAX_JSON) bad('Animation library file is too large.');
  const data=JSON.parse(json);
  if(data?.format!==FORMAT||data.version!==1||!Array.isArray(data.assets)||data.assets.length>MAX_ASSETS)
    bad('Unsupported animation library file.');
  return data.assets.map(validateAsset);
}

export function search(assets,term){
  const words=term.toLowerCase().split(/\s+/).filter(Boolean);
  return assets.filter(a=>{
    const hay=[a.name,a.tags,a.category,a.kind,a.credit].join(' ').toLowerCase();
    return words.every(w=>hay.includes(w));
  });
}

export const PRESETS=Object.freeze({
  'Once':{repeat:1,loop:'repeat',reverse:false,curve:null,holdStart:0,holdEnd:0,speed:1},
  'Loop ×4':{repeat:4,loop:'repeat'},
  'Ping-pong ×4':{repeat:4,loop:'pingpong'},
  'Slow motion':{speed:.5},
  'Reverse':{reverse:true},
  'Ease in and out':{curve:[{u:0,v:0,ease:[.42,0,.58,1]},{u:1,v:1}]},
  'Freeze at end':{holdEnd:1}
});
