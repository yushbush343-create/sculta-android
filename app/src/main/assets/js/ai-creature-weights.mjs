// Gap14: opt-in measured refinement of an isolated automatic creature bind.
// Change only existing positive influences on vertices flagged by sampled strain.
// Never introduce new influence IDs; reject every proposed change that worsens
// any measured strain category at any sampled pose. Not global skin optimization.
import {evaluateLBS} from './deform-correctives.mjs';
import {preparePoseGeometry} from './character.mjs';
import {quatFromAxisAngle,quatMultiply,validateSkinBinding} from './rig-contract.mjs';
const keys=['collapsedFaces','compressedFaces','stretchedEdges','compressedEdges'];
const score=reports=>reports.reduce((sum,r)=>sum+keys.reduce((n,k)=>n+r[k],0),0);
const plainReport=r=>Object.fromEntries(keys.map(k=>[k,r[k]]));
export function refineCreatureWeights(mesh,rig,binding,{joint,axis=[0,1,0]}={}){
 const b=rig.bones.find(b=>b.id===joint);
 if(!b?.parentId||!Array.isArray(axis)||axis.length!==3||!axis.every(Number.isFinite)||Math.abs(Math.hypot(...axis)-1)>1e-6)
  throw Error('Choose a non-root creature joint and a normalized rotation axis.');
 if(!validateSkinBinding(binding,rig).ok||binding.influencesPerVertex!==4)throw Error('Invalid skin binding for candidate refinement.');
 const inspect=preparePoseGeometry(mesh.positions,mesh.indices),angles=[35,70,120];
 if(mesh.positions.length/3>3000||mesh.indices.length/3>6000||rig.bones.length>64)throw Error('Weight refinement supports up to 3,000 vertices, 6,000 triangles and 64 bones.');
 const poses=angles.map(a=>({[joint]:{...b.restTransform,quaternion:quatMultiply(b.restTransform.quaternion,quatFromAxisAngle(axis,a*Math.PI/180))}}));
 const measure=x=>poses.map(p=>inspect(evaluateLBS(mesh,rig,x,p)));
 const before=measure(binding),afterBinding={...binding,indices:binding.indices.slice(),weights:binding.weights.slice()};
 const risk=[...new Set(before.flatMap(r=>r.riskVertices))].sort((a,b)=>a-b).slice(0,96);
 let best=before,changed=0,attempts=0;
 for(const i of risk){
  const old=afterBinding.weights.slice(i*4,i*4+4);
  // Existing influences only; all candidates stay normalized and nonnegative.
  for(const factor of [.5,2,4]){
   const candidate=old.map(w=>w**factor),sum=candidate.reduce((n,w)=>n+w,0);
   if(!sum)continue;
   afterBinding.weights.set(candidate.map(w=>w/sum),i*4);attempts++;
   const next=measure(afterBinding);
   if(next.every((r,k)=>keys.every(key=>r[key]<=best[k][key]))&&score(next)<score(best)){best=next;changed++;break;}
   afterBinding.weights.set(old,i*4);
  }
 }
 if(!validateSkinBinding(afterBinding,rig).ok)throw Error('Refined weights failed normalization.');
 return {binding:afterBinding,report:{joint,axis,changed,attempts,sampledVertices:risk.length,samples:angles.map((degrees,i)=>({degrees,before:plainReport(before[i]),after:plainReport(best[i])})),limitations:'Isolated automatic bind; only one chosen joint axis at three positive angles. Existing influence IDs preserved. Does not repair manual paint, cloth, collisions or other unsampled poses.'}};
}
