// Measure how sharply the generated skin folds around each eyelid at full blink.
// A fold is the angle between the normals of the two triangles sharing an edge.
// Run `node scripts/character-lid-crease.mjs` for a summary, or add
// `--blender-samples` to print the rest skins and blink deltas as JSON lines
// for tests/character-lid-blender.py.
import {pathToFileURL} from 'node:url';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {deltas} from '../app/src/main/assets/js/performance-face.mjs';
import {FEATURES} from '../app/src/main/assets/js/facial.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

export const SETTINGS=[0,-1,1,'blinkFixture'];
export const faceFor=setting=>setting==='blinkFixture'
  ? {eyeSize:1,eyeSpacing:-1,noseWidth:-1,noseLength:1,cheekFullness:1}
  : Object.fromEntries(Object.keys(FEATURES).map(k=>[k,setting]));

export function buildFixture(bodyType,setting){
  const character=animateCharacter(rigCharacter(createCharacter({bodyType,face:faceFor(setting),hair:{strands:1}})));
  const geometry=buildCharacterExport(character).root.getObjectByName('Body').geometry;
  return {bodyType,setting,character,geometry,
    positions:geometry.attributes.position.array,indices:geometry.index.array,
    blink:deltas(geometry,character.facePoints).slice(0,2)};
}

// Angle in degrees across every interior edge, keyed "low_high". Optionally
// displaces vertices by a morph target first.
export function edgeFolds(positions,indices,keep,morph){
  const at=(i,k)=>positions[3*i+k]+(morph?morph.getComponent(i,k):0);
  const normals=[],edges=new Map();
  for(let t=0;t<indices.length;t+=3){
    const [a,b,c]=[indices[t],indices[t+1],indices[t+2]];
    const u=[0,1,2].map(k=>at(b,k)-at(a,k)),v=[0,1,2].map(k=>at(c,k)-at(a,k));
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const length=Math.hypot(...n)||1;
    normals.push(n.map(x=>x/length));
    for(const [p,q] of [[a,b],[b,c],[c,a]]){
      const key=p<q?`${p}_${q}`:`${q}_${p}`;
      if(!edges.has(key))edges.set(key,[]);
      edges.get(key).push(t/3);
    }
  }
  const out=new Map();
  for(const [key,faces] of edges){
    if(faces.length!==2)continue;
    const [p,q]=key.split('_').map(Number);
    if(!keep.has(p)&&!keep.has(q))continue;
    const dot=normals[faces[0]].reduce((s,x,j)=>s+x*normals[faces[1]][j],0);
    out.set(key,Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI);
  }
  return out;
}

// The nose-side canthus is the rim vertex nearest the midline between the eyes.
export function noseCorner(positions,ring,marks){
  const middle=(marks.left[0]+marks.right[0])/2;
  return ring.reduce((best,i)=>Math.abs(positions[3*i]-middle)<Math.abs(positions[3*best]-middle)?i:best,ring[0]);
}

// Gap between the closed upper and lower rims. Both should lie on one curve
// (constant height, shared depth), so a closed lid has no opening.
export function closureGap(positions,ring,morph,line){
  const closed=ring.map(i=>[0,1,2].map(k=>positions[3*i+k]+morph.getComponent(i,k)));
  const upper=closed.filter(p=>p[1]>=line-1e-9),lower=closed.filter(p=>p[1]<=line+1e-9);
  const depthAt=(profile,x)=>{
    const sorted=[...profile].sort((a,b)=>a[0]-b[0]);
    if(x<=sorted[0][0])return sorted[0][2];
    for(let k=1;k<sorted.length;k++)if(x<=sorted[k][0]){
      const t=(x-sorted[k-1][0])/((sorted[k][0]-sorted[k-1][0])||1);
      return sorted[k-1][2]+t*(sorted[k][2]-sorted[k-1][2]);
    }
    return sorted.at(-1)[2];
  };
  let gap=0;
  for(const p of closed){
    gap=Math.max(gap,Math.abs(p[1]-line),
      Math.abs(p[2]-depthAt(p[1]>line?lower:upper,p[0])));
  }
  return gap;
}

export function measureEye(fixture,side){
  const {positions,indices,character,blink}=fixture;
  const marks=character.facePoints,ring=marks.eyeRims[side],supports=marks.eyeSupports[side];
  const patch=new Set([...ring,...supports.flat()]);
  const nose=noseCorner(positions,ring,marks),slot=ring.indexOf(nose);
  const star=new Set([nose,...supports[slot]]);
  const open=edgeFolds(positions,indices,patch),closed=edgeFolds(positions,indices,patch,blink[side]);
  let cornerClosed=0,cornerOpen=0,worstIncrease=0,worstEdge='';
  const increases=[];
  for(const [key,deg] of closed){
    const [p,q]=key.split('_').map(Number);
    const inc=deg-open.get(key);
    increases.push(inc);
    if(star.has(p)||star.has(q)){cornerClosed=Math.max(cornerClosed,deg);cornerOpen=Math.max(cornerOpen,open.get(key));}
    if(inc>worstIncrease){worstIncrease=inc;worstEdge=key;}
  }
  increases.sort((a,b)=>b-a);
  const line=marks[side?'right':'left'][1]-.008*marks.fitScale;
  return {bodyType:fixture.bodyType,setting:fixture.setting,side,noseCorner:nose,
    cornerOpen,cornerClosed,worstIncrease,worstEdge,
    p95Increase:increases[Math.floor(increases.length*.05)],
    closureGap:closureGap(positions,ring,blink[side],line)};
}

export function measure({bodyTypes=Object.keys(BODY_TYPES),settings=SETTINGS}={}){
  const records=[];
  for(const bodyType of bodyTypes)for(const setting of settings){
    const fixture=buildFixture(bodyType,setting);
    for(const side of [0,1])records.push(measureEye(fixture,side));
  }
  return records;
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.includes('--blender-samples')){
    for(const bodyType of Object.keys(BODY_TYPES))for(const setting of SETTINGS){
      const f=buildFixture(bodyType,setting),marks=f.character.facePoints;
      console.log(JSON.stringify({bodyType,setting,positions:Array.from(f.positions),indices:Array.from(f.indices),
        blink:f.blink.map(a=>Array.from(a.array)),eyeRims:marks.eyeRims,eyeSupports:marks.eyeSupports,
        left:marks.left,right:marks.right}));
    }
  }else{
    const records=measure(),mean=k=>records.reduce((s,r)=>s+r[k],0)/records.length;
    const max=k=>Math.max(...records.map(r=>r[k]));
    const f=n=>n.toFixed(1);
    console.log(`${records.length} eye closures`);
    console.log(`nose corner fold when closed: mean ${f(mean('cornerClosed'))}, max ${f(max('cornerClosed'))} deg (open max ${f(max('cornerOpen'))})`);
    console.log(`worst fold added by the blink: mean ${f(mean('worstIncrease'))}, max ${f(max('worstIncrease'))} deg`);
    console.log(`p95 fold added by the blink: mean ${f(mean('p95Increase'))} deg`);
    console.log(`closed rim gap: max ${(max('closureGap')*1000).toFixed(3)} mm`);
  }
}
