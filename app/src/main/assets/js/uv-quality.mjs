// Static, indexed meshes. All corner arrays use the same order as unwrap/installUV.
import {Vector3} from '../vendor/three/build/three.module.js';
import {edgeId,pack,overlaps} from './uv.mjs';

const point=(g,i)=>new Vector3().fromBufferAttribute(g.attributes.position,g.index.getX(i));
function axes(g,f){
  const a=point(g,3*f);
  return [point(g,3*f+1).sub(a),point(g,3*f+2).sub(a)];
}

export function sharpSeams(g,degrees,manual=[]){
  if(!Number.isFinite(degrees)||degrees<1||degrees>180)throw Error('Seam angle must be 1–180°.');
  const limit=Math.cos(degrees*Math.PI/180),cuts=new Set(manual),edges=new Map();
  for(let f=0;f<g.index.count/3;f++){
    const [a,b]=axes(g,f),normal=a.cross(b).normalize();
    if(!normal.lengthSq())throw Error('Collapsed triangle at face '+(f+1));
    for(let e=0;e<3;e++){
      const id=edgeId(g,f,e),prior=edges.get(id);
      if(prior===undefined) edges.set(id,normal);
      else {
        if(!prior||prior.dot(normal)<=limit+1e-12)cuts.add(id);
        edges.set(id,null); // Never weld through a non-manifold edge.
      }
    }
  }
  if(cuts.size>90000)throw Error('Too many seams for a project.');
  return [...cuts];
}

// Surface metric of a UV triangle, J^T J where J maps texture steps to 3D.
// The singular value ratio separates stretch from uniform scale and mirroring.
function metric(g,uv,faces){
  let xx=0,xy=0,yy=0,area=0,surface=0,worst=1,sum=0;
  for(const f of faces){
    const i=f*6,[a,b]=axes(g,f);
    const u=uv[i+2]-uv[i],v=uv[i+3]-uv[i+1],s=uv[i+4]-uv[i],t=uv[i+5]-uv[i+1];
    const det=u*t-v*s,weight=new Vector3().crossVectors(a,b).length();
    if(!(weight>0&&Math.abs(det)>0))throw Error('Collapsed triangle at face '+(f+1)+'. Unwrap first.');
    const x=a.clone().multiplyScalar(t).addScaledVector(b,-v).divideScalar(det);
    const y=b.multiplyScalar(u).addScaledVector(a,-s).divideScalar(det);
    const A=x.lengthSq(),B=x.dot(y),C=y.lengthSq();
    const ratio=(A+C+Math.hypot(A-C,2*B))*Math.abs(det)/(2*weight);
    if(!Number.isFinite(ratio)) throw Error('Invalid UV triangle.');
    xx+=A*weight; xy+=B*weight; yy+=C*weight;
    area+=Math.abs(det)/2; surface+=weight/2;
    worst=Math.max(worst,ratio); sum+=ratio*weight;
  }
  return {xx,xy,yy,area,surface,worst,sum};
}

export function uvReport(g,uv,charts,size){
  let coverage=0,stretch=1,minDensity=Infinity,maxDensity=0,padding=1;
  for(const faces of charts){
    const {area,surface,worst}=metric(g,uv,faces);
    coverage+=area;
    stretch=Math.max(stretch,worst);
    const density=size*Math.sqrt(area/surface);
    minDensity=Math.min(minDensity,density);
    maxDensity=Math.max(maxDensity,density);
  }
  for(const faces of charts)for(const f of faces)for(let i=f*6;i<f*6+6;i++)
    padding=Math.min(padding,uv[i],1-uv[i]);
  return {coverage,stretch,minDensity,maxDensity,padding:padding*size,overlaps:overlaps(uv)};
}

function transformChart(src,dst,faces,a,b,c,d){
  const origin=faces[0]*6;
  for(const f of faces)for(let i=6*f;i<6*f+6;i+=2){
    const x=src[i]-src[origin],y=src[i+1]-src[origin+1];
    dst[i]=a*x+b*y;
    dst[i+1]=c*x+d*y;
  }
}

// Estimate the best orientation from actual edges. Include zero and cap the
// search per island so a dense chart cannot trigger a quadratic scan.
function rotation(uv,faces){
  const angles=new Set([0]);
  for(const f of faces){
    for(let i=0;i<6;i+=2){
      const j=f*6+i,k=f*6+(i+2)%6;
      const angle=Math.atan2(uv[k+1]-uv[j+1],uv[k]-uv[j]);
      angles.add(Math.round(angle*1e7)/1e7);
    }
    if(angles.size>=12)break;
  }
  let best=Infinity,angle=0,wide=false;
  for(const theta of angles){
    const a=Math.cos(theta),b=Math.sin(theta);
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const f of faces)for(let i=6*f;i<6*f+6;i+=2){
      const x=a*uv[i]+b*uv[i+1],y=-b*uv[i]+a*uv[i+1];
      minX=Math.min(minX,x); minY=Math.min(minY,y);
      maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
    }
    const area=(maxX-minX)*(maxY-minY);
    if(area<best-1e-9*best||best===Infinity){
      best=area; angle=theta; wide=maxX-minX>maxY-minY;
    }
  }
  return wide?angle:angle+Math.PI/2;
}

export function correctUV(g,input,charts,size){
  const flat=new Float64Array(input),areas=[];
  // One positive-determinant affine correction per island retains every
  // shared edge and artist seam. Reject worse worst-case or mean stretch.
  for(const faces of charts){
    const m=metric(g,input,faces),a=Math.sqrt(m.xx),b=m.xy/a,c=Math.sqrt(m.yy-b*b);
    areas.push(m.surface);
    let area=m.area;
    if(c>0&&m.worst>1.000001){
      transformChart(input,flat,faces,a,b,0,c);
      const next=metric(g,flat,faces);
      if(next.worst<m.worst&&next.sum<m.sum) area=next.area;
      else transformChart(input,flat,faces,1,0,0,1);
    }
    const scale=Math.sqrt(m.surface/area);
    const x=flat[6*faces[0]],y=flat[6*faces[0]+1];
    for(const f of faces)for(let i=f*6;i<f*6+6;i+=2){
      flat[i]=(flat[i]-x)*scale; flat[i+1]=(flat[i+1]-y)*scale;
    }
  }
  const angles=charts.map(faces=>rotation(flat,faces));
  let best,coverage=-1;
  const rotated=flat.slice();
  // Tall and wide shelves can strand small charts beside a large one.
  // Also test both directions with smaller islands turned across the row.
  const largest=areas.reduce((a,b)=>Math.max(a,b),0);
  const policies=areas.some(area=>area<largest*.95)?[0,1,2,3,4]:[0,1,2];
  for(const option of policies){
    if(option)charts.forEach((faces,j)=>{
      const turn=(option%2===0)!==(option>2&&areas[j]<largest*.95);
      const theta=angles[j]+(turn?Math.PI/2:0);
      const a=Math.cos(theta),b=Math.sin(theta);
      transformChart(flat,rotated,faces,a,b,-b,a);
    });
    const layout=pack(rotated,charts,size);
    let total=0;
    for(let i=0;i<layout.length;i+=6)
      total+=Math.abs((layout[i+2]-layout[i])*(layout[i+5]-layout[i+1])-(layout[i+3]-layout[i+1])*(layout[i+4]-layout[i]));
    if(total>coverage){best=layout; coverage=total;}
  }
  const result=Float32Array.from(best);
  for(const faces of charts){
    if(metric(g,result,faces).worst>metric(g,input,faces).worst*1.0001)
      throw Error('UV precision loss. Use smaller mesh sections.');
  }
  if(overlaps(result))throw Error('Overlapping faces in a chart. Mark seams and unwrap first.');
  return result;
}
