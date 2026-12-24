// Surface-space triplanar recipes baked into a bounded existing UV atlas.
// Geometry stays unmodified; scalar material fields are mapped from object
// coordinates and tangent normals are derived from the resulting height field.
import {generateTextureSet,blendTextureRegion} from './ai-texture-core.mjs';
import {pairedSeamMetrics} from './ai-texture-seams.mjs';
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const slots=['map','roughnessMap','metalnessMap','aoMap','height'];
function sample(data,n,u,v,k){
 const x=((u%1+1)%1)*(n-1),y=((v%1+1)%1)*(n-1),a=Math.floor(x),b=Math.floor(y),fx=x-a,fy=y-b;
 const at=(i,j)=>data[(j*n+i)*4+k];
 return (1-fy)*((1-fx)*at(a,b)+fx*at(a+1,b))+fy*((1-fx)*at(a,b+1)+fx*at(a+1,b+1));
}
export function generateSurfaceTexture(geometry,input,{reference,padding=2}={}){
 const base=generateTextureSet(input,{reference}),size=base.size,p=geometry?.attributes?.position,uv=geometry?.attributes?.uv,index=geometry?.index,n=index?.count??p?.count;
 if(!p||!uv||p.itemSize!==3||uv.itemSize!==2||!Number.isInteger(p.count)||p.count<3||p.count>90000||p.count!==uv.count||!Number.isInteger(n)||n<3||n>90000||n%3||!Number.isInteger(padding)||padding<0||padding>4)throw Error('Use bounded UV-mapped triangle geometry.');
 const verts=[],coords=[],lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<p.count;i++){
  const a=[p.getX(i),p.getY(i),p.getZ(i)],b=[uv.getX(i),uv.getY(i)];
  if(!a.concat(b).every(Number.isFinite)||b.some(x=>x<0||x>1))throw Error('Surface bake requires finite UVs in [0,1].');
  a.forEach((v,k)=>{lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v);});verts.push(a);coords.push(b.map(x=>x*(size-1)));
 }
 const extent=Math.max(...hi.map((v,i)=>v-lo[i]));if(!Number.isFinite(extent)||extent<=0)throw Error('Degenerate surface.');
 for(const a of verts)for(let k=0;k<3;k++)a[k]=(a[k]-lo[k])/extent;
 const maps=Object.fromEntries(Object.entries(base.maps).map(([k,v])=>[k,v.slice()]));
 const faces=[];
 const owner=new Int32Array(size*size).fill(-1),interior=new Uint8Array(size*size);
 let budget=12000000,overlap=0;
 for(let t=0;t<n;t+=3){
  const ids=[t,t+1,t+2].map(i=>index?index.getX(i):i);if(ids.some(i=>!Number.isInteger(i)||i<0||i>=p.count))throw Error('Invalid triangle index.');
  const [a,b,c]=ids.map(i=>coords[i]),[A,B,C]=ids.map(i=>verts[i]),normal=cross(sub(B,A),sub(C,A)),norm=Math.hypot(...normal);if(!Number.isFinite(norm)||norm<=1e-12)continue;
  const weights=normal.map(v=>Math.abs(v/norm)**4),sum=weights.reduce((a,b)=>a+b,0);for(let k=0;k<3;k++)weights[k]/=sum;
  faces.push({t:t/3,uv:[a,b,c],xyz:[A,B,C],weights});
  const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],den=dx*ey-dy*ex;if(Math.abs(den)<1e-12)continue;
  const x0=clamp(Math.floor(Math.min(a[0],b[0],c[0])),0,size-1),x1=clamp(Math.ceil(Math.max(a[0],b[0],c[0])),0,size-1),y0=clamp(Math.floor(Math.min(a[1],b[1],c[1])),0,size-1),y1=clamp(Math.ceil(Math.max(a[1],b[1],c[1])),0,size-1);
  budget-=(x1-x0+1)*(y1-y0+1);if(budget<0)throw Error('Surface UV bake raster budget exceeded.');
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const u=((x-a[0])*ey-(y-a[1])*ex)/den,v=(dx*(y-a[1])-dy*(x-a[0]))/den,w=1-u-v;
   if(Math.min(u,v,w)<-1e-8)continue;
   const i=x+y*size,inside=Math.min(u,v,w)>1e-7;
   if(owner[i]===-2)continue;
   if(owner[i]>=0){if(inside&&interior[i]){owner[i]=-2;overlap++;for(const k of Object.keys(maps))maps[k].set(base.maps[k].subarray(i*4,i*4+4),i*4);continue;}if(!inside&&interior[i])continue;}
   owner[i]=t/3;interior[i]=inside?1:0;
   const q=A.map((z,k)=>w*z+u*B[k]+v*C[k]);
   for(const k of slots){
    for(let ch=0;ch<3;ch++)maps[k][i*4+ch]=weights[0]*sample(base.maps[k],size,q[2],q[1],ch)+weights[1]*sample(base.maps[k],size,q[0],q[2],ch)+weights[2]*sample(base.maps[k],size,q[0],q[1],ch);
    maps[k][i*4+3]=255;
   }
  }
 }
 let covered=0;const h=i=>maps.height[i*4]/255;
 // Only derive local chart slopes where neighboring UV pixels belong to same
 // triangle or adjacent surface. Do not cross chart gutters or overlap regions.
 for(let i=0;i<owner.length;i++)if(owner[i]>=0){
  covered++;const x=i%size,y=i/size|0,at=j=>j>=0&&j<owner.length&&owner[j]>=0?h(j):h(i);
  const dx=2*((x<size-1?at(i+1):h(i))-(x>0?at(i-1):h(i))),dy=2*((y<size-1?at(i+size):h(i))-(y>0?at(i-size):h(i))),l=Math.hypot(dx,dy,1);
  maps.normalMap.set([127.5*(1-dx/l),127.5*(1-dy/l),127.5*(1+1/l),255],i*4);
 }
 if(!covered)throw Error('No valid UV texels.');
 // Small gutter dilation around covered UVs, never in ambiguous surfaces.
 let valid=Uint8Array.from(owner,x=>x>=0?1:0),padded=0;
 for(let step=0;step<padding;step++){const next=valid.slice();for(let i=0;i<owner.length;i++)if(owner[i]===-1&&!valid[i]){const x=i%size,y=i/size|0,j=[x?i-1:-1,x<size-1?i+1:-1,y?i-size:-1,y<size-1?i+size:-1].find(j=>j>=0&&valid[j]);if(j===undefined)continue;for(const key of Object.keys(maps))maps[key].set(maps[key].subarray(j*4,j*4+4),i*4);next[i]=1;padded++;}valid=next;}
 // Pair the same geometric edge across distinct UV charts, and enforce
 // consistent scalar/color samples in a narrow seam band. Leave chart
 // normals distinct because their UV tangent frames differ.
 const edges=new Map(),acc=new Float32Array(size*size*slots.length*3),counts=new Uint16Array(size*size);let seamPixels=0;
 for(const face of faces)for(let k=0;k<3;k++){
  const j=(k+1)%3,a=face.xyz[k].join(','),b=face.xyz[j].join(',');if(a===b)continue;
  const key=[a,b].sort().join('|'),pair={f:face.t,uv:a<b?[face.uv[k],face.uv[j]]:[face.uv[j],face.uv[k]],xyz:a<b?[face.xyz[k],face.xyz[j]]:[face.xyz[j],face.xyz[k]],weights:face.weights};
  if(!edges.has(key))edges.set(key,[]);const row=edges.get(key);if(row.length<3)row.push(pair);
 }
 const nearest=(pair,t)=>{const [a,b]=pair.uv,x=Math.round(a[0]+(b[0]-a[0])*t),y=Math.round(a[1]+(b[1]-a[1])*t),result=[];for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
  const px=x+dx,py=y+dy,i=px+py*size;if(px>=0&&px<size&&py>=0&&py<size&&(owner[i]===pair.f||owner[i]===-1&&valid[i]))result.push(i);
 }return result;};
 let seamBudget=size*size*8;
 for(const row of edges.values()){
  if(row.length!==2)continue;const [a,b]=row;if(a.uv.every((v,k)=>v.every((x,j)=>Math.abs(x-b.uv[k][j])<1e-6)))continue;
  const samples=Math.ceil(Math.max(...row.map(p=>Math.hypot(p.uv[0][0]-p.uv[1][0],p.uv[0][1]-p.uv[1][1]))));
  for(let j=0;j<=samples;j++){
   if(--seamBudget<0)throw Error('Surface seam budget exceeded.');
   const t=j/(samples||1),q=a.xyz[0].map((v,k)=>v+(a.xyz[1][k]-v)*t),weights=a.weights.map((v,k)=>(v+b.weights[k])*.5);
   const pixels=[...new Set([...nearest(a,t),...nearest(b,t)])];if(!pixels.length)continue;
   const values=slots.flatMap(k=>[0,1,2].map(ch=>weights[0]*sample(base.maps[k],size,q[2],q[1],ch)+weights[1]*sample(base.maps[k],size,q[0],q[2],ch)+weights[2]*sample(base.maps[k],size,q[0],q[1],ch)));
   for(const i of pixels){if(counts[i]===65535)continue;if(!counts[i]++)seamPixels++;for(let k=0;k<values.length;k++)acc[i*values.length+k]+=values[k];}
  }
 }
 for(let i=0;i<counts.length;i++)if(counts[i])for(let j=0;j<slots.length;j++)for(let k=0;k<3;k++)maps[slots[j]][i*4+k]=acc[i*slots.length*3+j*3+k]/counts[i];
 // Recompute tangent normals after seam height correction. Use the same
 // chart-only neighbors; no tangent normal averaging between UV islands.
 for(let i=0;i<owner.length;i++)if(owner[i]>=0){
  const x=i%size,y=i/size|0,at=j=>j>=0&&j<owner.length&&(owner[j]===owner[i]||owner[j]===-1&&valid[j])?h(j):h(i);
  const dx=2*((x<size-1?at(i+1):h(i))-(x>0?at(i-1):h(i))),dy=2*((y<size-1?at(i+size):h(i))-(y>0?at(i-size):h(i))),l=Math.hypot(dx,dy,1);
  maps.normalMap.set([127.5*(1-dx/l),127.5*(1-dy/l),127.5*(1+1/l),255],i*4);
 }
 const set={...base,maps,method:reference?'surface-procedural-reference':'surface-procedural',warnings:[...base.warnings,'Object-space triplanar material recipe baked into existing UVs; tangent normal derived from local heights. Overlapping UVs retain original procedural base.']};
 const seam=pairedSeamMetrics(geometry,set);
 let maxNormalLengthError=0,meanNormalLengthError=0;
 for(let i=0;i<owner.length;i++)if(owner[i]>=0){
  const n=maps.normalMap,i4=i*4,error=Math.abs(Math.hypot(n[i4]/127.5-1,n[i4+1]/127.5-1,n[i4+2]/127.5-1)-1);
  maxNormalLengthError=Math.max(maxNormalLengthError,error);meanNormalLengthError+=error;
 }
 meanNormalLengthError/=covered;
 return {...set,surfaceMetrics:{covered,overlap,padded,seamPixels,maxNormalLengthError,meanNormalLengthError,seamMeasurements:seam.measurements,meanSeamDelta:seam.channels.map.meanDelta,maxSeamDelta:seam.channels.map.maxDelta}};
}

// Region editing uses the most restrictive mask at paired geometric chart
// edges. Never expands a user mask; protected original pixels remain exact.
export function restrictSurfaceMask(geometry,size,mask){
 const p=geometry?.attributes?.position,uv=geometry?.attributes?.uv,index=geometry?.index,n=index?.count??p?.count;
 if(![128,256,512].includes(size)||!(mask instanceof Uint8Array||mask instanceof Uint8ClampedArray)||mask.length!==size*size||!p||!uv||p.itemSize!==3||uv.itemSize!==2||!Number.isInteger(p.count)||p.count<3||p.count!==uv.count||p.count>90000||!Number.isInteger(n)||n<3||n>90000||n%3)throw Error('Use bounded surface region mask and geometry.');
 const weights=new Uint8ClampedArray(mask),edges=new Map(),id=i=>index?index.getX(i):i;
 for(let f=0;f<n;f+=3)for(let e=0;e<3;e++){
  const a=id(f+e),b=id(f+(e+1)%3);if([a,b].some(i=>!Number.isInteger(i)||i<0||i>=p.count))throw Error('Invalid surface mask index.');const xyz=i=>[p.getX(i),p.getY(i),p.getZ(i)].join(','),A=xyz(a),B=xyz(b);if(A===B)continue;
  const key=[A,B].sort().join('|'),coord=i=>[uv.getX(i),uv.getY(i)].map(x=>x*(size-1)),pair=A<B?[coord(a),coord(b)]:[coord(b),coord(a)];
  if(!pair.flat().every(x=>Number.isFinite(x)&&x>=0&&x<=size-1))throw Error('Invalid surface UV region.');
  if(!edges.has(key))edges.set(key,[]);const row=edges.get(key);if(row.length<3)row.push(pair);
 }
 let budget=size*size*8,seamRestricted=0;
 const near=(pair,t)=>{
  const [a,b]=pair,x=Math.round(a[0]+(b[0]-a[0])*t),y=Math.round(a[1]+(b[1]-a[1])*t),pixels=[];
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)if(x+i>=0&&x+i<size&&y+j>=0&&y+j<size)pixels.push((y+j)*size+x+i);return pixels;
 };
 // Conservative minimum from original mask, applied to both seam sides.
 // Multiple sample bands can only further reduce the effective mask.
 for(const row of edges.values()){
  if(row.length!==2)continue;const [a,b]=row;if(a.every((v,k)=>v.every((x,j)=>Math.abs(x-b[k][j])<1e-6)))continue;
  const samples=Math.ceil(Math.max(...row.map(p=>Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]))));
  for(let j=0;j<=samples;j++){if(--budget<0)throw Error('Surface region seam budget exceeded.');const t=j/(samples||1),indices=[...near(a,t),...near(b,t)],minimum=Math.min(...indices.map(i=>mask[i]));for(const i of indices)if(weights[i]>minimum){weights[i]=minimum;seamRestricted++;}}
 }
 return {weights,seamRestricted};
}
export function blendSurfaceRegion(geometry,base,next,mask){
 const {weights,seamRestricted}=restrictSurfaceMask(geometry,base.size,mask);
 const set=blendTextureRegion(base,next,weights),seam=pairedSeamMetrics(geometry,set);let changed=0;
 for(let i=0;i<weights.length;i++)if(weights[i]&&Object.keys(set.maps).some(k=>set.maps[k].subarray(i*4,i*4+4).some((v,j)=>v!==base.maps[k][i*4+j])))changed++;
 return {...set,method:'surface-regional-blend',surfaceMetrics:{changed,seamRestricted,seamMeasurements:seam.measurements,meanSeamDelta:seam.channels.map.meanDelta,maxSeamDelta:seam.channels.map.maxDelta},warnings:[...set.warnings,'Paired chart masks restricted to their common editable seam bands; protected pixels unchanged.']};
}
