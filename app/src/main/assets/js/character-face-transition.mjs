import {faceDepth} from './character-face-geometry.mjs';

// Restore two rows of the sampled cheek and brow between the original
// grid and movable rim. Keep the perimeter welded even at the nasal seam.
export function faceTransition(positions,indices,outer,inner,first){
  const added=[],faces=[],n=outer.length;
  let previous=outer;
  for(const t of [.65,.32,0]){
    const row=[];
    for(let k=0;k<n;k++){
      if(t===0){row.push(inner[k].id);continue;}
      const i=outer[k]*3;
      const [x,y,z]=inner[k].point.map((v,j)=>v+(positions[i+j]-v)*t);
      const surface=faceDepth(positions,indices,x,y);
      row.push(first+added.length/3);
      added.push(x,y,Number.isFinite(surface)?surface:z);
    }
    for(let k=0;k<n;k++){
      const j=(k+1)%n;
      faces.push(previous[k],previous[j],row[k],previous[j],row[j],row[k]);
    }
    previous=row;
  }
  return {added,faces};
}
