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
