import {SparseCapacityError} from "./sparse-sculpt-volume.mjs";

// Closed input: sign by the signed solid-angle sum (generalized winding).
// Reference: Jacobson, Kavan and Sorkine-Hornung, SIGGRAPH 2013.
function isInside(x,y,z,triangles){
 let total=0;
 for(let i=0;i<triangles.length;i+=9){
  const ux=triangles[i]-x,uy=triangles[i+1]-y,uz=triangles[i+2]-z;
  const vx=triangles[i+3]-x,vy=triangles[i+4]-y,vz=triangles[i+5]-z;
  const wx=triangles[i+6]-x,wy=triangles[i+7]-y,wz=triangles[i+8]-z;
  const u=Math.hypot(ux,uy,uz),v=Math.hypot(vx,vy,vz),w=Math.hypot(wx,wy,wz);
  const den=u*v*w+(ux*vx+uy*vy+uz*vz)*w+(vx*wx+vy*wy+vz*wz)*u+(wx*ux+wy*uy+wz*uz)*v;
  const det=ux*(vy*wz-vz*wy)+uy*(vz*wx-vx*wz)+uz*(vx*wy-vy*wx);
  total+=2*Math.atan2(det,den);
 }
 return Math.abs(total)>2*Math.PI;
}

export function signSparseBlock(block,triangles){
 const {origin:[x,y,z],side,values}=block;
 let windingEvaluations=0;
 for(let i=0;i<values.length;i++){
  const d=Math.abs(values[i]);
  if(d===0||Number.isNaN(d))continue;
  const px=x+i%side,py=y+Math.floor(i/side)%side,pz=z+Math.floor(i/(side*side));
  windingEvaluations+=triangles.length/9;
  values[i]=isInside(px,py,pz,triangles)?-d:d;
 }
 return {...block,windingEvaluations};
}

// One oriented crossing list per grid row. Near-surface and ambiguous rays
// fall back to solid-angle winding rather than guessing a side.
export function createScanlineSigner(triangles,maxWindingEvaluations){
 const shiftY=2**-17,shiftZ=shiftY*Math.SQRT2;
 const threshold=4*Math.hypot(shiftY,shiftZ),rows=new Map(),MAX_ROW_VISITS=500000;
 let visits=0,rayTriangleTests=0,windingEvaluations=0;
 const key=(y,z)=>y+':'+z;
 for(let i=0;i<triangles.length;i+=9){
  const y0=Math.ceil(Math.min(triangles[i+1],triangles[i+4],triangles[i+7])-shiftY);
  const y1=Math.floor(Math.max(triangles[i+1],triangles[i+4],triangles[i+7])-shiftY);
  const z0=Math.ceil(Math.min(triangles[i+2],triangles[i+5],triangles[i+8])-shiftZ);
  const z1=Math.floor(Math.max(triangles[i+2],triangles[i+5],triangles[i+8])-shiftZ);
  visits+=Math.max(0,y1-y0+1)*Math.max(0,z1-z0+1);
  if(visits>MAX_ROW_VISITS)throw new SparseCapacityError('Sparse scanline visit budget exceeded. Use a coarser voxel size.');
  for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
   const row=key(y,z),existing=rows.get(row);
   if(existing)existing.candidates.push(i);
   else rows.set(row,{candidates:[i]});
  }
 }
 function getCrossings(y,z){
  const rowKey=key(y,z),row=rows.get(rowKey);
  if(!row||!row.candidates)return row;
  const hits=[];
  let uncertain=false;
  for(const i of row.candidates){
   rayTriangleTests++;
   const ax=triangles[i],ay=triangles[i+1],az=triangles[i+2];
   const by=triangles[i+4]-ay,bz=triangles[i+5]-az;
   const cy=triangles[i+7]-ay,cz=triangles[i+8]-az;
   const det=by*cz-bz*cy,length= Math.hypot(by,bz)*Math.hypot(cy,cz);
   if(Math.abs(det)<=length*1e-12){uncertain=true;break;}
   const dy=y+shiftY-ay,dz=z+shiftZ-az;
   const u=(dy*cz-dz*cy)/det,v=(by*dz-bz*dy)/det,w=1-u-v;
   if(Math.min(u,v,w)<-1e-10)continue;
   if(Math.min(u,v,w)<1e-10){uncertain=true;break;}
   const x=ax+u*(triangles[i+3]-ax)+v*(triangles[i+6]-ax);
   if(!Number.isFinite(x)){uncertain=true;break;}
   hits.push([x,Math.sign(det)]);
  }
  hits.sort((a,b)=>a[0]-b[0]);
  const suffix=new Int32Array(hits.length+1);
  for(let i=hits.length-1;i>=0;i--)suffix[i]=suffix[i+1]+hits[i][1];
  // An oriented closed mesh must enter and leave the ray equally often.
  if(suffix[0]!==0)uncertain=true;
  const result={hits,suffix,uncertain};rows.set(rowKey,result);return result;
 }
 function fallback(x,y,z){
  windingEvaluations+=triangles.length/9;
  if(windingEvaluations>maxWindingEvaluations)
   throw new SparseCapacityError('Sparse fallback winding budget exceeded. Use a coarser voxel size.');
  return isInside(x,y,z,triangles);
 }
 return {
  signBlock(block){
   const {origin:[x,y,z],side,values}=block;
   const before=windingEvaluations;
   for(let i=0;i<values.length;i++){
    const d=Math.abs(values[i]);
    if(d===0||Number.isNaN(d))continue;
    const px=x+i%side,py=y+Math.floor(i/side)%side,pz=z+Math.floor(i/(side*side));
    const row=getCrossings(py,pz);
    let inside;
    if(d<=threshold||row?.uncertain)inside=fallback(px,py,pz);
    else if(!row)inside=false;
    else{
     let lo=0,hi=row.hits.length;
     while(lo<hi){
      const mid=(lo+hi)>>1;
      if(row.hits[mid][0]<px)lo=mid+1;else hi=mid;
     }
     const nearest=Math.min(Math.abs((row.hits[lo]?.[0]??Infinity)-px),
       Math.abs((row.hits[lo-1]?.[0]??-Infinity)-px));
     inside=nearest<=1e-10?fallback(px,py,pz):row.suffix[lo]!==0;
    }
    values[i]=inside?-d:d;
   }
   return {...block,windingEvaluations:windingEvaluations-before};
  },
  get rayTriangleTests(){return rayTriangleTests;}
 };
}
