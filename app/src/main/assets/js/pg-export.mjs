// Roblox import constraint: split triangle lists by material part, preserving
// all referenced vertex attributes without geometrical resampling.
export function splitForStudio(geometry,maxTriangles=20000){
 if(!Number.isSafeInteger(maxTriangles)||maxTriangles<1||maxTriangles>20000)throw Error('Invalid Studio mesh triangle cap.');
 const parts=[];
 for(const p of geometry.parts){
  if(p.indices.length/3<=maxTriangles){parts.push(p);continue;}
  const attr=[['positions',3],['normals',3],['uv',2],['colors',3]].filter(([key])=>p[key]!==undefined);
  for(let start=0;start<p.indices.length;start+=maxTriangles*3){
   const map=new Map(),ordered=[],end=Math.min(p.indices.length,start+maxTriangles*3),ix=new Uint32Array(end-start);
   for(let j=start;j<end;j++){const v=p.indices[j];if(!map.has(v)){map.set(v,ordered.length);ordered.push(v);}ix[j-start]=map.get(v);}
   const part={...p,indices:ix,name:(p.name??p.material??'Mesh')+' '+(Math.floor(start/(maxTriangles*3))+1)};
   for(const [key,size] of attr){const out=new Float32Array(ordered.length*size);for(let i=0;i<ordered.length;i++)out.set(p[key].subarray(ordered[i]*size,ordered[i]*size+size),i*size);part[key]=out;}
   parts.push(part);
  }
 }
 if(parts.length>4096)throw Error('Too many Studio mesh parts.');
 return {...geometry,parts};
}
