// Bounded typed geometry graph: every node consumes/produces an indexed mesh.
// No callbacks, paths, shader strings or external inputs. Geometry ownership is
// local to one evaluation, and the result is copied into the native editor.
import {BoxGeometry,SphereGeometry,CylinderGeometry,Mesh,MeshStandardMaterial,MathUtils} from '../vendor/three/build/three.module.js';
import {mergeGeometries} from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {validateJsonData} from './gap1519-contract.mjs';
import {createMaterialSettings,updateMaterialSettings} from './material-core.mjs';
const MAX_VERTICES=40000,MAX_TRIANGLES=60000,BOUND=10000,MIN=.001;
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const id=x=>typeof x==='string'&&/^[a-z][a-z0-9_-]{0,23}$/i.test(x);
function bad(message='Invalid typed mesh node graph.'){throw Error(message);}
function vec(a,min,max){return Array.isArray(a)&&a.length===3&&a.every(n=>Number.isFinite(n)&&n>=min&&n<=max);}
function number(n,min,max){return Number.isFinite(n)&&n>=min&&n<=max;}
function integer(n,min,max){return Number.isSafeInteger(n)&&n>=min&&n<=max;}
function refs(n){return n.op==='join'?n.inputs:n.input===undefined?[]:[n.input];}
function validateMember(n){
 if(!id(n?.id))bad();
 switch(n.op){
 case 'box':if(!fields(n,['id','op','size'])||!vec(n.size,MIN,100))bad();break;
 case 'sphere':if(!fields(n,['id','op','radius','segments','rings'])||!number(n.radius,MIN,100)||!integer(n.segments,3,64)||!integer(n.rings,2,32))bad();break;
 case 'cylinder':if(!fields(n,['id','op','radius','height','segments'])||!number(n.radius,MIN,100)||!number(n.height,MIN,100)||!integer(n.segments,3,64))bad();break;
 case 'translate':if(!fields(n,['id','op','input','offset'])||!id(n.input)||!vec(n.offset,-100,100))bad();break;
 case 'rotate':if(!fields(n,['id','op','input','degrees'])||!id(n.input)||!vec(n.degrees,-360,360))bad();break;
 case 'scale':if(!fields(n,['id','op','input','factor'])||!id(n.input)||!vec(n.factor,.01,10))bad();break;
 case 'join':if(!fields(n,['id','op','inputs'])||!Array.isArray(n.inputs)||n.inputs.length<2||n.inputs.length>4||!n.inputs.every(id))bad();break;
 default:bad('Unknown typed mesh operation.');
 }
}
function cost(n,children){
 switch(n.op){
 case 'box':return [24,12];
 case 'sphere':return [(n.segments+1)*(n.rings+1),2*n.segments*(n.rings-1)];
 // Native CylinderGeometry duplicates cap centers, rim vertices and UV seams.
 case 'cylinder':return [6*n.segments+4,4*n.segments];
 default:return children.reduce(([v,t],[nv,nt])=>[v+nv,t+nt],[0,0]);
 }
}
export function validateMeshGroup(input){
 const g=validateJsonData(input,{maxBytes:16384,maxDepth:8,maxNodes:1024});
 if(!fields(g,['type','title','members','output','material'])||g.type!=='mesh-group'||typeof g.title!=='string'||!g.title.trim()||g.title.trim()!==g.title||g.title.length>64||/[\x00-\x1f\x7f]/.test(g.title)||!id(g.output)||!Array.isArray(g.members)||!g.members.length||g.members.length>12)bad();
 // Restrict geometry contributions to opaque standard materials; no textures
 // or paths are accepted. Existing standard PBR validation owns color/ranges.
 if(!g.material||Array.isArray(g.material)||typeof g.material!=='object'||Object.keys(g.material).some(k=>!['color','roughness','metalness'].includes(k)))bad('Unsupported mesh node material.');
 updateMaterialSettings(createMaterialSettings(),g.material);
 const rows=new Map();
 for(const n of g.members){validateMember(n);if(rows.has(n.id))bad('Duplicate mesh node ID.');rows.set(n.id,n);}
 const active=new Set(),memo=new Map();let totalVertices=0,totalTriangles=0;
 function measure(key){
  if(active.has(key))bad('Cycle in typed mesh graph.');
  if(memo.has(key))return memo.get(key);
  const n=rows.get(key);if(!n)bad('Missing mesh node input.');
  active.add(key);const counts=cost(n,refs(n).map(measure));active.delete(key);
  totalVertices+=counts[0];totalTriangles+=counts[1];
  if(totalVertices>MAX_VERTICES||totalTriangles>MAX_TRIANGLES)bad('Mesh graph intermediate/output quota exceeded.');
  memo.set(key,counts);return counts;
 }
 measure(g.output);
 if(memo.size!==rows.size)bad('Unused typed mesh member.');
 return g;
}
function checkTriangles(g){
 const p=g.attributes.position.array,i=g.index.array;
 for(let k=0;k<i.length;k+=3){
  const a=3*i[k],b=3*i[k+1],c=3*i[k+2],x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
  if(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)<1e-12)bad('Degenerate or collapsed triangle in mesh node output.');
 }
}
function evaluate(g){
 const rows=new Map(g.members.map(n=>[n.id,n])),cache=new Map(),all=new Set();
 function produce(key){
  if(cache.has(key))return cache.get(key);
  const n=rows.get(key),children=refs(n).map(produce);let result;
  switch(n.op){
   case 'box':result=new BoxGeometry(...n.size);break;
   case 'sphere':result=new SphereGeometry(n.radius,n.segments,n.rings);break;
   case 'cylinder':result=new CylinderGeometry(n.radius,n.radius,n.height,n.segments);break;
   case 'translate':result=children[0].clone().translate(...n.offset);break;
   case 'rotate':result=children[0].clone().rotateX(MathUtils.degToRad(n.degrees[0])).rotateY(MathUtils.degToRad(n.degrees[1])).rotateZ(MathUtils.degToRad(n.degrees[2]));break;
   case 'scale':result=children[0].clone().scale(...n.factor);break;
   case 'join':result=mergeGeometries(children,false);break;
  }
  if(!result)bad('Mesh node output could not be constructed.');
  all.add(result);result.clearGroups();
  const p=result.attributes.position;
  if(!result.index||p.count>MAX_VERTICES||result.index.count/3>MAX_TRIANGLES||p.array.some(v=>!Number.isFinite(v)||Math.abs(v)>BOUND)||result.attributes.normal.array.some(v=>!Number.isFinite(v)))bad('Invalid mesh geometry output bounds.');
  cache.set(key,result);return result;
 }
 try{const geometry=produce(g.output);checkTriangles(geometry);all.delete(geometry);return geometry;}
 finally{for(const geom of all)geom.dispose();}
}
function report(geometry){
 geometry.computeBoundingBox();const b=geometry.boundingBox;
 return {vertices:geometry.attributes.position.count,triangles:geometry.index.count/3,bounds:{min:b.min.toArray(),max:b.max.toArray()}};
}
export function previewMeshGroup(input){
 const g=validateMeshGroup(input),geometry=evaluate(g);
 try{return report(geometry);}
 finally{geometry.dispose();}
}
export function buildMeshGroup(input){
 const g=validateMeshGroup(input),geometry=evaluate(g);
 try{
  report(geometry);geometry.computeBoundingSphere();
  const settings=updateMaterialSettings(createMaterialSettings(),g.material);
  const mesh=new Mesh(geometry,new MeshStandardMaterial({color:settings.color,roughness:settings.roughness,metalness:settings.metalness}));
  mesh.name=g.title;return mesh;
 }catch(error){geometry.dispose();throw error;}
}
