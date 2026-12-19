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
