// Finds when the feet land and lift in a clip, so that synced locomotion strips can line their stances up.

const SAMPLES=200,CONTACT=.1;
const nameOf=o=>o.userData.scultaBoneId||o.name;
const LEFT=/left|[._]l$/i,RIGHT=/right|[._]r$/i;

// Every bone that could stand on the ground, one per leg, shortest names first (LeftFoot before LeftMidFoot).
function ends(root){
  const found=[];
  root.traverse(o=>{
    const name=nameOf(o);
    if(/foot|ankle|hand|paw/i.test(name)&&(LEFT.test(name)||RIGHT.test(name))&&o.parent?.parent) found.push({object:o,name});
  });
  return found.sort((a,b)=>a.name.length-b.name.length);
}
const under=(o,top)=>{for(;o;o=o.parent) if(o===top) return true;return false;};
// The leg's own bones: the foot first, then everything hanging from two joints above it (shin, thigh, toes, helpers).
// A shorter leg stops lower, so that it never claims another leg and the body with it.
function legBones(foot,all){
  const others=all.filter(e=>!under(e.object,foot)&&!under(foot,e.object)&&
    (e.object.parent!==foot.parent||LEFT.test(e.name)!==LEFT.test(nameOf(foot))));
  let top=foot.parent.parent;
  while(top!==foot&&others.some(e=>under(e.object,top))){
    let next=foot;
    while(next.parent!==top) next=next.parent;
    top=next;
  }
  const out=[foot];
  top.traverse(o=>{if(o!==foot&&(o.isBone||o===foot.parent||o===top)) out.push(o);});
  return out;
}

// Returns {times:[left,right],feet:[names],limbs:[{nodes,land,lift}]} in clip seconds. The scene is put back as it was.
export function detectPlants(THREE,root,clip,{from=0,to=clip.duration}={}){
  const all=ends(root),feet=[LEFT,RIGHT].map(side=>all.find(f=>/foot|ankle/i.test(f.name)&&side.test(f.name)));
  if(!feet[0]||!feet[1]) throw Error('This scene has no left and right foot bones.');
  const moved=clip.tracks.flatMap(track=>{
    const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
    const value=THREE.PropertyBinding.findNode(root,nodeName)?.[propertyName];
    return value?.fromArray?[{value,was:value.toArray(),at:track.createInterpolant()}]:[];
  });
  const toes=all.map(f=>{
    const out=[f.object];
    f.object.traverse(o=>{if(o!==f.object&&/toe/i.test(nameOf(o))) out.push(o);});
    return out;
  });
  const heights=toes.map(list=>list.map(()=>[])),spot=new THREE.Vector3();
  root.updateMatrixWorld(true);
  // How long each leg is, to tell a hand that walks from a hand that swings.
  const reach=all.map(f=>{const [a,b,c]=[f.object,f.object.parent,f.object.parent.parent].map(o=>o.getWorldPosition(new THREE.Vector3()));return a.distanceTo(b)+b.distanceTo(c);});
  try{
    for(let k=0;k<SAMPLES;k++){
      for(const {value,at} of moved) value.fromArray(at.evaluate(from+(to-from)*k/SAMPLES));
      root.updateMatrixWorld(true);
      toes.forEach((list,i)=>list.forEach((bone,j)=>heights[i][j].push(bone.getWorldPosition(spot).y)));
    }
  }finally{
    for(const {value,was} of moved) value.fromArray(was);
    root.updateMatrixWorld(true);
  }
  const lows=heights.map(h=>Math.min(...h[0]));
  // Feet always stand. A hand stands only if it comes about as low as they do (a hock can sit well above a wrist).
  const floor=Math.max(...feet.map(f=>lows[all.indexOf(f)]));
  // The longest stretch with the foot or its toes down, so a small bounce is not mistaken for a step.
  const stance=i=>{
    const [ankle]=heights[i],lift=Math.max(...ankle)-lows[i];
    if(!(lift>1e-4)) return null;
    const floors=heights[i].map(y=>Math.min(...y));
    const down=ankle.map((_,k)=>heights[i].some((y,j)=>y[k]<floors[j]+CONTACT*lift));
    let best=0,at=0;
    down.forEach((d,k)=>{
      if(!d||down.at(k-1)) return;
      let n=1;
      while(n<SAMPLES&&down[(k+n)%SAMPLES]) n++;
      if(n>best){best=n;at=k;}
    });
    return best?{land:from+(to-from)*at/SAMPLES,lift:from+(to-from)*((at+best)%SAMPLES)/SAMPLES}:null;
  };
  const times=feet.map(f=>{
    const found=stance(all.indexOf(f));
    if(!found) throw Error(f.name+' never lifts in this clip.');
    return found.land;
  });
  const taken=new Set(),limbs=all.flatMap((f,i)=>{
    const stands=/foot|ankle/i.test(f.name)||lows[i]<floor+.2*reach[i];
    const found=!taken.has(f.object)&&stands&&stance(i);
    if(!found) return [];
    const bones=legBones(f.object,all);
    bones.forEach(o=>taken.add(o));
    return [{nodes:bones.map(nameOf),...found}];
  });
  return {times,feet:feet.map(f=>f.name),limbs};
}
