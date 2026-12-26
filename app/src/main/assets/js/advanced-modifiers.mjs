import {Vector3,Triangle} from '../vendor/three/build/three.core.js';
import {MeshoptSimplifier} from '../vendor/modifiers/meshopt_simplifier.module.js';
import initManifold from '../vendor/modifiers/manifold.js';
import {buildMeshTopology} from './mesh-edit-core.mjs';
import {deform,deformDefaults,deformRanges} from './deform-modifiers.mjs';

let solids;
try {
  const api=await initManifold();
  api.setup();
  solids=api;
} catch(error) { console.warn('Boolean unavailable',error); }
await MeshoptSimplifier.ready;

export const defaults={
  subdivision:{levels:1},solidify:{thickness:.1},array:{count:2,axis:'x',offset:2},
  boolean:{operation:'subtract'},shrinkwrap:{strength:.5},decimate:{ratio:.5},smooth:{strength:.5,iterations:1},
  ...deformDefaults
};

function check(ok,message) { if(!ok) throw Error(message); }
export function budget(vertices,triangles) {
  check(vertices<=200000 && triangles<=100000,'Modifier exceeds 100,000 triangles or 200,000 vertices.');
}
export function validateAdvanced(m) {
  function range(prop,min,max,integer=false) {
    const v=m[prop];
    check(Number.isFinite(v) && v>=min && v<=max && (!integer || Number.isInteger(v)),
      prop+' must be '+(integer?'an integer ':'')+'between '+min+' and '+max+'.');
  }
  for(const [prop,limits] of Object.entries(deformRanges[m.type]??{})) range(prop,...limits);
  if('axis' in (deformDefaults[m.type]??{})) check(['x','y','z'].includes(m.axis),'Choose axis x, y or z.');
  if(m.type==='subdivision') range('levels',1,3,true);
  if(m.type==='solidify') range('thickness',.000001,100000);
  if(m.type==='array') {
    range('count',2,32,true);
    range('offset',-100000,100000);
    check(['x','y','z'].includes(m.axis) && m.offset!==0,'Choose a valid axis and nonzero spacing.');
  }
  if(m.type==='smooth') range('iterations',1,20,true);
  if(['shrinkwrap','smooth'].includes(m.type)) range('strength',0,1);
  if(m.type==='decimate') range('ratio',.01,1);
  if(m.type==='boolean') check(['add','subtract','intersect'].includes(m.operation),'Invalid Boolean operation.');
  if(['boolean','shrinkwrap'].includes(m.type)) {
    const {positions:p,indices:i}=m.target??{};
    check(Array.isArray(p)&&Array.isArray(i)&&p.length<=90000&&i.length<=90000&&p.every(Number.isFinite)
      && i.every(Number.isInteger),'Choose a static target up to 30,000 triangles and vertices.');
    const uv=m.target.uv;
    check(uv==null || (Array.isArray(uv) && uv.length===p.length/3*2 && uv.every(Number.isFinite)),'Invalid target UV data.');
    buildMeshTopology(p,i);
  }
}

function output(p,i,u) {
  return {positions:new Float32Array(p),indices:new Uint32Array(i),...(u?{uv:new Float32Array(u)}:{})};
}
function subdivide(mesh) {
  const p=Array.from(mesh.positions),uv=mesh.uv && Array.from(mesh.uv),indices=[];
  const t=buildMeshTopology(p,mesh.indices);
  budget(t.vertexCount+t.edges.length,t.faceCount*4);
  for(const {a,b} of t.edges) {
    for(let i=0;i<3;i++) p.push((p[3*a+i]+p[3*b+i])/2);
    if(uv) for(let i=0;i<2;i++) uv.push((uv[2*a+i]+uv[2*b+i])/2);
  }
  t.faces.forEach(([a,b,c],i)=>{
    const [x,y,z]=t.faceEdges[i].map(e=>e+t.vertexCount);
    indices.push(a,x,z,x,b,y,z,y,c,x,y,z);
  });
  return output(p,indices,uv);
}

function array(mesh,m) {
  const n=mesh.positions.length/3,axis='xyz'.indexOf(m.axis);
  budget(n*m.count,mesh.indices.length*m.count/3);
  const p=[],indices=[],uv=mesh.uv && [];
  for(let k=0;k<m.count;k++) {
    mesh.positions.forEach((x,i)=>p.push(i%3===axis?x+k*m.offset:x));
    for(const id of mesh.indices) indices.push(id+k*n);
    if(uv) for(const x of mesh.uv) uv.push(x);
  }
  return output(p,indices,uv);
}

// Share geometric adjacency across duplicated UV vertices without welding their UVs.
function adjacency(mesh) {
  const points=[],byPosition=new Map(),ids=[];
  for(let i=0;i<mesh.positions.length;i+=3) {
    const p=new Vector3().fromArray(mesh.positions,i),key=p.toArray().join(',');
    if(!byPosition.has(key)) { byPosition.set(key,points.length); points.push(p); }
    ids.push(byPosition.get(key));
  }
  const topology=buildMeshTopology(mesh.positions,mesh.indices);
  return {points,ids,topology};
}

function smooth(mesh,m) {
  const {points,ids,topology}=adjacency(mesh);
  const neighbors=points.map(()=>new Set());
  for(const {a,b} of topology.edges) {
    neighbors[ids[a]].add(ids[b]);
    neighbors[ids[b]].add(ids[a]);
  }
  let current=points;
  for(let pass=0;pass<m.iterations;pass++) {
    current=current.map((p,i)=>{
      const n=neighbors[i],avg=new Vector3();
      for(const j of n) avg.add(current[j]);
      return n.size?p.clone().lerp(avg.divideScalar(n.size),m.strength):p;
    });
  }
  return output(ids.flatMap(i=>current[i].toArray()),mesh.indices,mesh.uv);
}

function solidify(mesh,m) {
  const {points,ids,topology:t}=adjacency(mesh);
  const normals=points.map(()=>new Vector3()),edges=new Map(),n=t.vertexCount;
  const indices=Array.from(mesh.indices);
  for(const f of t.faces) {
    const [a,b,c]=f.map(i=>points[ids[i]]);
    const normal=b.clone().sub(a).cross(c.clone().sub(a));
    for(let j=0;j<3;j++) {
      const x=f[j],y=f[(j+1)%3],u=ids[x],v=ids[y];
      normals[u].add(normal);
      const key=Math.min(u,v)+':'+Math.max(u,v);
      if(edges.has(key)) {
        const old=edges.get(key);
        check(old && ids[old[0]]===v,'Repair normals and non-manifold edges before solidifying.');
        edges.set(key,null);
      } else edges.set(key,[x,y]);
    }
    indices.push(f[0]+n,f[2]+n,f[1]+n);
  }
  for(const edge of edges.values()) if(edge) {
    const [a,b]=edge;
    indices.push(b,a,a+n,b,a+n,b+n);
  }
  budget(2*n,indices.length/3);
  const p=Array.from(mesh.positions);
  for(const i of ids) {
    check(normals[i].lengthSq()>0,'Cannot offset an undefined normal.');
    p.push(...points[i].clone().addScaledVector(normals[i].normalize(),-m.thickness).toArray());
  }
  return output(p,indices,mesh.uv && [...mesh.uv,...mesh.uv]);
}

function shrinkwrap(mesh,m) {
  const {positions,indices}=m.target;
  check(mesh.positions.length/3*indices.length/3<=4000000,'Reduce source or target resolution for Shrinkwrap.');
  const triangles=[];
  const vertex=i=>new Vector3().fromArray(positions,indices[i]*3);
  for(let i=0;i<indices.length;i+=3) triangles.push(new Triangle(vertex(i),vertex(i+1),vertex(i+2)));
  const p=mesh.positions.slice(),point=new Vector3(),nearest=new Vector3(),temp=new Vector3();
  for(let i=0;i<p.length;i+=3) {
    point.fromArray(p,i);
    let best=Infinity;
    for(const tri of triangles) {
      const d=tri.closestPointToPoint(point,temp).distanceToSquared(point);
      if(d<best) { best=d; nearest.copy(temp); }
    }
    point.lerp(nearest,m.strength).toArray(p,i);
  }
  return {...mesh,positions:p};
}

function decimate(mesh,m) {
  if(m.ratio===1) return mesh;
  const target=3*Math.max(1,Math.round(mesh.indices.length*m.ratio/3));
  const args=[mesh.indices,mesh.positions,3];
  const [indices]=mesh.uv?
    MeshoptSimplifier.simplifyWithAttributes(...args,mesh.uv,2,[1,1],null,target,1):
    MeshoptSimplifier.simplify(...args,target,1);
  check(indices.length>0,'Decimation removed every face. Increase the ratio.');
  const p=[],uv=mesh.uv && [],map=new Map();
  for(let i=0;i<indices.length;i++) {
    const id=indices[i];
    if(!map.has(id)) {
      map.set(id,p.length/3);
      p.push(...mesh.positions.subarray(id*3,id*3+3));
      if(uv) uv.push(mesh.uv[id*2],mesh.uv[id*2+1]);
    }
    indices[i]=map.get(id);
  }
  return output(p,indices,uv);
}

function boolean(mesh,m) {
  check(solids,'Boolean engine unavailable.');
  check(mesh.indices.length<=90000,'Boolean supports up to 30,000 triangles per input.');
  const owned=[];
  function body(data) {
    const stride=mesh.uv?5:3;
    const props=new Float32Array(data.positions.length/3*stride);
    data.positions.forEach((x,i)=>{props[Math.floor(i/3)*stride+i%3]=x;});
    if(data.uv && mesh.uv) data.uv.forEach((x,i)=>{props[Math.floor(i/2)*stride+3+i%2]=x;});
    const input=new solids.Mesh({numProp:stride,vertProperties:props,triVerts:new Uint32Array(data.indices)});
    const solid=new solids.Manifold(input.merge());
    owned.push(solid);
    return solid;
  }
  try {
    const a=body(mesh),b=body(m.target);
    const result=a[m.operation](b);
    owned.push(result);
    check(result.numTri()>0,'Boolean produced an empty mesh.');
    budget(0,result.numTri());
    const data=result.getMesh(),p=[],uv=mesh.uv && [];
    for(let i=0;i<data.vertProperties.length;i+=data.numProp) {
      p.push(...data.vertProperties.subarray(i,i+3));
      if(uv) uv.push(data.vertProperties[i+3],data.vertProperties[i+4]);
    }
    return output(p,data.triVerts,uv);
  } catch(error) {
    throw Error('Boolean requires closed, consistently oriented solids. '+error.message);
  } finally { for(const item of owned) item.delete(); }
}

export function advanced(mesh,m) {
  if(m.type==='subdivision') {
    for(let i=0;i<m.levels;i++) mesh=subdivide(mesh);
    return mesh;
  }
  const result=m.type in deformDefaults?deform(mesh,m,{adjacency,output,budget}):{solidify,array,boolean,shrinkwrap,decimate,smooth}[m.type](mesh,m);
  const {positions:p,indices:t}=result;
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  for(let i=0;i<t.length;i+=3) {
    a.fromArray(p,t[i]*3);
    b.fromArray(p,t[i+1]*3);
    c.fromArray(p,t[i+2]*3);
    check(b.sub(a).cross(c.sub(a)).lengthSq()>0,'Modifier would collapse a triangle. Reduce the strength or offset.');
  }
  return result;
}
