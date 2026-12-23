// Channel keys are "uuid.property" at runtime and "NodeName.property" when saved,
// because node UUIDs change every time a project is opened.
// shortcut: duplicate names are numbered by traversal order; switch to authored IDs if nodes get reordered.
export function channelKeys(root,trackNames){
  const seen=new Map(),names=new Map();
  root.traverse(o=>{
    const base=o.name||'node',n=(seen.get(base)||0)+1;
    seen.set(base,n);
    names.set(o.uuid,n>1?base+'#'+n:base);
  });
  const keys=new Map();
  for(const track of trackNames){
    const dot=track.indexOf('.'),name=names.get(track.slice(0,dot));
    if(name)keys.set(name+track.slice(dot),track);
  }
  return keys;
}

// Playback order in viewport.applyAnimationPose: clip, facial keys, object keys, rig keys.
// The last writer owns a channel. A baked "Sequence:" clip returns before any keys run.
export function channelOwners({clip=[],sequence=false,facial=[],object=[],rig=[]}){
  const owners=new Map(clip.map(c=>[c,'clip'])),overridden=new Set(),suppressed=new Set();
  for(const [writer,channels] of Object.entries({facial,object,rig}))for(const c of channels){
    if(sequence)suppressed.add(c);
    else{
      if(owners.get(c)==='clip')overridden.add(c);
      owners.set(c,writer);
    }
  }
  return {owners,overridden:[...overridden],suppressed:[...suppressed]};
}

// Compares a rig's keys by value, so a panel's Undo can refuse once anything else has keyed the same bones.
export const keyStamp=tracks=>JSON.stringify([...tracks.values()].sort((a,b)=>a.objectId<b.objectId?-1:1));
export const STALE_UNDO='Keys changed since that bake, so undoing it would lose them.';
