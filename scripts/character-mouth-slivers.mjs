// Count thin triangles (smallest 3D angle under a limit) around the mouth on
// every generated rest skin, and the worst fold each mouth expression adds.
// Run: node scripts/character-mouth-slivers.mjs
import {pathToFileURL} from 'node:url';
import {buildFixture,edgeFolds,SETTINGS} from './character-lid-crease.mjs';
import {deltas,labels} from '../app/src/main/assets/js/performance-face.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

export function minAngle(p,a,b,c){
  const q=i=>[p[3*i],p[3*i+1],p[3*i+2]],A=q(a),B=q(b),C=q(c);
  const ang=(o,u,v)=>{
    const x=u.map((s,k)=>s-o[k]),y=v.map((s,k)=>s-o[k]);
    const d=x.reduce((s,t,k)=>s+t*y[k],0)/(Math.hypot(...x)*Math.hypot(...y)||1);
    return Math.acos(Math.max(-1,Math.min(1,d)))*180/Math.PI;
  };
  return Math.min(ang(A,B,C),ang(B,A,C),ang(C,A,B));
}

// Triangles that touch a vertex the mouth expressions move.
export function measureMouth(fixture){
  const {positions:p,indices:ix,geometry:g,character}=fixture;
  const T=deltas(g,character.facePoints),moved=new Set();
  for(const slot of [3,4,5,6,7,8,9])for(let i=0;i<p.length/3;i++)
    if(Math.hypot(T[slot].getX(i),T[slot].getY(i),T[slot].getZ(i))>1e-6)moved.add(i);
  let slivers=0,tris=0;
  for(let t=0;t<ix.length;t+=3){
    if(!moved.has(ix[t])&&!moved.has(ix[t+1])&&!moved.has(ix[t+2]))continue;
    tris++;
    if(minAngle(p,ix[t],ix[t+1],ix[t+2])<5)slivers++;
  }
  const folds={};
  for(const slot of [3,4,5,6,7,8,9]){
    const open=edgeFolds(p,ix,moved),closed=edgeFolds(p,ix,moved,T[slot]);
    let worst=0;for(const [k,d] of closed)worst=Math.max(worst,d-open.get(k));
    folds[labels[slot]]=worst;
  }
  return {slivers,tris,folds};
}

export function measureAll(){
  const out=[];
  for(const bodyType of Object.keys(BODY_TYPES))for(const setting of SETTINGS)
    out.push({bodyType,setting,...measureMouth(buildFixture(bodyType,setting))});
  return out;
}

if(import.meta.url===pathToFileURL(process.argv[1]).href&&process.argv.includes('--blender-samples')){
  // One JSON line per skin for tests/character-mouth-blender.py, with this
  // script's own folds so Blender can cross-check them.
  for(const bodyType of Object.keys(BODY_TYPES))for(const setting of SETTINGS){
    const f=buildFixture(bodyType,setting),T=deltas(f.geometry,f.character.facePoints);
    console.log(JSON.stringify({bodyType,setting,positions:Array.from(f.positions),indices:Array.from(f.indices),
      targets:Object.fromEntries([3,4,5,6,7,8,9].map(k=>[labels[k],Array.from(T[k].array)])),
      folds:measureMouth(f).folds}));
  }
}else if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const rows=measureAll(),by={};
  for(const r of rows)(by[r.setting]||=[]).push(r);
  for(const [s,a] of Object.entries(by)){
    const worst={};for(const r of a)for(const [k,v] of Object.entries(r.folds))worst[k]=Math.max(worst[k]??0,v);
    console.log(`setting ${s}: slivers<5deg ${a[0].slivers}/${a[0].tris}; worst fold `+Object.entries(worst).map(([k,v])=>`${k.split(' ')[0]} ${v.toFixed(0)}`).join(', '));
  }
}
