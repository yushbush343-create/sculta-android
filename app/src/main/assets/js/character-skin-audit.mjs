import {buildSculptConnectivity} from './sculpt-connectivity.mjs';

// Base meshes are one genus-zero surface with intentional eyelid/mouth rims.
// Do not infer validity from the total number of open edges alone.
export function auditCharacterSkin({positions,indices},{eyeRims,mouth,fitScale}){
 const mesh=buildSculptConnectivity(positions,indices);
 const {vertexCount,edges,faceCount,origin,next,twin,vertexFaces}=mesh;
 const reached=new Uint8Array(faceCount),pending=[0]; reached[0]=1;
 let total=0;
 while(pending.length){
  const face=pending.pop();total++;
  for(let k=0;k<3;k++){
   const opposite=twin[3*face+k],other=Math.floor(opposite/3);
   if(opposite>=0&&!reached[other]){reached[other]=1;pending.push(other);}
  }
 }
 if(total!==faceCount||vertexFaces.some(f=>!f.length))throw Error('Character skin must be one connected surface.');
 const boundary=new Map();
 for(let i=0;i<twin.length;i++)if(twin[i]<0){
  if(boundary.has(origin[i]))throw Error('Invalid character opening: repeated boundary vertex.');
  boundary.set(origin[i],origin[next[i]]);
 }
 const loops=[];
 while(boundary.size){
  const start=boundary.keys().next().value, ids=[];
  let v=start;
  do{
   if(!boundary.has(v))throw Error('Invalid character opening: broken boundary loop.');
   ids.push(v);const to=boundary.get(v);boundary.delete(v);v=to;
  }while(v!==start);
  loops.push(ids);
 }
 if(!Array.isArray(eyeRims)||eyeRims.length!==2||loops.length!==3)
  throw Error('Unexpected number of character openings.');
 for(const eye of eyeRims){
  const match=loops.findIndex(loop=>loop.length===22&&eye.length===loop.length&&eye.every(v=>loop.includes(v)));
  if(match<0)throw Error('Missing or incomplete eyelid opening.');
  loops.splice(match,1);
 }
 const lips=loops[0];
 if(!mouth||!Number.isFinite(fitScale)||fitScale<=0||lips.length!==26||lips.some(v=>{
  const [x,y,z]=positions.subarray(3*v,3*v+3);
  return Math.abs(x-mouth[0])>fitScale*.25||Math.abs(y-mouth[1])>fitScale*.10||Math.abs(z-mouth[2])>fitScale*.45;
 }))throw Error('Unexpected mouth opening.');
 const euler=vertexCount-edges.length+faceCount;
 if(euler!==-1)throw Error('Unexpected character topology around the openings.');
 return {loopSizes:[22,22,26],euler};
}
