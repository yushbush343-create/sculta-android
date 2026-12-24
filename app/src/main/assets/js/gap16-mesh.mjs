// Deliberately conservative local collaboration: position-only replacement of an
// indexed static mesh with identical topology, attributes and material groups.
// The receiving viewport owns materials, history and all editable authoring state.
import {sha256} from './gap16-storage.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';
import {faces} from './morph.mjs';
import {cages} from './retopo.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {joinedNormals,softCopies,setSoftCopies} from './seams.mjs';

const MAGIC=0x314d3653,HEADER=40,MAX_BYTES=2*1024*1024,MAX_VERTICES=160000,MAX_INDICES=480000;
const encoder=new TextEncoder();
const preparedFrom=new WeakMap();
function assertEditable(view,mesh){
 if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||view?.modelRoot?.getObjectById(mesh.id)!==mesh)
   throw Error('Select one static mesh in the current scene.');
 if(view.componentMode&&view.componentMode!=='object'||view.sculptMode||view.sculptStroke||view.paint||view.retopo||view.weights)
   throw Error('Close active mesh editing before sharing geometry.');
 if(view.riggedMeshes?.has(mesh)||view.modifierStacks?.get(mesh.uuid)?.length||layersFor.has(mesh)||levelsFor.has(mesh)||faces.has(mesh)||cages.has(mesh)||regions.has(mesh.geometry)||Object.values(mesh.geometry.morphAttributes??{}).some(v=>v.length))
   throw Error('Bake or remove rig, morph, subdivision, sculpt layer, modifier, retopology or face sets before sharing positions.');
 if(mesh.userData.scultaMask)throw Error('Clear sculpt mask before sharing positions.');
 if(organization.get(mesh)?.locked||!visibleInScene(mesh))throw Error('Unlock and show the mesh before sharing positions.');
 for(let p=mesh;p&&p!==view.modelRoot;p=p.parent){
   if(p.isBone||p.isSkinnedMesh||organization.get(p)?.locked||p.userData?.scultaAnimationId&&view.animationTracks?.get(p.userData.scultaAnimationId)?.keyframes?.length)
     throw Error('Animated, rigged or locked hierarchy is unsupported.');
 }
 if(view.importedClips?.length)throw Error('Imported animated scene is unsupported for mesh collaboration.');
 const g=mesh.geometry,p=g?.attributes?.position,index=g?.index;
 if(!p||p.itemSize!==3||p.isInterleavedBufferAttribute||p.normalized||!(p.array instanceof Float32Array)||p.count<3||p.count>MAX_VERTICES||
    !index||index.isInterleavedBufferAttribute||index.normalized||!(index.array instanceof Uint16Array||index.array instanceof Uint32Array)||index.count%3||index.count<3||index.count>MAX_INDICES||
    g.attributes.tangent||g.attributes.skinIndex||g.attributes.skinWeight)
   throw Error('Unsupported mesh buffer format, tangent, skin or size.');
 if(index.array.some(i=>i>=p.count))throw Error('Invalid mesh indices.');
 return g;
}
function captureTopology(g){
 const captures=[];let total=g.index.array.byteLength;
 for(const key of Object.keys(g.attributes).sort()){
   if(key==='position'||key==='normal')continue;
   const a=g.attributes[key];
   total+=a.array.byteLength;
   if(captures.length>=8||a.isInterleavedBufferAttribute||total>8*MAX_BYTES||a.array.byteLength>MAX_BYTES||a.count!==g.attributes.position.count)throw Error('Unsupported attribute layout or size.');
   captures.push({key,attribute:a,values:a.array.slice(),itemSize:a.itemSize,normalized:a.normalized});
 }
 return {index:g.index,indexValues:g.index.array.slice(),groups:JSON.stringify(g.groups),drawRange:JSON.stringify(g.drawRange),captures};
}
function unchangedTopology(g,c){
 return g.index===c.index&&g.index.array.length===c.indexValues.length&&g.index.array.every((v,i)=>v===c.indexValues[i])&&JSON.stringify(g.groups)===c.groups&&JSON.stringify(g.drawRange)===c.drawRange&&Object.keys(g.attributes).filter(key=>key!=='position'&&key!=='normal').length===c.captures.length&&c.captures.every(row=>{
  const a=g.attributes[row.key];return a===row.attribute&&a.itemSize===row.itemSize&&a.normalized===row.normalized&&a.array.length===row.values.length&&a.array.every((v,i)=>Object.is(v,row.values[i]));
 });
}
async function topologyFingerprint(g,c){
 // Index typed-array width may change on project reopen. Normalize its storage
 // for stable comparisons and hash each authored attribute without huge JSON.
 const parts=[g.attributes.position.count,await sha256(new Uint32Array(c.indexValues)),c.groups,c.drawRange];
 for(const row of c.captures)parts.push([row.key,row.itemSize,row.normalized,row.values.constructor.name,await sha256(row.values)]);
 return await sha256(encoder.encode(JSON.stringify(parts)));
}
function checkPositions(positions){if(positions.some(x=>!Number.isFinite(x)||Math.abs(x)>1e6))throw Error('Invalid shared mesh positions.');}
export async function packSharedMesh(view,mesh){
 const g=assertEditable(view,mesh),position=g.attributes.position,positions=position.array.slice(),topology=captureTopology(g);
 checkPositions(positions);
 const fingerprint=await topologyFingerprint(g,topology);
 if(g!==mesh.geometry||assertEditable(view,mesh)!==g||g.attributes.position!==position||positions.some((v,i)=>!Object.is(v,position.array[i]))||!unchangedTopology(g,topology))throw Error('Mesh changed while preparing collaboration payload.');
 const bytes=new Uint8Array(HEADER+positions.byteLength),data=new DataView(bytes.buffer);
 data.setUint32(0,MAGIC,true);data.setUint32(4,positions.length/3,true);
 for(let i=0;i<32;i++)bytes[8+i]=parseInt(fingerprint.slice(2*i,2*i+2),16);
 for(let i=0;i<positions.length;i++)data.setFloat32(HEADER+4*i,positions[i],true);
 return bytes;
}
export async function prepareSharedMesh(view,mesh,input,hash){
 const g=assertEditable(view,mesh),position=g.attributes.position,before=position.array.slice(),topology=captureTopology(g);
 if(!(input instanceof Uint8Array)||input.length<HEADER||input.length>MAX_BYTES)throw Error('Invalid shared mesh payload size.');
 const bytes=input.slice(),data=new DataView(bytes.buffer),count=data.getUint32(4,true);
 if(await sha256(bytes)!==hash)throw Error('Shared mesh payload hash mismatch.');
 if(data.getUint32(0,true)!==MAGIC||count!==g.attributes.position.count||bytes.length!==HEADER+12*count)
   throw Error('Shared mesh topology or vertex count mismatch.');
 const fingerprint=Array.from(bytes.subarray(8,HEADER),v=>v.toString(16).padStart(2,'0')).join('');
 if(fingerprint!==await topologyFingerprint(g,topology))throw Error('Shared mesh topology or attribute layout mismatch.');
 if(assertEditable(view,mesh)!==g||g.attributes.position!==position||before.some((v,i)=>!Object.is(v,position.array[i]))||!unchangedTopology(g,topology))throw Error('Mesh changed while preparing collaboration payload.');
 const positions=new Float32Array(count*3);
 for(let i=0;i<positions.length;i++)positions[i]=data.getFloat32(HEADER+i*4,true);
 checkPositions(positions);
 const next=g.clone(),copies=softCopies(g);
 setSoftCopies(next,copies);
 next.attributes.position.array.set(positions);
 next.attributes.position.needsUpdate=true;
 joinedNormals(next);
 next.computeBoundingBox();next.computeBoundingSphere();
 preparedFrom.set(next,{g,position,before,topology});
 return next;
}
export function validatePreparedSharedMesh(view,mesh,next,original){
 const checked=preparedFrom.get(next);
 if(!checked||checked.g!==original||assertEditable(view,mesh)!==original||original.attributes.position!==checked.position||checked.before.some((v,i)=>!Object.is(v,checked.position.array[i]))||!unchangedTopology(original,checked.topology))throw Error('Mesh changed before applying shared positions.');
}
export function installSharedMeshes(view,rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>32||new Set(rows.map(row=>row.mesh)).size!==rows.length)throw Error('Invalid shared mesh group.');
 for(const row of rows)validatePreparedSharedMesh(view,row.mesh,row.next,row.original);
 // Validate all first, then one reversible viewport surface swap.
 view.swapSurfaces(rows.map(row=>({mesh:row.mesh,geometry:row.next,material:row.mesh.material,...row.extra})));
 for(const row of rows)preparedFrom.delete(row.next);
}
export function installSharedMesh(view,mesh,next,original,extra={}){
 installSharedMeshes(view,[{mesh,next,original,extra}]);
}
