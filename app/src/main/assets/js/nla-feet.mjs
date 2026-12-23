// Finds when the left and right feet land in a clip, so that synced locomotion strips can line them up.

const SAMPLES=200,CONTACT=.1;

function footOf(root,side){
  const found=[];
  root.traverse(o=>{
    const name=o.userData.scultaBoneId||o.name;
    if(/foot|ankle/i.test(name)&&new RegExp(side==='L'?'left|[._]l$':'right|[._]r$','i').test(name)) found.push({object:o,name});
  });
  // LeftFoot before LeftMidFoot and the like.
  return found.sort((a,b)=>a.name.length-b.name.length)[0];
}

// Returns {times:[left,right],feet:[names]} in clip seconds. The scene is put back as it was.
export function detectPlants(THREE,root,clip,{from=0,to=clip.duration}={}){
  const feet=[footOf(root,'L'),footOf(root,'R')];
  if(!feet[0]||!feet[1]) throw Error('This scene has no left and right foot bones.');
  const moved=clip.tracks.flatMap(track=>{
    const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
    const value=THREE.PropertyBinding.findNode(root,nodeName)?.[propertyName];
    return value?.fromArray?[{value,was:value.toArray(),at:track.createInterpolant()}]:[];
  });
  const heights=feet.map(()=>[]),spot=new THREE.Vector3();
  try{
    for(let k=0;k<SAMPLES;k++){
      for(const {value,at} of moved) value.fromArray(at.evaluate(from+(to-from)*k/SAMPLES));
      root.updateMatrixWorld(true);
      feet.forEach((foot,i)=>heights[i].push(foot.object.getWorldPosition(spot).y));
    }
  }finally{
    for(const {value,was} of moved) value.fromArray(was);
    root.updateMatrixWorld(true);
  }
  const times=heights.map((y,i)=>{
    const low=Math.min(...y),lift=Math.max(...y)-low;
    if(!(lift>1e-4)) throw Error(feet[i].name+' never lifts in this clip.');
    const down=y.map(v=>v<low+CONTACT*lift);
    // The landing that starts the longest stance, so a small bounce is not mistaken for a step.
    let best=0,at=0;
    down.forEach((d,k)=>{
      if(!d||down.at(k-1)) return;
      let n=1;
      while(n<SAMPLES&&down[(k+n)%SAMPLES]) n++;
      if(n>best){best=n;at=k;}
    });
    return from+(to-from)*at/SAMPLES;
  });
  return {times,feet:feet.map(f=>f.name)};
}
