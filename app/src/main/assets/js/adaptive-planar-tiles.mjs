// A guarded fast path for small axis-aligned planar patches. The projection
// of the entire box must lie inside one source triangle, and its plane must
// be strictly closer than the AABB of every noncoplanar triangle.
function coplanarPatches(faces){
 const outline=new Map(),patches=[];
 for(const face of faces){
  if(!face.sign)continue;
  const {axis,offset,sign,s,t}=face;
  const points=[face.a,face.b,face.c];
  for(let i=0;i<3;i++){
   const a=points[i],b=points[(i+1)%3],c=points[(i+2)%3];
   const ka=a.join(','),kb=b.join(','),edge=ka<kb?ka+'|'+kb:kb+'|'+ka;
   const key=axis+':'+offset+':'+sign+':'+edge;
   const found=outline.get(key);
   if(!found){outline.set(key,{ka,kb,c});continue;}
   if(found.ka!==kb||found.kb!==ka)continue;
   const quad=[a,found.c,b,c];
   const convex=quad.every((p,j)=>{
    const q=quad[(j+1)%4],r=quad[(j+2)%4];
    return sign*((q[s]-p[s])*(r[t]-q[t])-(q[t]-p[t])*(r[s]-q[s]))>1e-8;
   });
   if(convex)patches.push({axis,offset,sign,s,t,points:quad});
  }
 }
 return patches;
}

export function createPlanarTileCertifier(triangles,{maxVisits=200000,mergeCoplanarPairs=false}={}){
 const faces=[];
 let volume6=0,visits=0;
 if(triangles.length>128*9)return ()=>null;
 for(let i=0;i<triangles.length;i+=9){
  const a=Array.from(triangles.subarray(i,i+3)),b=Array.from(triangles.subarray(i+3,i+6)),c=Array.from(triangles.subarray(i+6,i+9));
  volume6+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  const low=a.map((v,k)=>Math.min(v,b[k],c[k])),high=a.map((v,k)=>Math.max(v,b[k],c[k]));
  const axis=low.findIndex((v,k)=>v===high[k]),s=(axis+1)%3,t=(axis+2)%3;
  const cross=axis<0?0:(b[s]-a[s])*(c[t]-a[t])-(b[t]-a[t])*(c[s]-a[s]);
  faces.push({a,b,c,points:[a,b,c],low,high,axis,s,t,sign:Math.sign(cross),offset:a[axis]});
 }
 if(!(volume6>0))return ()=>null;
 const inset=1e-8,patches=mergeCoplanarPairs?[...faces,...coplanarPatches(faces)]:faces;
 const certify=(origin,width)=>{
  if(visits>=maxVisits||width<2||width>4)return null;
  const end=origin.map(v=>v+width);
  for(const face of patches){
   if(++visits>maxVisits)return null;
   const {points,axis,s,t,sign,offset}=face;
   if(!sign||offset<origin[axis]-inset||offset>end[axis]+inset)continue;
   const inside=(x,y)=>points.every((p,i)=>{
    const q=points[(i+1)%points.length];
    return sign*((q[s]-p[s])*(y-p[t])-(q[t]-p[t])*(x-p[s]))>inset;
   });
   if(!inside(origin[s],origin[t])||!inside(end[s],origin[t])||
      !inside(origin[s],end[t])||!inside(end[s],end[t]))continue;
   const limit=Math.max(Math.abs(origin[axis]-offset),Math.abs(end[axis]-offset))+inset;
   let certain=true;
   for(const other of faces){
    if(++visits>maxVisits)return null;
    if(other.axis===axis&&other.offset===offset)continue;
    let distance2=0;
    for(let k=0;k<3;k++){
     const distance=Math.max(0,other.low[k]-end[k],origin[k]-other.high[k]);
     distance2+=distance*distance;
    }
    if(distance2<=limit*limit){certain=false;break;}
   }
   if(certain)return {axis,offset,sign};
  }
  return null;
 };
 Object.defineProperty(certify,'visits',{get:()=>visits});
 return certify;
}
