// Project-only sequence sources travel inside the GLB so the loader can remap scene targets.
export const stripFields=[
  ['start','Start (s)',0,0,60],['speed','Speed',1,.01,32],['repeat','Repeat',1,1,120],
  ['blendIn','Fade in (s)',0,0,60],['blendOut','Fade out (s)',0,0,60],['weight','Weight',1,0,1]
];
export const maxStrips=16;
export const draftClipName=index=>'Sculta draft source '+(index+1);
const nodeId=(THREE,track)=>THREE.PropertyBinding.parseTrackName(track.name).nodeName;

export function validateStripDraft(value) {
  if(value==null) return null;
  if(typeof value.name!=='string'||value.name.length>40||!Array.isArray(value.items)||
     value.items.length>maxStrips) throw Error('Invalid saved strip draft.');
  return {name:value.name,items:value.items.map(item=>{
    if(!item||!['native','imported'].includes(item.source)||typeof item.label!=='string'||
       item.label.length>512||!Number.isFinite(item.duration)||item.duration<=0||
       (item.maskTrack!==null&&(!Number.isInteger(item.maskTrack)||item.maskTrack<0)))
      throw Error('Invalid saved strip source.');
    const row={label:item.label,source:item.source,duration:item.duration,maskTrack:item.maskTrack};
    for(const [key,,,min,max] of stripFields){
      const n=item[key];
      if(n!==null&&(!Number.isFinite(n)||n<min||n>max)) throw Error('Invalid saved strip timing.');
      row[key]=n;
    }
    return row;
  })};
}

export function captureStripDraft(THREE,draft) {
  if(!draft) return {metadata:null,clips:[]};
  const clips=[];
  const items=draft.items.map((item,index)=>{
    const {clip,mask,source}=item;
    const maskTrack=mask?.length?clip.tracks.findIndex(track=>nodeId(THREE,track)===mask[0]):null;
    clips.push(new THREE.AnimationClip(draftClipName(index),clip.duration,clip.tracks.slice()));
    return {label:clip.name.slice(0,512),source,duration:clip.duration,maskTrack,
      ...Object.fromEntries(stripFields.map(([key])=>[key,Number.isFinite(item[key])?item[key]:null]))};
  });
  return {metadata:validateStripDraft({name:draft.name,items}),clips};
}

export function restoreStripDraft(THREE,metadata,clips) {
  if(!metadata) return null;
  if(clips.length!==metadata.items.length) throw Error('A project strip source is missing.');
  return {name:metadata.name,items:metadata.items.map((item,index)=>{
    const source=clips[index];
    const maskTrack=item.maskTrack===null?null:source.tracks[item.maskTrack];
    if(source.name!==draftClipName(index)||!source.tracks.length||(item.maskTrack!==null&&!maskTrack))
      throw Error('A project strip source is damaged.');
    return {source:item.source,clip:new THREE.AnimationClip(item.label,item.duration,source.tracks),
      mask:maskTrack?[nodeId(THREE,maskTrack)]:null,
      ...Object.fromEntries(stripFields.map(([key])=>[key,item[key]??NaN]))};
  })};
}
