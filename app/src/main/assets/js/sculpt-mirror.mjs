import { buildSculptConnectivity } from './sculpt-connectivity.mjs';
import { SculptSpatialIndex } from './sculpt-spatial.mjs';

function orientedFaceKey(a,b,c){
 if(a<=b&&a<=c)return a+':'+b+':'+c;
 return b<=c?b+':'+c+':'+a:c+':'+a+':'+b;
}

// Geometry alone is insufficient: the opposite chart must have the same
// triangles with reflection-corrected winding. Ambiguous seams are rejected.
export function buildAdaptiveMirror(mesh,options){
 const topology=buildSculptConnectivity(mesh?.positions,mesh?.indices);
 return matchValidatedMirrorFaces(mesh.positions,topology.faces,options);
}

// For callers that already own strictly validated, compact face connectivity.
export function matchValidatedMirrorFaces(positions,faces,{axis='x',offset=0,tolerance}={}){
 const lane=['x','y','z'].indexOf(axis);
 if(lane<0||!Number.isFinite(offset)||tolerance!==undefined&&(!Number.isFinite(tolerance)||tolerance<=0))
  throw new RangeError('Invalid adaptive mirror settings.');
 const triangles=Array.isArray(faces)?faces:Array.from(faces);
 const relative=new Float64Array(positions.length);
 let scale=1e-20;
 for(let i=0;i<positions.length;i++){
  const p=positions[i]-(i%3===lane?offset:0);
  if(!Number.isFinite(p))throw new RangeError('Invalid mirror coordinate.');
  relative[i]=p;scale=Math.max(scale,Math.abs(p));
 }
 const limit=tolerance??scale*1e-6, radius=limit/scale;
 if(!Number.isFinite(radius)||radius<=0)throw new RangeError('Mirror tolerance is out of range.');
 for(let i=0;i<relative.length;i++)relative[i]/=scale;
 const spatial=new SculptSpatialIndex(relative,radius), partner=new Uint32Array(positions.length/3);
 const onPlane=new Uint8Array(partner.length);
 for(let v=0;v<partner.length;v++){
  const center=Array.from(relative.subarray(3*v,3*v+3));center[lane]=-center[lane];
  const matches=spatial.query(center,radius);
  if(!matches.length)throw new Error('Missing mirrored vertex.');
  if(matches.length!==1)throw new Error('Ambiguous mirrored vertex.');
  partner[v]=matches[0];onPlane[v]=Number(matches[0]===v);
 }
 if(partner.some((v,i)=>partner[v]!==i))throw new Error('Mirror partners are not mutually unique.');
 const oriented=new Set(triangles.map(([a,b,c])=>orientedFaceKey(a,b,c)));
 for(const [a,b,c] of triangles)if(!oriented.has(orientedFaceKey(partner[a],partner[c],partner[b])))
  throw new Error('Missing mirrored face connectivity or reversed winding.');
 return {axis,offset,tolerance:limit,partner,onPlane};
}

// One or two orthogonal axes for a single adaptive operation group.
export function adaptiveMirrorAxes(options={}){
 if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Invalid mirror options.');
 const multiple=Object.hasOwn(options,'axes');
 if(multiple&&Object.keys(options).some(k=>k!=='axes'))throw new TypeError('Use either a single mirror axis or an axes list.');
 const axes=multiple?options.axes:[options];
 if(!Array.isArray(axes)||axes.length<1||axes.length>2)throw new RangeError('One or two distinct mirror axes are supported.');
 const result=axes.map(v=>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['axis','offset','tolerance'].includes(k)))
   throw new TypeError('Invalid mirror options.');
  const {axis='x',offset=0,tolerance}=v;
  if(!['x','y','z'].includes(axis)||!Number.isFinite(offset)||tolerance!==undefined&&(!Number.isFinite(tolerance)||tolerance<=0))
   throw new RangeError('Invalid adaptive mirror settings.');
  return {axis,offset,tolerance};
 });
 if(new Set(result.map(x=>x.axis)).size!==result.length)throw new RangeError('Use distinct mirror axes.');
 return result;
}

export function checkCommutingMirrorMaps(info){
 if(info.length===2){
  const [a,b]=info.map(m=>m.partner);
  if(a.length!==b.length||a.some((v,i)=>b[v]!==a[b[i]]))throw new Error('Mirror axes do not form consistent vertex partners.');
 }
}
