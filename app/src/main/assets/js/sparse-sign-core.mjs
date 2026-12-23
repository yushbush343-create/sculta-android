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
const shiftY=2**-17,shiftZ=shiftY*Math.SQRT2,axisNames=['x','y','z'];
const range=(triangles,i,axis,shift)=>[
 Math.ceil(Math.min(triangles[i+axis],triangles[i+3+axis],triangles[i+6+axis])-shift),
 Math.floor(Math.max(triangles[i+axis],triangles[i+3+axis],triangles[i+6+axis])-shift)
];

function cheapestScanAxis(triangles,excluded){
 const cost=[0,0,0];
 for(let i=0;i<triangles.length;i+=9)for(let axis=0;axis<3;axis++){
  const [a,b]=range(triangles,i,(axis+1)%3,shiftY),[c,d]=range(triangles,i,(axis+2)%3,shiftZ);
  cost[axis]+=Math.max(0,b-a+1)*Math.max(0,d-c+1);
 }
 if(excluded!==undefined)cost[excluded]=Infinity;
 return cost.indexOf(Math.min(...cost));
}

export const estimateScanlineAxis=triangles=>axisNames[cheapestScanAxis(triangles)];

export function createScanlineSigner(source,maxWindingEvaluations,requested='auto',allowAlternate=true,rowTiles){
 const axis=requested==='auto'?cheapestScanAxis(source):axisNames.indexOf(requested);
 if(axis<0)throw new RangeError('Unknown sparse scanline axis.');
 // Cyclic permutation preserves normals and winding orientation.
 const triangles=axis===0?source:Float64Array.from(source,(_,i)=>source[i-i%3+(i%3+axis)%3]);
 const threshold=4*Math.hypot(shiftY,shiftZ),rows=new Map(),MAX_ROW_VISITS=500000;
 let visits=0,rayTriangleTests=0,windingEvaluations=0;
 const key=(y,z)=>y+':'+z;
 for(let i=0;i<triangles.length;i+=9){
  const [y0,y1]=range(triangles,i,1,shiftY),[z0,z1]=range(triangles,i,2,shiftZ);
  visits+=Math.max(0,y1-y0+1)*Math.max(0,z1-z0+1);
  if(visits>MAX_ROW_VISITS)throw new SparseCapacityError('Sparse scanline visit budget exceeded. Use a coarser voxel size.');
  for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
   if(rowTiles&&!rowTiles[axis].has(key(Math.floor(y/8)*8,Math.floor(z/8)*8)))continue;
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
 function classifyPoint(qx,qy,qz){
  const px=axis===0?qx:axis===1?qy:qz,py=axis===0?qy:axis===1?qz:qx,pz=axis===0?qz:axis===1?qx:qy;
  const row=getCrossings(py,pz);
  if(!row)return false;
  if(row.uncertain)return null;
  let lo=0,hi=row.hits.length;
  while(lo<hi){
   const mid=(lo+hi)>>1;
   if(row.hits[mid][0]<px)lo=mid+1;else hi=mid;
  }
  const nearest=Math.min(Math.abs((row.hits[lo]?.[0]??Infinity)-px),
    Math.abs((row.hits[lo-1]?.[0]??-Infinity)-px));
  return nearest<=1e-10?null:row.suffix[lo]!==0;
 }
 function fallback(x,y,z){
  windingEvaluations+=source.length/9;
  if(windingEvaluations>maxWindingEvaluations)
   throw new SparseCapacityError('Sparse fallback winding budget exceeded. Use a coarser voxel size.');
  return isInside(x,y,z,source);
 }
 let alternate,alternateQueries=0,triedAlternate=false;
 function retry(x,y,z){
  if(!allowAlternate)return null;
  if(!triedAlternate){
   triedAlternate=true;
   try{alternate=createScanlineSigner(source,maxWindingEvaluations,axisNames[cheapestScanAxis(source,axis)],false,rowTiles);}
   catch(error){if(!(error instanceof SparseCapacityError))throw error;}
  }
  if(!alternate)return null;
  alternateQueries++;
  return alternate.classifyPoint(x,y,z);
 }
 function signPoint(x,y,z,d){
  if(d===0)return 0;
  const inside=d<=threshold?fallback(x,y,z):
    (classifyPoint(x,y,z)??retry(x,y,z)??fallback(x,y,z));
  return inside?-d:d;
 }
 return {
  classifyPoint,signPoint,
  get windingEvaluations(){return windingEvaluations;},
  signBlock(block){
   const {origin:[x,y,z],side,values}=block;
   const before=windingEvaluations;
   for(let i=0;i<values.length;i++){
    const d=Math.abs(values[i]);
    if(d===0||Number.isNaN(d))continue;
    const px=x+i%side,py=y+Math.floor(i/side)%side,pz=z+Math.floor(i/(side*side));
    // Near-surface samples still use exact winding.
    values[i]=signPoint(px,py,pz,d);
   }
   return {...block,windingEvaluations:windingEvaluations-before};
  },
  scanAxis:axisNames[axis],
  get alternateQueries(){return alternateQueries;},
  get rayTriangleTests(){return rayTriangleTests+(alternate?.rayTriangleTests??0);}
 };
}


export function signSparseBatch(blocks,triangles,{signMode='winding',scanAxis='auto',scanAlternate=true,maxWindingEvaluations=2000000}={}){
 if(signMode==='winding')return blocks.map(block=>signSparseBlock(block,triangles));
 if(signMode!=='scanline'||blocks.some(block=>block.side!==8))throw Error('Invalid sparse sign worker mode or block size.');
 const tiles=[new Set(),new Set(),new Set()];
 for(const {origin:p} of blocks)for(let axis=0;axis<3;axis++)tiles[axis].add(p[(axis+1)%3]+':'+p[(axis+2)%3]);
 const scanner=createScanlineSigner(triangles,maxWindingEvaluations,scanAxis,scanAlternate,tiles);
 return blocks.map(block=>{
  const rays=scanner.rayTriangleTests,queries=scanner.alternateQueries;
  return {...scanner.signBlock(block),rayTriangleTests:scanner.rayTriangleTests-rays,alternateQueries:scanner.alternateQueries-queries};
 });
}
