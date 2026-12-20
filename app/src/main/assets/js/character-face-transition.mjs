import {faceDepth} from './character-face-geometry.mjs';

// Restore two rows of the sampled cheek and brow between the original
// grid and movable rim. Keep the perimeter welded even at the nasal seam.
export function faceTransition(positions,indices,outer,inner,first,blinkY){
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
      // At closure both rim endpoints lie on one horizontal line. The
      // lower lid must connect to a support vertex below that line, and
      // the upper lid to one above. Switch diagonals at the corners.
      const a=previous[k],b=previous[j],c=row[k],d=row[j];
      const dx=inner[j].point[0]-inner[k].point[0];
      if(t===0 && blinkY!==undefined && dx*(added[3*(b-first)+1]-blinkY)>=0 &&
          dx*(added[3*(a-first)+1]-blinkY)<0){
        faces.push(a,b,d,a,d,c);
      }else{
        faces.push(a,b,c,b,d,c);
      }
    }
    previous=row;
  }
  return {added,faces};
}
