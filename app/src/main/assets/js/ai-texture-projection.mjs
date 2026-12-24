// Bounded orthographic photo projection in mesh-local coordinates. Images must
// already match the specified side and tightly framed silhouette (no calibration).
import {restrictSurfaceMask} from './ai-texture-surface.mjs';
import {photoCamera,photoOcclusion} from './ai-texture-camera.mjs';
const axes={'+Z':[0,1,2,1,1,1],'-Z':[0,1,2,-1,1,-1],'+X':[2,1,0,-1,1,1],'-X':[2,1,0,1,1,-1],'+Y':[0,2,1,1,-1,1],'-Y':[0,2,1,1,1,-1]};
export const PHOTO_AXES=Object.keys(axes);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,c,w)=>a*w[0]+b*w[1]+c*w[2];
const cross=(a,b,c)=>{const u=b.map((x,i)=>x-a[i]),v=c.map((x,i)=>x-a[i]);return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];};
function raster(points,width,height,visit,budget){
 const [a,b,c]=points,dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],den=dx*ey-dy*ex;
 if(Math.abs(den)<1e-12)return;
 const x0=clamp(Math.floor(Math.min(...points.map(p=>p[0]))),0,width-1),x1=clamp(Math.ceil(Math.max(...points.map(p=>p[0]))),0,width-1);
 const y0=clamp(Math.floor(Math.min(...points.map(p=>p[1]))),0,height-1),y1=clamp(Math.ceil(Math.max(...points.map(p=>p[1]))),0,height-1);
 budget.left-=(x1-x0+1)*(y1-y0+1);if(budget.left<0)throw Error('Photo projection raster budget exceeded; simplify mesh or reduce resolution.');
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
  const u=((x-a[0])*ey-(y-a[1])*ex)/den,v=(dx*(y-a[1])-dy*(x-a[0]))/den,w=1-u-v;
  if(u>=-1e-8&&v>=-1e-8&&w>=-1e-8)visit(x+y*width,[w,u,v]);
 }
}
function sample(im,x,y,k){
 x=clamp(x,0,im.width-1);y=clamp(y,0,im.height-1);
 const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,r=(a,b)=>im.data[(clamp(a,0,im.width-1)+clamp(b,0,im.height-1)*im.width)*4+k];
 return (1-v)*((1-u)*r(i,j)+u*r(i+1,j))+v*((1-u)*r(i,j+1)+u*r(i+1,j+1));
}
export function projectPhotographs(g,size,base,views,{padding=2,equalizeSeams=false,mask}={}){
 const {position:p,uv}=g?.attributes??{},idx=g?.index,n=idx?.count??p?.count;
 if(![128,256,512].includes(size)||base?.length!==size*size*4||!p||!uv||p.itemSize!==3||uv.itemSize!==2||!Number.isInteger(p.count)||p.count<3||p.count>90000||p.count!==uv.count||!Number.isInteger(n)||n<3||n%3||n>90000||!Number.isInteger(padding)||padding<0||padding>8)throw Error('Use bounded triangle geometry, UV atlas and base map.');
 if(!Array.isArray(views)||views.length<1||views.length>6||new Set(views.map(v=>v.axis)).size!==views.length)throw Error('Use 1–6 distinct orthographic photo sides.');
 const restriction=mask===undefined?null:restrictSurfaceMask(g,size,mask),weights=restriction?.weights;
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],verts=[],coords=[];
 for(let i=0;i<p.count;i++){
  const a=[p.getX(i),p.getY(i),p.getZ(i)],b=[uv.getX(i),uv.getY(i)];
  if(!a.concat(b).every(Number.isFinite)||b.some(x=>x<0||x>1))throw Error('Photo projection requires finite geometry and UVs in [0,1].');
  for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],a[k]);hi[k]=Math.max(hi[k],a[k]);}verts.push(a);coords.push(b);
 }
 const extent=Math.max(...hi.map((v,i)=>v-lo[i]));if(!(extent>0)||!Number.isFinite(extent))throw Error('Degenerate geometry.');
 const faces=[];
 for(let i=0;i<n;i+=3){
  const ids=[i,i+1,i+2].map(j=>idx?idx.getX(j):j);if(ids.some(v=>!Number.isInteger(v)||v<0||v>=p.count))throw Error('Invalid triangle index.');
  const points=ids.map(j=>verts[j]),normal=cross(...points),len=Math.hypot(...normal);
  faces.push({points,normal:normal.map(x=>len?x/len:0),uv:ids.map(j=>coords[j].map(t=>t*(size-1)))});
 }
 const budget={left:45000000};
 const occlusion=views.some(v=>v.calibration)?photoOcclusion(faces,extent):null;
 const cameras=views.map(({axis,image:im,calibration})=>{
  if(!Object.hasOwn(axes,axis)||!im||!Number.isInteger(im.width)||!Number.isInteger(im.height)||im.width<2||im.height<2||im.width>1024||im.height>1024||im.data?.length!==im.width*im.height*4)throw Error('Invalid photo side or pixels.');
  if(calibration)return photoCamera(calibration,im);
  const [a,b,c,sx,sy,sz]=axes[axis],span=hi.map((v,i)=>v-lo[i]);
  const project=v=>[(.5+sx*(v[a]-(hi[a]+lo[a])/2)/(span[a]||extent))*(im.width-1),(.5-sy*(v[b]-(hi[b]+lo[b])/2)/(span[b]||extent))*(im.height-1),sz*v[c]/extent];
  const depth=new Float32Array(im.width*im.height).fill(-Infinity);
  for(const f of faces){const pts=f.points.map(project);raster(pts,im.width,im.height,(i,w)=>{depth[i]=Math.max(depth[i],lerp(pts[0][2],pts[1][2],pts[2][2],w));},budget);}
  return {im,project,depth,c,sz};
 });
 const owner=new Int32Array(size*size).fill(-1),surface=new Uint8Array(size*size),rgb=new Float32Array(size*size*3),observed=new Uint8Array(size*size);
 let overlaps=0;
 for(let f=0;f<faces.length;f++){
  const face=faces[f];
  raster(face.uv,size,size,(i,w)=>{
   const point=face.points[0].map((x,k)=>lerp(x,face.points[1][k],face.points[2][k],w));
   // Shared UV triangle borders can have coinciding samples. Only mark
   // ambiguous overlap when two triangle interiors actually claim the texel.
   const inside=Math.min(...w)>1e-7;
   if(owner[i]>=0){if(inside&&surface[i]===2){owner[i]=-2;observed[i]=0;overlaps++;}else if(!inside||surface[i]===2)return;}
   if(owner[i]===-2)return;
   owner[i]=f;surface[i]=inside?2:1;
   let total=0,out=[0,0,0];
   for(const cam of cameras){
    const view=cam.position?.map((v,k)=>v-point[k]),norm=view?Math.hypot(...view):1;
    const facing=view?face.normal.reduce((s,v,k)=>s+v*view[k]/norm,0):face.normal[cam.c]*cam.sz;if(facing<=.05)continue;
    const projected=cam.project(point);if(!projected)continue;
    const [x,y,z]=projected,pixel=Math.round(x)+Math.round(y)*cam.im.width;
    const front=cam.depth?.[pixel];
    // Conservative nearest-depth tolerance for raster discretization.
    if(cam.position?occlusion(cam.position,point,f,budget):!Number.isFinite(front)||front-z>1.5/Math.min(cam.im.width,cam.im.height))continue;
    const alpha=sample(cam.im,x,y,3)/255,weight=alpha*facing*facing;if(weight<=0)continue;
    for(let k=0;k<3;k++)out[k]+=sample(cam.im,x,y,k)*weight;total+=weight;
   }
   observed[i]=total>0?1:0;
   if(total)for(let k=0;k<3;k++)rgb[i*3+k]=out[k]/total;
  },budget);
 }
 const data=new Uint8ClampedArray(base);let projectedTexels=0,unobservedTexels=0,paddedTexels=0;

 if(weights)for(let i=0;i<owner.length;i++)if(!weights[i])observed[i]=0;
 for(let i=0;i<owner.length;i++){if(owner[i]>=0&&!observed[i])unobservedTexels++;if(observed[i]){projectedTexels++;for(let k=0;k<3;k++)data[i*4+k]=rgb[i*3+k];data[i*4+3]=255;}}
 // Equalize geometrically paired UV edge samples only where both charts
 // have observed color, avoiding any propagation into occluded surfaces.
 let seamPairs=0,seamTexels=0,seamMeasurements=0,seamDeltaBefore=0,seamDeltaAfter=0;
 if(equalizeSeams){
  const edges=new Map();
  faces.forEach((face,f)=>{for(let k=0;k<3;k++){
   const j=(k+1)%3,a=face.points[k].join(','),b=face.points[j].join(',');if(a===b)continue;
   const key=[a,b].sort().join('|'),pair={f,uv:a<b?[face.uv[k],face.uv[j]]:[face.uv[j],face.uv[k]]};
   if(!edges.has(key))edges.set(key,[]);const row=edges.get(key);if(row.length<3)row.push(pair);
  }});
  const sum=new Float32Array(size*size*3),count=new Uint16Array(size*size),pairs=[];
  const delta=(u,v)=>[0,1,2].reduce((s,k)=>s+Math.abs(data[u*4+k]-data[v*4+k]),0)/3;
  const nearest=(pair,t)=>{
   const [a,b]=pair.uv,x=Math.round(a[0]+(b[0]-a[0])*t),y=Math.round(a[1]+(b[1]-a[1])*t);let best=-1,dist=Infinity;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const px=x+dx,py=y+dy,i=px+py*size,d=dx*dx+dy*dy;if(px<0||px>=size||py<0||py>=size||owner[i]!==pair.f||!observed[i]||d>=dist)continue;best=i;dist=d;}
   return best;
  };
  for(const row of edges.values()){
   if(row.length!==2)continue;const [a,b]=row;
   if(a.uv.every((v,i)=>v.every((x,k)=>Math.abs(x-b.uv[i][k])<1e-6)))continue;
   // Do not average deliberate sharp geometric edges.
   if(faces[a.f].normal.reduce((s,v,k)=>s+v*faces[b.f].normal[k],0)<.9)continue;
   seamPairs++;
   const samples=Math.ceil(Math.max(...row.map(p=>Math.hypot(p.uv[0][0]-p.uv[1][0],p.uv[0][1]-p.uv[1][1]))));
   for(let j=0;j<=samples;j++){
    if(--budget.left<0)throw Error('Photo seam budget exceeded.');
    const u=nearest(a,j/(samples||1)),v=nearest(b,j/(samples||1));if(u<0||v<0||u===v)continue;
    if(pairs.length>=size*size*8)throw Error('Photo seam pairing budget exceeded.');pairs.push(u,v);seamDeltaBefore+=delta(u,v);seamMeasurements++;
    for(const i of [u,v]){if(count[i]===65535)continue;count[i]++;for(let k=0;k<3;k++)sum[i*3+k]+=(data[u*4+k]+data[v*4+k])*.5;}
   }
  }
  const prior=data.slice();
  for(let i=0;i<count.length;i++)if(count[i]){seamTexels++;for(let k=0;k<3;k++)data[i*4+k]=sum[i*3+k]/count[i];}
  for(let i=0;i<pairs.length;i+=2)seamDeltaAfter+=delta(pairs[i],pairs[i+1]);
  // A correction may not make the measured corresponding-edge samples worse.
  if(seamDeltaAfter>seamDeltaBefore){data.set(prior);seamDeltaAfter=seamDeltaBefore;seamTexels=0;}
 }
 // Chart gutter dilation only into unused UV space; do not fabricate hidden
 // surface colors or overwrite ambiguous overlapping charts.
 for(let step=0;step<padding;step++){
  const next=observed.slice();
  for(let i=0;i<owner.length;i++)if(owner[i]===-1&&!observed[i]&&(!weights||weights[i])){
   const x=i%size,y=Math.floor(i/size),neighbors=[x>0?i-1:-1,x<size-1?i+1:-1,y>0?i-size:-1,y<size-1?i+size:-1];
   const q=neighbors.find(j=>j>=0&&observed[j]);if(q===undefined)continue;
   data.set(data.subarray(q*4,q*4+4),i*4);next[i]=1;paddedTexels++;
  }
  observed.set(next);
 }
 let changedTexels=0;
 for(let i=0;i<owner.length;i++){
  if(weights){const w=weights[i]/255;for(let k=0;k<4;k++)data[i*4+k]=base[i*4+k]+(data[i*4+k]-base[i*4+k])*w;}
  if(data.subarray(i*4,i*4+4).some((v,k)=>v!==base[i*4+k]))changedTexels++;
 }
 return {data,metrics:{changedTexels,seamRestricted:restriction?.seamRestricted??0,projectedTexels,unobservedTexels,overlapTexels:overlaps,paddedTexels,seamPairs,seamTexels,seamMeasurements,seamMeanDeltaBefore:seamDeltaBefore/(seamMeasurements||1),seamMeanDeltaAfter:seamDeltaAfter/(seamMeasurements||1),calibratedViews:views.filter(v=>v.calibration).length,views:views.length}};
}
