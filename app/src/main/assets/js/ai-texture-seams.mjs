// Compare authored map samples at exact position-matched triangle edges.
// No claim of a calibrated BRDF or tangent-frame equivalence.
import {edgeId} from './uv.mjs';
const scalarSlots=['map','roughnessMap','metalnessMap','aoMap','height'];
const modulo=x=>x>=0&&x<=1?x:((x%1)+1)%1;
const eq=(a,b)=>Math.abs(a-b)<1e-7;
const validSize=n=>[128,256,512].includes(n);
function mapSample(data,size,u,v,k){
 const x=modulo(u)*(size-1),y=modulo(v)*(size-1),i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j;
 const read=(a,b)=>data[(Math.min(b,size-1)*size+Math.min(a,size-1))*4+k];
 return (1-fy)*((1-fx)*read(i,j)+fx*read(i+1,j))+fy*((1-fx)*read(i,j+1)+fx*read(i+1,j+1));
}
// Preserve protected pixels by only reducing mask weights at opposite borders.
// All corner copies share the most restrictive mask; the interior is unchanged.
export function periodicRegionMask(mask,size){
 if(!validSize(size)||!(mask instanceof Uint8ClampedArray)&&!(mask instanceof Uint8Array)||mask.length!==size*size)throw Error('Invalid regional mask.');
 const out=new Uint8ClampedArray(mask);
 for(let y=0;y<size;y++){const a=y*size,b=a+size-1;out[a]=out[b]=Math.min(out[a],out[b]);}
 for(let x=0;x<size;x++){const a=x,b=(size-1)*size+x;out[a]=out[b]=Math.min(out[a],out[b]);}
 return out;
}
export function pairedSeamMetrics(g,set,{samples=8}={}){
 const {position:p,uv}=g?.attributes??{},index=g?.index,size=set?.size;
 if(!p||!uv||uv.count!==p.count||p.itemSize!==3||uv.itemSize!==2||!validSize(size)||!Number.isInteger(samples)||samples<2||samples>16)throw Error('Use a bounded UV mesh and valid PBR maps.');
 if((index?.count??p.count)>90000||(index?.count??p.count)%3)throw Error('Paired edge analysis supports up to 30000 triangles.');
 for(const name of scalarSlots)if(set.maps[name]?.length!==size*size*4)throw Error('Invalid material map.');
 const edges=new Map(),at=i=>index?index.getX(i):i;
 const vertex=i=>{const j=at(i),xyz=[p.getX(j),p.getY(j),p.getZ(j)],coord=[uv.getX(j),uv.getY(j)];if(!xyz.concat(coord).every(Number.isFinite))throw Error('Invalid geometry/UVs.');return {xyz:xyz.join(','),coord};};
 for(let f=0;f<(index?.count??p.count)/3;f++)for(let e=0;e<3;e++){
  const a=vertex(f*3+e),b=vertex(f*3+(e+1)%3);if(a.xyz===b.xyz)continue;
  const key=index?edgeId(g,f,e):[a.xyz,b.xyz].sort().join('|');
  if(!edges.has(key))edges.set(key,[]);
  const row=edges.get(key);if(row.length<3)row.push(a.xyz<b.xyz?[a.coord,b.coord]:[b.coord,a.coord]);
 }
 const channels=Object.fromEntries(scalarSlots.map(k=>[k,{maxDelta:0,meanDelta:0}]));
 let pairedEdges=0,seams=0,boundaryEdges=0,ambiguousEdges=0,measurements=0;
 for(const rows of edges.values()){
  if(rows.length!==2){if(rows.length===1)boundaryEdges++;else ambiguousEdges++;continue;}
  pairedEdges++;
  const [a,b]=rows;if(a.every((p,i)=>p.every((x,j)=>eq(x,b[i][j]))))continue;
  seams++;
  const sample=(pair,t)=>pair[0].map((x,i)=>x+(pair[1][i]-x)*t);
  for(let i=0;i<samples;i++){
   // Include samples just inside the geometric segment, not edge endpoints
   // where multiple independent UV charts can coincide.
   const t=(i+.5)/samples,x=sample(a,t),y=sample(b,t);
   for(const key of scalarSlots){
    const channelsCount=key==='map'?3:1;let d=0;
    for(let k=0;k<channelsCount;k++)d+=Math.abs(mapSample(set.maps[key],size,...x,k)-mapSample(set.maps[key],size,...y,k));
    d/=channelsCount;channels[key].maxDelta=Math.max(channels[key].maxDelta,d);channels[key].meanDelta+=d;
   }
   measurements++;
  }
 }
 for(const m of Object.values(channels))m.meanDelta=measurements?m.meanDelta/measurements:0;
 return {pairedEdges,seams,boundaryEdges,ambiguousEdges,measurements,channels,notes:['Exact position-paired edges, RGB/scalar UV sampling; normal maps omitted because tangent frames differ. Distinct UV islands can have intentional discontinuities.']};
}
