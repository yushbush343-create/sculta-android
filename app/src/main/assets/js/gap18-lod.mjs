// Uses the already-pinned meshoptimizer 0.23.0 MIT WASM runtime.
// A LOD is a disposable preview only: indices always address source vertices.
const MAX_VERTICES=500000,MAX_INDICES=3000000;
export async function simplifyPreview({positions,indices,uv,ratio=.5,maxError=.01}={}){
  if(!Number.isFinite(ratio)||ratio<=0||ratio>=1)throw RangeError('Invalid LOD ratio.');
  if(!Number.isFinite(maxError)||maxError<=0||maxError>.1)throw RangeError('Invalid LOD error tolerance.');
  if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||positions.length/3>MAX_VERTICES||!positions.every(Number.isFinite)||
     !(indices instanceof Uint16Array||indices instanceof Uint32Array)||!indices.length||indices.length%3||indices.length>MAX_INDICES||indices.some(i=>i>=positions.length/3))throw RangeError('Invalid LOD mesh.');
  if(uv!==undefined&&(!(uv instanceof Float32Array)||uv.length!==positions.length/3*2||!uv.every(Number.isFinite)))throw RangeError('Invalid LOD UVs.');
  const {MeshoptSimplifier:meshopt}=await import('../vendor/modifiers/meshopt_simplifier.module.js');
  await meshopt.ready;
  if(!meshopt.supported)throw Error('Preview LOD is unavailable.');
  const target=Math.max(3,Math.floor(indices.length*ratio/3)*3);
  const flags=['LockBorder','ErrorAbsolute'];
  const [next,error]=uv?meshopt.simplifyWithAttributes(indices,positions,3,uv,2,[1,1],null,target,maxError,flags):meshopt.simplify(indices,positions,3,target,maxError,flags);
  if(next.length<3||next.length%3||next.some(i=>i>=positions.length/3)||!Number.isFinite(error)||error>maxError*1.001)
    throw Error('Preview LOD exceeded the requested error tolerance.');
  return {indices:next,error};
}
export function sourceRevision(geometry){
  return {geometry,index:geometry.index,indexVersion:geometry.index?.version,
    fields:Object.entries(geometry.attributes??{}).map(([name,a])=>[name,a,a.version]),
    groups:JSON.stringify(geometry.groups??[]),draw:JSON.stringify(geometry.drawRange??null)};
}
export function sameSourceRevision(geometry,revision){
  return geometry===revision.geometry&&geometry.index===revision.index&&geometry.index?.version===revision.indexVersion&&
    Object.keys(geometry.attributes??{}).length===revision.fields.length&&
    revision.fields.every(([name,a,v])=>geometry.attributes[name]===a&&a.version===v)&&
    JSON.stringify(geometry.groups??[])===revision.groups&&JSON.stringify(geometry.drawRange??null)===revision.draw;
}
