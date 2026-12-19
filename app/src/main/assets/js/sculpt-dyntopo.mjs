import { buildSculptConnectivity } from './sculpt-connectivity.mjs';

// Transactional reference implementation; only positions, indices and mask are supported.
function validateMesh(mesh) {
  if (!mesh || Object.keys(mesh).some(k=>!['positions','indices','mask'].includes(k))) throw new TypeError('Unsupported topology attributes.');
  const {positions,indices,mask}=mesh;
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array)) throw new TypeError('Expected Float32 positions and Uint32 indices.');
  if(mask!=null && (!(mask instanceof Float32Array)||mask.length!==positions.length/3||!mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1))) throw new TypeError('Invalid mask.');
  return buildSculptConnectivity(positions,indices);
}
export function splitSculptEdge(mesh,a,b) {
  const topology=validateMesh(mesh), {positions,indices,mask}=mesh;
  if(!Number.isInteger(a)||!Number.isInteger(b)||a===b||!topology.edges.some(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a))) throw new RangeError('Edge does not exist.');
  const m=positions.length/3, nextPositions=new Float32Array(positions.length+3);
  nextPositions.set(positions);
  for(let k=0;k<3;k++) nextPositions[3*m+k]=(positions[3*a+k]+positions[3*b+k])/2;
  const faces=[];
  for(let i=0;i<indices.length;i+=3) {
    const face=Array.from(indices.subarray(i,i+3));
    const k=face.findIndex((x,j)=>(x===a&&face[(j+1)%3]===b)||(x===b&&face[(j+1)%3]===a));
    if(k<0) faces.push(...face);
    else {const x=face[k],y=face[(k+1)%3],z=face[(k+2)%3]; faces.push(x,m,z,m,y,z);}
  }
  const result={positions:nextPositions,indices:Uint32Array.from(faces)};
  if(mask) {result.mask=new Float32Array(m+1);result.mask.set(mask);result.mask[m]=(mask[a]+mask[b])/2;}
  validateMesh(result); return result;
}

function faceNormal(p,a,b,c) {
 const u=[0,1,2].map(k=>p[3*b+k]-p[3*a+k]),v=[0,1,2].map(k=>p[3*c+k]-p[3*a+k]);
 return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
}
export function collapseSculptEdge(mesh,a,b) {
 const topology=validateMesh(mesh),{positions,indices,mask}=mesh;
 const edge=topology.edges.find(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a));
 if(!Number.isInteger(a)||!Number.isInteger(b)||!edge) throw new RangeError('Edge does not exist.');
 const boundary=new Set(); for(const e of topology.edges) if(e.faces.length===1){boundary.add(e.a);boundary.add(e.b);}
 if(edge.faces.length===2&&(boundary.has(a)||boundary.has(b))) throw new Error('Interior collapse touches boundary.');
 const adjacent=id=>new Set(topology.edges.filter(e=>e.a===id||e.b===id).map(e=>e.a===id?e.b:e.a));
 const na=adjacent(a),nb=adjacent(b),common=[...na].filter(x=>nb.has(x));
 if(common.length!==edge.faces.length) throw new Error('Collapse violates link condition.');
 const p=positions.slice(); for(let k=0;k<3;k++) p[3*a+k]=(positions[3*a+k]+positions[3*b+k])/2;
 const faces=[];
 for(let i=0;i<indices.length;i+=3){
  const old=Array.from(indices.subarray(i,i+3)); if(old.includes(a)&&old.includes(b)) continue;
  const next=old.map(x=>x===b?a:x);
  if(old.includes(a)||old.includes(b)){
   const n=faceNormal(positions,...old),m=faceNormal(p,...next),dot=n.reduce((s,x,k)=>s+x*m[k],0);
   if(!(dot>1e-8*Math.hypot(...n)**2)) throw new Error('Collapse would invert or degenerate a face.');
  }
  faces.push(...next.map(x=>x>b?x-1:x));
 }
 if(!faces.length) throw new Error('Collapse removes entire surface.');
 const result={positions:new Float32Array(p.length-3),indices:Uint32Array.from(faces)};
 result.positions.set(p.subarray(0,3*b));result.positions.set(p.subarray(3*b+3),3*b);
 if(mask){const weights=mask.slice();weights[a]=(mask[a]+mask[b])/2;result.mask=new Float32Array(mask.length-1);result.mask.set(weights.subarray(0,b));result.mask.set(weights.subarray(b+1),b);}
 validateMesh(result);return result;
}
