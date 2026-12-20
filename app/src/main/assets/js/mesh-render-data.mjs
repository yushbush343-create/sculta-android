// Compute area-weighted normals and render bounds away from the UI thread.
export function prepareMeshRenderData({positions:p,indices,normals:preparedNormals}){
 if(preparedNormals!==undefined&&(!(preparedNormals instanceof Float32Array)||preparedNormals.length!==p.length))
  throw new TypeError('Invalid prepared mesh normals.');
 const normals=preparedNormals??new Float32Array(p.length),sum=preparedNormals?null:new Float64Array(p.length);
 if(sum)for(let k=0;k<indices.length;k+=3){
  const a=3*indices[k],b=3*indices[k+1],c=3*indices[k+2];
  const ux=p[c]-p[b],uy=p[c+1]-p[b+1],uz=p[c+2]-p[b+2];
  const vx=p[a]-p[b],vy=p[a+1]-p[b+1],vz=p[a+2]-p[b+2];
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  sum[a]+=nx;sum[a+1]+=ny;sum[a+2]+=nz;
  sum[b]+=nx;sum[b+1]+=ny;sum[b+2]+=nz;
  sum[c]+=nx;sum[c+1]+=ny;sum[c+2]+=nz;
 }
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<p.length;i+=3){
  const len=sum?Math.hypot(sum[i],sum[i+1],sum[i+2]):0;
  for(let k=0;k<3;k++){
   if(len)normals[i+k]=sum[i+k]/len;
   min[k]=Math.min(min[k],p[i+k]);max[k]=Math.max(max[k],p[i+k]);
  }
 }
 const center=min.map((v,i)=>(v+max[i])*.5);
 let maxSquared=0;
 for(let i=0;i<p.length;i+=3){
  const x=p[i]-center[0],y=p[i+1]-center[1],z=p[i+2]-center[2];
  maxSquared=Math.max(maxSquared,x*x+y*y+z*z);
 }
 return {normals,min,max,center,radius:Math.sqrt(maxSquared)};
}

export function packMeshRenderIndices(indices,vertexCount){
 return vertexCount<=65536&&!(indices instanceof Uint16Array)?Uint16Array.from(indices):indices;
}


// Worker-supplied render bounds must not cull any emitted vertex.
export function enclosesMeshPositions(data,positions){
 const tuple=v=>Array.isArray(v)&&v.length===3&&[v[0],v[1],v[2]].every(Number.isFinite);
 if(!data||![data.min,data.max,data.center].every(tuple)||
    data.min.some((v,k)=>v>data.max[k])||!Number.isFinite(data.radius)||data.radius<0)return false;
 const [minX,minY,minZ]=data.min,[maxX,maxY,maxZ]=data.max,[cx,cy,cz]=data.center;
 const radiusSquared=data.radius*data.radius*(1+4*Number.EPSILON);
 for(let i=0;i<positions.length;i+=3){
  const x=positions[i],y=positions[i+1],z=positions[i+2],dx=x-cx,dy=y-cy,dz=z-cz;
  const distanceSquared=dx*dx+dy*dy+dz*dz;
  if(x<minX||x>maxX||y<minY||y>maxY||z<minZ||z>maxZ||
     !Number.isFinite(distanceSquared)||distanceSquared>radiusSquared)return false;
 }
 return true;
}

// Layer edits already own a tightly packed static position buffer. Refit
// exact bounds without two general-purpose Three.js attribute traversals.
export function refitPackedGeometryBounds(geometry){
 const position=geometry.attributes.position,p=position?.array;
 const box=geometry.boundingBox,sphere=geometry.boundingSphere;
 if(!box||!sphere||!(p instanceof Float32Array)||!p.length||position.itemSize!==3||
    position.normalized||position.isInterleavedBufferAttribute||geometry.morphAttributes.position?.length)return false;
 let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
 for(let i=0;i<p.length;i+=3){
  const x=p[i],y=p[i+1],z=p[i+2];
  minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
  maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
 }
 const cx=(minX+maxX)*.5,cy=(minY+maxY)*.5,cz=(minZ+maxZ)*.5;
 let radiusSquared=0;
 for(let i=0;i<p.length;i+=3){
  const x=cx-p[i],y=cy-p[i+1],z=cz-p[i+2];
  radiusSquared=Math.max(radiusSquared,x*x+y*y+z*z);
 }
 box.min.set(minX,minY,minZ);box.max.set(maxX,maxY,maxZ);
 sphere.center.set(cx,cy,cz);sphere.radius=Math.sqrt(radiusSquared);
 return true;
}
