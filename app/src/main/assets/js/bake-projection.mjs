import {Vector3,Ray,Matrix3,Triangle} from '../vendor/three/build/three.module.js';
import {overlaps} from './uv.mjs';
import {fieldBinding} from './surface-fields.mjs';

const vec=()=>new Vector3();
const vertex=(g,i)=>g.index?g.index.getX(i):i;
const count=g=>g.index?.count??g.attributes.position.count;
const point=(mesh,i)=>vec().fromBufferAttribute(mesh.geometry.attributes.position,vertex(mesh.geometry,i)).applyMatrix4(mesh.matrixWorld);
const mix=([a,b,c],w)=>vec().addScaledVector(a,w.x).addScaledVector(b,w.y).addScaledVector(c,w.z);
const byte=n=>Math.round(Math.max(0,Math.min(n,1))*255);

export function cageSnapshot(mesh){
  const n=count(mesh.geometry);
  if(!n||n%3||n>90000)throw Error('Use a matching cage of up to 30,000 triangles.');
  mesh.updateWorldMatrix(true,false);
  const coords=new Float32Array(n*3);
  for(let i=0;i<n;i++)point(mesh,i).toArray(coords,3*i);
  if(!coords.every(Number.isFinite))throw Error('Invalid cage positions.');
  return {coords,faces:n/3};
}

// Use the existing frozen high-resolution tree. Reject back-facing hits on
// the entry pass, then look for the opposing surface on the thickness pass.
function intersect(root,ray,max,exit=false){
  const tmp=vec(),best=vec();
  let face;
  function visit(node){
    if(node.box.distanceToPoint(ray.origin)>max||!ray.intersectsBox(node.box))return;
    if(!node.faces){visit(node.left);visit(node.right);return;}
    for(const f of node.faces){
      const {a,b,c}=f.tri;
      if(!ray.intersectTriangle(a,exit?c:b,exit?b:c,true,tmp))continue;
      const d=tmp.distanceTo(ray.origin);
      if(d<=max){max=d;face=f;best.copy(tmp);}
    }
  }
  visit(root);
  return face?{face,hit:best,distance:max}:null;
}

function sample(source,start,dir,front,back,frame,mode){
  const ray=new Ray(start.clone().addScaledVector(dir,front),dir.clone().negate());
  const hit=intersect(source.root,ray,front+back);
  if(!hit)return;
  const {span,root}=source;
  if(mode==='position'){
    const {min,max}=root.box;
    return ['x','y','z'].map(k=>max[k]===min[k]?128:byte((hit.hit[k]-min[k])/(max[k]-min[k])));
  }
  if(mode==='height'){
    const delta=front-hit.distance;
    const depth=Math.abs(delta)<span*1e-8?0:delta;
    return Array(3).fill(byte(.5+.5*depth/frame.heightScale));
  }
  const normal=mix(hit.face.normals,hit.face.tri.getBarycoord(hit.hit,vec())).normalize();
  if(!normal.lengthSq())return;
  if(mode==='thickness'){
    ray.direction.copy(normal).negate();
    const epsilon=span*1e-6;
    ray.origin.copy(hit.hit).addScaledVector(ray.direction,epsilon);
    const exit=intersect(root,ray,span,true);
    if(!exit)return;
    return Array(3).fill(byte((exit.distance+epsilon)/span));
  }
  const {du,dv,n}=frame;
  const t=du.clone().addScaledVector(n,-du.dot(n)).normalize();
  const b=vec().crossVectors(n,t);
  if(b.dot(dv)<0)b.negate();
  return [t,b,n].map(axis=>byte(.5+.5*normal.dot(axis)));
}

// Never let outer padding hide a missed projection. Each pass can extend
// a valid sample by one texel. Separate repair and border state stay auditable.
function extend(pixels,state,size,passes,dst,check){
  if(!passes)return 0;
  const prior=state.slice();
  let total=0;
  for(let pass=0;pass<passes;pass++){
    check();
    prior.set(state);
    let changed=0;
    for(let i=0;i<state.length;i++){
      if(prior[i]!==dst)continue;
      const x=i%size;
      const j=x&&prior[i-1]===2?i-1:x+1<size&&prior[i+1]===2?i+1:
        prior[i-size]===2?i-size:prior[i+size]===2?i+size:-1;
      if(j<0)continue;
      pixels.copyWithin(i*4,j*4,j*4+4);
      state[i]=2;
      changed++;
    }
    total+=changed;
    if(!changed)break;
  }
  return total;
}

function setup(mesh,size,cage){
  const g=mesh.geometry,n=count(g),uv=g.attributes.uv;
  if(!uv||!n||n%3||n>90000)throw Error('Unwrap a target of up to 30,000 triangles.');
  if(cage&&cage.coords?.length!==3*n)throw Error('Cage topology must match the target triangle order.');
  const raw=new Float32Array(n*2);
  for(let i=0;i<n;i++){
    raw[2*i]=uv.getX(vertex(g,i));
    raw[2*i+1]=uv.getY(vertex(g,i));
  }
  if(!raw.every(v=>v>=0&&v<=1)||overlaps(raw))throw Error('Resolve UV overlaps and use a single tile.');
  const nm=new Matrix3().getNormalMatrix(mesh.matrixWorld);
  return function triangle(i){
    const points=[i,i+1,i+2].map(j=>point(mesh,j));
    const coords=[i,i+1,i+2].map(j=>vec().set(raw[2*j]*size,raw[2*j+1]*size,0));
    const [a,b,c]=coords,ab=b.clone().sub(a),ac=c.clone().sub(a);
    const e=points[1].clone().sub(points[0]),f=points[2].clone().sub(points[0]);
    const det=ab.x*ac.y-ab.y*ac.x;
    const normal=vec().crossVectors(e,f).normalize();
    if(!normal.lengthSq()||!det)throw Error('Collapsed UV or surface triangle '+(1+i/3)+'.');
    const normals=[i,i+1,i+2].map(j=>g.attributes.normal?
      vec().fromBufferAttribute(g.attributes.normal,vertex(g,j)).applyNormalMatrix(nm):normal);
    const du=vec().addScaledVector(e,ac.y).addScaledVector(f,-ab.y).multiplyScalar(1/det);
    const dv=vec().addScaledVector(f,ab.x).addScaledVector(e,-ac.x).multiplyScalar(1/det);
    const hull=cage&&[i,i+1,i+2].map(j=>vec().fromArray(cage.coords,3*j));
    if(hull&&new Triangle(...hull).getNormal(vec()).dot(normal)<=0)
      throw Error('Flipped cage. Check topology and triangle order.');
    return {points,coords,normals,du,dv,hull,tri:new Triangle(...coords)};
  };
}

export async function projectBake(source,mesh,size,mode,options={},progress=()=>{}){
  const {cage,front=.1,back=.1,padding=2,repair=0,signal,supersample=false}=options;
  if(!['ray-normal','thickness','position','height'].includes(mode))throw Error('Unsupported projection map.');
  if(!Number.isInteger(size)||size<1||size>1024||(supersample&&size>512))throw Error('Use up to 1024 px, or 512 px at four samples.');
  if(![front,back].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||front===0)
    throw Error('Front and back distances must fit within one source diagonal.');
  if(!Number.isInteger(padding)||padding<0||padding>16||!Number.isInteger(repair)||repair<0||repair>2)
    throw Error('Use 0–16 px of padding and 0–2 px repair.');
  const binding=fieldBinding(mesh);
  const check=()=>{
    signal?.throwIfAborted();
    if(!binding.valid())throw Error('Mesh changed during projection.');
  };
  check();
  const triangle=setup(mesh,size,cage);
  const n=count(mesh.geometry),span=source.span;
  const pixels=new Uint8ClampedArray(size*size*4),state=new Uint8Array(size*size);
  const sums=supersample?new Uint16Array(size*size*3):null;
  const stats={hits:0,misses:0,skew:0,repaired:0,padded:0};
  const offsets=supersample?[[.25,.25],[.75,.25],[.25,.75],[.75,.75]]:[[.5,.5]];
  let work=0,last=performance.now();
  progress(0);check();
  for(let i=0;i<n;i+=3){
    const {points,coords,normals,du,dv,hull,tri}=triangle(i);
    const xs=coords.map(p=>p.x),ys=coords.map(p=>p.y);
    const endX=Math.ceil(Math.max(...xs)),endY=Math.ceil(Math.max(...ys));
    for(let y=Math.floor(Math.min(...ys));y<endY;y++)for(let x=Math.floor(Math.min(...xs));x<endX;x++){
      work+=offsets.length;
      if(work>8000000)throw Error('Projection sample limit reached. Reduce the resolution.');
      if(work%128===0&&performance.now()-last>16){
        progress(i/n);
        await new Promise(resolve=>setTimeout(resolve,0));
        check();last=performance.now();
      }
      const k=y*size+x;
      if(state[k]===(supersample?15:1))continue;
      for(let j=0;j<offsets.length;j++){
        if(state[k]&(1<<j))continue;
        const [u,v]=offsets[j];
        const w=tri.getBarycoord(vec().set(x+u,y+v,0),vec());
        if(!w||Math.min(w.x,w.y,w.z)<-1e-7)continue;
        state[k]|=1<<j;
        const p=mix(points,w),normal=mix(normals,w).normalize();
        let dir=normal,d=front*span;
        if(hull){
          dir=mix(hull,w).sub(p);
          d=dir.length();
          const cosine=dir.normalize().dot(normal);
          if(!(cosine>0))throw Error('Inward cage or cage inside the target.');
          if(cosine<.5||d>span)throw Error('Excessive cage skew or distance. Refit the cage.');
          if(cosine<.866)stats.skew++;
        }
        const rgb=sample(source,p,dir,d,back*span,{n:normal,du,dv,heightScale:cage?span:Math.max(d,back*span)},mode);
        if(!rgb)continue;
        if(sums)for(let c=0;c<3;c++)sums[k*3+c]+=rgb[c];
        else pixels.set(rgb,k*4);
        pixels[k*4+3]++;
      }
    }
  }
  // A texel may straddle multiple faces. Keep a sample ownership mask so
  // shared diagonal samples are neither lost nor counted twice.
  for(let k=0;k<state.length;k++){
    if(!state[k])continue;
    const count=pixels[4*k+3];
    if(!count){state[k]=1;stats.misses++;continue;}
    if(sums){
      const offset=k*3;
      const scale=mode==='ray-normal'?127.5*count:0;
      const r=sums[offset]-scale,g=sums[offset+1]-scale,b=sums[offset+2]-scale;
      const divisor=scale?(Math.hypot(r,g,b)/127.5||count):count;
      const bias=scale?127.5:0;
      pixels[k*4]=Math.round(bias+r/divisor);
      pixels[k*4+1]=Math.round(bias+g/divisor);
      pixels[k*4+2]=Math.round(bias+b/divisor);
    }
    pixels[k*4+3]=255;
    state[k]=2;
    stats.hits++;
  }
  if(!stats.hits||stats.misses*9>stats.hits)
    throw Error(stats.misses+' missed pixels. '+(mode==='thickness'?'Use a closed source with exit surfaces.':'Align the meshes or adjust the cage.'));
  stats.repaired=extend(pixels,state,size,repair,1,check);
  stats.padded=extend(pixels,state,size,padding,0,check);
  progress(1);check();
  return {pixels,stats,size};
}
