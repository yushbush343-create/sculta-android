import {Box3,Ray,Vector3} from '../vendor/three/build/three.module.js';
import {inspect} from './retopo.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';

// Transfer only owned copies. Keep the source index width when possible.
export function captureGuidedGeometry(geometry){
  const position=geometry.attributes.position,index=geometry.index?.array;
  const packed=!position.isInterleavedBufferAttribute&&!position.normalized&&
    position.itemSize===3&&position.array instanceof Float32Array;
  const positions=packed?position.array.slice():new Float32Array(position.count*3);
  if(!packed)for(let i=0;i<position.count;i++){
    positions[3*i]=position.getX(i);positions[3*i+1]=position.getY(i);positions[3*i+2]=position.getZ(i);
  }
  const indices=!index?null:index instanceof Uint16Array||index instanceof Uint32Array?index.slice():Uint32Array.from(index);
  return {positions,indices};
}

export function paintBand(previous,axis,t,step) {
  const weights=previous?.axis===axis?[...previous.weights]:Array(8).fill(0);
  const i=Math.max(0,Math.min(7,Math.floor(t*8)));
  weights[i]=Math.max(0,Math.min(3,weights[i]+step));
  return {axis,weights};
}

// Invert the cumulative density to distribute a fixed number of loops.
function spacing(weights,t) {
  let remaining=t*weights.reduce((sum,w)=>sum+1+w,0);
  for(let i=0;i<weights.length;i++){
    if(remaining<=1+weights[i]) return (i+remaining/(1+weights[i]))/weights.length;
    remaining-=1+weights[i];
  }
  return 1;
}

// A finite set of rays can miss a hole. Audit a temporary welded source;
// UV/normal seams do not warrant editing or replacing the original mesh.
export function auditClosedSource(position,index,total,center,extent,{ignoreExactCoincidentCorners=false}={}){
  if(total<12||total%3)throw Error('Guided quads require a closed triangular source.');
  const welded=[],indices=new Uint32Array(total),vertices=new Map(),remap=new Map();
  const origin=center.toArray();
  for(let i=0;i<total;i++){
    const source=index?index.getX(i):i;
    if(!Number.isInteger(source)||source<0||source>=position.count)throw Error('Invalid source triangle index.');
    let id=remap.get(source);
    if(id===undefined){
      const p=[position.getX(source),position.getY(source),position.getZ(source)].map((v,k)=>(v-origin[k])/extent);
      if(!p.every(Number.isFinite))throw Error('Invalid source vertex.');
      // Scale-relative weld for imported chart seams and roundoff at sphere poles.
      const key=p.map(v=>Math.round(v*1e7)).join(',');
      id=vertices.get(key);
      if(id===undefined){id=welded.length/3;vertices.set(key,id);welded.push(...p);}
      remap.set(source,id);
    }
    indices[i]=id;
  }
  let sampled=indices;
  if(ignoreExactCoincidentCorners){
    const kept=[],same=(a,b)=>position.getX(a)===position.getX(b)&&
      position.getY(a)===position.getY(b)&&position.getZ(a)===position.getZ(b);
    for(let i=0;i<total;i+=3){
      const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
      // Ignore only exact coincidences between distinct source corners.
      if(a!==b&&b!==c&&a!==c&&(same(a,b)||same(b,c)||same(c,a)))continue;
      kept.push(indices[i],indices[i+1],indices[i+2]);
    }
    if(kept.length!==total)sampled=Uint32Array.from(kept);
    if(sampled.length<12)throw Error('Voxel quads need at least four noncollapsed source triangles.');
  }
  const positions=Float32Array.from(welded);
  const {boundaryCount,twin}=buildSculptConnectivity(positions,sampled);
  if(boundaryCount)throw Error('Guided quads need a closed source without boundary edges.');
  const count=sampled.length/3,visited=new Uint8Array(count);
  const queue=[0];visited[0]=1;
  for(let i=0;i<queue.length;i++)for(let k=0;k<3;k++){
    const face=Math.floor(twin[queue[i]*3+k]/3);
    if(!visited[face]){visited[face]=1;queue.push(face);}
  }
  if(queue.length!==count)throw Error('Guided quads need a single connected source volume.');
  return {positions,indices:sampled,euler:new Set(sampled).size-count/2};
}

function triangleBoundsTree(position,index,total){
  const entries=[],points=new Map();
  function point(i){
    const n=index?index.getX(i):i;
    if(!points.has(n))points.set(n,new Vector3().fromBufferAttribute(position,n));
    return points.get(n);
  }
  for(let i=0;i<total;i+=3){
    const a=point(i),b=point(i+1),c=point(i+2);
    entries.push({a,b,c,mid:a.clone().add(b).add(c).multiplyScalar(1/3)});
  }
  function build(faces){
    const box=new Box3();
    for(const {a,b,c} of faces)box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    if(faces.length<=8)return {box,faces};
    const size=box.getSize(new Vector3());
    const axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
    faces.sort((a,b)=>a.mid[axis]-b.mid[axis]);
    const middle=faces.length>>1;
    return {box,left:build(faces.slice(0,middle)),right:build(faces.slice(middle))};
  }
  return build(entries);
}

export function generate(geometry,axis,bands=paintBand(null,axis,0,0),resolution=4,{onMetrics}={}) {
  const cage={points:[],edges:[],faces:[],bands};
  inspect(cage);
  if(axis!==bands.axis) throw Error('Clear density before changing axis.');
  const {index,attributes:{position}}=geometry;
  const total=index?.count??position.count;
  if(total>90000) throw Error('Use a source with at most 30,000 triangles.');
  geometry.computeBoundingBox();
  const box=geometry.boundingBox, size=box.getSize(new Vector3()).toArray();
  if(Math.min(...size)<=0) throw Error('Choose a closed volume.');
  const center=box.getCenter(new Vector3());
  const ray=new Ray(center),hit=new Vector3();
  if(![2,4,6].includes(resolution)) throw Error('Choose 40, 160 or 360 quads.');
  auditClosedSource(position,index,total,center,Math.max(...size));
  const source=triangleBoundsTree(position,index,total),hitTolerance=1e-5*Math.max(...size);
  let triangleTests=0;
  const steps=Array(3).fill(resolution), ids=new Map();
  steps[axis]=resolution*2;
  // Share integer grid keys at seams before projecting the six panels.
  function vertex(grid) {
    const key=grid.join(',');
    if(ids.has(key)) return ids.get(key);
    ray.direction.fromArray(grid.map((v,i)=>{
      const t=v/steps[i];
      return ((i===axis?spacing(bands.weights,t):t)-0.5)*size[i];
    })).normalize();
    let distance;
    // Retry exact seam hits that round outside both neighboring triangles.
    for(let attempt=0;attempt<2 && distance===undefined;attempt++){
      if(attempt) ray.direction.add(new Vector3(1e-8,-2e-8,3e-8)).normalize();
      const stack=[source];
      while(stack.length){
        const node=stack.pop();
        if(!ray.intersectsBox(node.box))continue;
        if(!node.faces){stack.push(node.right,node.left);continue;}
        for(const {a,b,c} of node.faces){
          if(++triangleTests>5000000)throw Error('Too many projection contacts. Simplify the source or use fewer quads.');
          if(!ray.intersectTriangle(a,b,c,false,hit))continue;
          const d=hit.distanceTo(center);
          if(distance!==undefined&&Math.abs(distance-d)>hitTolerance)
            throw Error('Multiple surfaces along a ray. Isolate a convex part.');
          distance=d;
        }
      }
    }
    if(!distance) throw Error('Projection missed. Use a closed, center-visible mesh.');
    const id=cage.points.push(ray.at(distance,hit).toArray())-1;
    ids.set(key,id);
    return id;
  }
  for(let normal=0;normal<3;normal++){
    const u=(normal+1)%3,v=(normal+2)%3;
    for(const side of [0,1]){
      function point(x,y){
        const grid=[];
        grid[normal]=side*steps[normal];
        grid[u]=x;
        grid[v]=y;
        return vertex(grid);
      }
      for(let x=0;x<steps[u];x++) for(let y=0;y<steps[v];y++){
        const f=[point(x,y),point(x+1,y),point(x+1,y+1),point(x,y+1)];
        cage.faces.push(side?f:f.reverse());
      }
    }
  }
  inspect(cage);
  onMetrics?.({triangleTests,sourceTriangles:total/3,projectionRays:ids.size});
  return cage;
}

// Two rigid transforms blended across the central half of the source.
export function bend(cage,geometry,axis,options={}) {
  return simulate(cage,geometry,axis,options,inspect(cage).lines);
}

export function scanStress(cage,geometry,axis){
  const {lines}=inspect(cage);
  let best;
  for(const mode of ['bend','twist'])for(let degrees=5;degrees<=120;degrees+=5){
    const {peak}=simulate(cage,geometry,axis,{mode,degrees},lines);
    if(!best||peak>best.peak)best={mode,degrees,peak};
  }
  return best;
}

function simulate(cage,geometry,axis,{mode='bend',degrees=60},lines) {
  if(![0,1,2].includes(axis)||!['bend','twist'].includes(mode))throw Error('Invalid retopology stress preview mode or axis.');
  if(!Number.isFinite(degrees)||degrees<0||degrees>120)throw Error('Choose a stress angle from 0° to 120°.');
  if(degrees===0)return {peak:0,hot:[],points:cage.points.map(p=>p.slice())};
  if(!geometry.boundingBox) geometry.computeBoundingBox();
  const box=geometry.boundingBox,center=box.getCenter(new Vector3());
  const span=box.getSize(new Vector3()).getComponent(axis)||1;
  const hinge=new Vector3().setComponent(mode==='twist'?axis:(axis+1)%3,1),angle=Math.PI*degrees/180;
  const original=cage.points.map(p=>new Vector3(...p).sub(center));
  const bent=original.map(p=>{
    const weight=Math.min(1,Math.max(0,0.5+2*p.getComponent(axis)/span));
    return mode==='twist'?p.clone().applyAxisAngle(hinge,angle*weight):p.clone().lerp(p.clone().applyAxisAngle(hinge,angle),weight);
  });
  let peak=0;
  const hot=lines.filter(([i,j])=>{
    const strain=Math.abs(bent[i].distanceTo(bent[j])/original[i].distanceTo(original[j])-1);
    peak=Math.max(peak,strain);
    return strain>0.2;
  });
  return {peak,hot,points:bent.map(p=>p.add(center).toArray())};
}
