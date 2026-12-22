import {Matrix3,Vector3} from '../vendor/three/build/three.module.js';
import {capture,bake} from './bake.mjs';
import {overlaps} from './uv.mjs';

// Keep the derived fields local to one open graph. No vertex buffers, source
// references or bake data are serialized in reusable presets.
export function fieldBinding(mesh){
  mesh.updateWorldMatrix(true,false);
  const geometry=mesh.geometry,world=mesh.matrixWorld.clone();
  const buffers=()=>[geometry.index,geometry.attributes.position,geometry.attributes.normal,geometry.attributes.uv];
  const original=buffers(),versions=original.map(b=>b?.version);
  return {valid(){
    mesh.updateWorldMatrix(true,false);
    return geometry===mesh.geometry&&world.equals(mesh.matrixWorld)&&
      buffers().every((b,i)=>b===original[i]&&b?.version===versions[i]);
  }};
}

// Interpolate the world-space normal before taking its Y component. This
// distinguishes upward dust from occlusion even on a flat, unoccluded panel.
function slope(mesh,uv,size,result){
  const {index,attributes:{normal}}=mesh.geometry;
  if(!normal)throw Error('Recalculate normals before using smart materials.');
  const matrix=new Matrix3().getNormalMatrix(mesh.matrixWorld);
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3();
  const read=(v,i)=>v.fromBufferAttribute(normal,index?index.getX(i):i).applyNormalMatrix(matrix);
  let work=0;
  for(let i=0;i<uv.length;i+=6){
    const ax=uv[i]*size,ay=uv[i+1]*size;
    const bx=uv[i+2]*size,by=uv[i+3]*size,cx=uv[i+4]*size,cy=uv[i+5]*size;
    const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if(Math.abs(det)<1e-9)continue;
    read(a,i/2);read(b,i/2+1);read(c,i/2+2);
    for(let y=Math.floor(Math.min(ay,by,cy));y<Math.max(ay,by,cy);y++){
      for(let x=Math.floor(Math.min(ax,bx,cx));x<Math.max(ax,bx,cx);x++){
        if(++work>8000000)throw Error('Repack or simplify the UVs.');
        const u=((x+.5-ax)*(cy-ay)-(y+.5-ay)*(cx-ax))/det;
        const v=((bx-ax)*(y+.5-ay)-(by-ay)*(x+.5-ax))/det;
        if(Math.min(1-u-v,u,v)<-1e-7)continue;
        n.copy(a).multiplyScalar(1-u-v).addScaledVector(b,u).addScaledVector(c,v).normalize();
        const p=(y*size+x)*4;
        result[p+2]=Math.round((n.y+1)*127.5);
        result[p+3]=255;
      }
    }
  }
  // Match the two-texel guard band of the existing bake paths.
  for(let pass=0;pass<2;pass++){
    const before=result.slice();
    for(let i=0;i<size*size;i++){
      if(before[i*4+3])continue;
      const x=i%size;
      const j=x&&before[(i-1)*4+3]?i-1:x<size-1&&before[(i+1)*4+3]?i+1:
        before[(i-size)*4+3]?i-size:i+size;
      if(before[j*4+3]){result[i*4+2]=before[j*4+2];result[i*4+3]=255;}
    }
  }
}

export async function geometryMaps(mesh,size,signal,progress=()=>{}){
  if(![64,128,256].includes(size))throw Error('Use a field resolution of 64, 128 or 256.');
  const binding=fieldBinding(mesh);
  function check(fraction){
    signal?.throwIfAborted();
    if(!binding.valid())throw Error('Mesh or transform changed. Reopen the graph.');
    progress(fraction);
  }
  check(0);
  const {index,attributes:{position,uv}}=mesh.geometry;
  const count=index?.count??position.count;
  if(!uv||!count||count>90000||count%3)throw Error('Unwrap a static mesh of at most 30k triangles.');
  const corners=new Float32Array(count*2);
  for(let i=0;i<count;i++){
    const j=index?index.getX(i):i;
    corners[i*2]=uv.getX(j);
    corners[i*2+1]=uv.getY(j);
  }
  if(!corners.every(v=>v>=0&&v<=1)||overlaps(corners))throw Error('Resolve UV overlap and keep UVs in the first tile.');
  const source=capture(mesh);
  const curve=await bake(source,mesh,size,'curvature',f=>check(f*.5));
  check(.5);
  const light=await bake(source,mesh,size,'ao',f=>check(.5+f*.5));
  check(.98);
  // Curvature already includes padding. Rebuild coverage from the slope raster.
  for(let i=3;i<curve.length;i+=4)curve[i]=0;
  slope(mesh,corners,size,curve);
  for(let i=0;i<curve.length;i+=4){
    if(!curve[i+3]){curve[i+1]=255;curve[i+2]=128;}
    else curve[i+1]=light[i];
  }
  check(1);
  return curve;
}
