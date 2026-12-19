import { adaptiveMirrorAxes } from './sculpt-mirror.mjs';
import { prepareMeshRenderData } from './mesh-render-data.mjs';
import { tessellateSculptRegion, tessellateMirroredSculptRegion, validateAdaptiveCenters } from './sculpt-dyntopo.mjs';

const MAX_VERTICES=20000, MAX_TRIANGLES=40000;

export function checkTopologyWorkerInputs(mesh,options){
 if(!mesh||Object.keys(mesh).some(k=>!['positions','indices','mask','colors','uv','uv1','uv2','uv3','faceIds','materialIds'].includes(k))||
   !(mesh.positions instanceof Float32Array)||!(mesh.indices instanceof Uint32Array||mesh.indices instanceof Uint16Array)||
   mesh.mask!=null&&!(mesh.mask instanceof Float32Array)||
   mesh.colors!==undefined&&!(mesh.colors instanceof Float32Array)||mesh.uv!==undefined&&!(mesh.uv instanceof Float32Array)||mesh.uv1!==undefined&&!(mesh.uv1 instanceof Float32Array)||mesh.uv2!==undefined&&!(mesh.uv2 instanceof Float32Array)||mesh.uv3!==undefined&&!(mesh.uv3 instanceof Float32Array)||
   mesh.faceIds!==undefined&&(!(mesh.faceIds instanceof Uint8Array)||mesh.faceIds.length!==mesh.indices.length/3))throw new TypeError('Unsupported topology worker buffers.');
 if(mesh.uv1!==undefined&&mesh.uv===undefined||mesh.uv2!==undefined&&mesh.uv1===undefined||mesh.uv3!==undefined&&mesh.uv2===undefined)
  throw new TypeError('UV sets must be consecutive from set 0.');
 if(mesh.positions.length>3*MAX_VERTICES||mesh.indices.length>3*MAX_TRIANGLES||mesh.mask?.length>MAX_VERTICES||mesh.colors?.length>4*MAX_VERTICES||mesh.uv?.length>2*MAX_VERTICES||mesh.uv1?.length>2*MAX_VERTICES||mesh.uv2?.length>2*MAX_VERTICES||mesh.uv3?.length>2*MAX_VERTICES)
  throw new RangeError('Topology worker mesh limit is 20,000 vertices or 40,000 triangles.');
 if(mesh.materialIds!==undefined&&(!(mesh.materialIds instanceof Uint8Array)||mesh.materialIds.length!==mesh.indices.length/3||mesh.materialIds.some(id=>id>7)))
  throw new Error('Invalid adaptive material groups.');
 for(const [key,maximum] of [['maxVertices',MAX_VERTICES],['maxTriangles',MAX_TRIANGLES]]){
  const value=options?.[key]??maximum;
  if(!Number.isSafeInteger(value)||value<1||value>maximum)throw new RangeError('Topology worker capacity limit.');
 }
 const protectedIds=options?.protectedFaceIds;
 if(protectedIds!==undefined){
  if(!Array.isArray(protectedIds)||protectedIds.length>256||new Set(protectedIds).size!==protectedIds.length)
   throw new RangeError('Invalid protected face sets.');
  const available=new Set(mesh.faceIds);
  if(protectedIds.some(id=>!available.has(id)))throw new RangeError('Invalid protected face sets.');
 }
 if(options?.mirror!==undefined)adaptiveMirrorAxes(options.mirror);
 if(options?.centers!==undefined)validateAdaptiveCenters(options.centers);
 if(options?.onlySplits!==undefined&&typeof options.onlySplits!=='boolean')
  throw new TypeError('Invalid split-only topology setting.');
 const limit=options?.maxOperations??8;
 if(!Number.isInteger(limit)||limit<0||limit>8)throw new RangeError('Topology worker operation limit is 8.');
}
function groupTriangles(mesh){
 const material=mesh.materialIds,faces=mesh.faceIds;
 const starts=new Uint32Array(8),indices=new Uint32Array(mesh.indices.length),ids=new Uint8Array(material.length);
 const sets=faces&&new Uint8Array(faces.length);
 for(const id of material)starts[id]++;
 for(let slot=0,offset=0;slot<starts.length;slot++){
  const count=starts[slot];starts[slot]=offset;offset+=count;
 }
 for(let i=0;i<material.length;i++){
  const slot=material[i],at=starts[slot]++;
  indices.set(mesh.indices.subarray(i*3,i*3+3),at*3);
  ids[at]=slot;
  if(sets)sets[at]=faces[i];
 }
 return {...mesh,indices,materialIds:ids,...(sets?{faceIds:sets}:{})};
}
export function runTopologyJob({mesh,options}){
 checkTopologyWorkerInputs(mesh,options);
 const tessellate=options?.mirror?tessellateMirroredSculptRegion:tessellateSculptRegion;
 const source=mesh.indices instanceof Uint16Array?{...mesh,indices:Uint32Array.from(mesh.indices)}:mesh;
 const result=tessellate(source,{...options,
  maxVertices:options?.maxVertices??MAX_VERTICES,maxTriangles:options?.maxTriangles??MAX_TRIANGLES});
 if(!result.operations&&source!==mesh)result.mesh=mesh;
 if(result.operations){
  if(result.mesh.materialIds)result.mesh=groupTriangles(result.mesh);
  result.render=prepareMeshRenderData(result.mesh);
 }
 return result;
}

// Compaction and material grouping may renumber vertices or reorder faces.
// Compare the protected triangle multiset by oriented corner payload instead.
function validateProtectedTriangles(input,output,labels){
 if(!labels?.length)return;
 const protectedIds=new Uint8Array(256),counts=new Map(),cornerHeads=new Map();
 for(const label of labels)protectedIds[label]=1;
 const fields=['positions','mask','colors','uv','uv1','uv2','uv3'];
 // Hashes only narrow the candidate set; exact word comparison below makes
 // collisions harmless and keeps signed zero distinct.
 function wordFields(mesh){
  const vertices=mesh.positions.length/3;
  return fields.flatMap((name)=>{
   const values=mesh[name];
   if(!values)return [];
   const width=name==='positions'?3:name==='mask'?1:name.startsWith('uv')?2:values.length/vertices;
   return [[new Uint32Array(values.buffer,values.byteOffset,values.length),width]];
  });
 }
 const wordSources=[wordFields(input),wordFields(output)],representativeSource=[],representativeVertex=[],nextCollision=[];
 const cornersBySource=wordSources.map((_,source)=>new Uint32Array((source?output:input).positions.length/3));
 const before=(x,y,z,w)=>x<z||x===z&&y<=w;
 function hashCorner(fields,id){
  let hash=0x811c9dc5;
  for(const [words,width] of fields){
   const start=id*width;
   for(let component=0;component<width;component++)hash=Math.imul(hash^words[start+component],0x01000193);
  }
  return hash>>>0;
 }
 function sameCorner(leftFields,leftId,rightFields,rightId){
  for(let field=0;field<leftFields.length;field++){
   const [left,width]=leftFields[field],[right]=rightFields[field],a=leftId*width,b=rightId*width;
   for(let component=0;component<width;component++)if(left[a+component]!==right[b+component])return false;
  }
  return true;
 }
 function corner(source,id){
  const cache=cornersBySource[source];let key=cache[id];
  if(key===0){
   const sourceFields=wordSources[source],hash=hashCorner(sourceFields,id),head=cornerHeads.get(hash);
   let match;
   for(let candidate=head;candidate!==undefined;candidate=nextCollision[candidate]){
    if(sameCorner(sourceFields,id,wordSources[representativeSource[candidate]],representativeVertex[candidate])){
     match=candidate+1;break;
    }
   }
   if(match===undefined){
    match=representativeVertex.length+1;
    const canonical=match-1;
    representativeSource.push(source);representativeVertex.push(id);nextCollision.push(head);
    cornerHeads.set(hash,canonical);
   }
   cache[id]=key=match;
  }
  return key;
 }
 function scan(mesh,source,increment){
  const {indices,faceIds,materialIds}=mesh;
  for(let face=0;face<faceIds.length;face++){
   if(!protectedIds[faceIds[face]])continue;
   const i=face*3,a=corner(source,indices[i]),b=corner(source,indices[i+1]),c=corner(source,indices[i+2]);
   const set=faceIds[face],slot=materialIds?.[face]??0;
   const key=before(a,b,b,c)&&before(a,b,c,a)?String.fromCharCode(set,slot,a,b,c):
     before(b,c,c,a)?String.fromCharCode(set,slot,b,c,a):String.fromCharCode(set,slot,c,a,b);
   const count=(counts.get(key)??0)+increment;
   if(count<0)throw new Error('A protected triangle changed in the topology worker.');
   if(count===0)counts.delete(key);else counts.set(key,count);
  }
 }
 scan(input,0,1);scan(output,1,-1);
 if(counts.size)throw new Error('A protected triangle is missing from the topology worker.');
}

// A bounded, linear protocol check. The worker is still responsible for
// manifold validation; the viewport must not trust buffer shapes blindly.
export function validateTopologyWorkerResult(result,input,options){
 const operations=result?.operations, orbit=options?.mirror?1<<adaptiveMirrorAxes(options.mirror).length:1;
 if(!Number.isInteger(operations)||operations<0||operations>(options?.maxOperations??8))
  throw new Error('Invalid operation count from the topology worker.');
 const sizes=result?.groupSizes;
 if(sizes!==undefined){
  if(!options?.mirror||!Array.isArray(sizes)||sizes.length>8||
     sizes.some(n=>![1,2,4,8].includes(n)||n>orbit)||sizes.reduce((a,b)=>a+b,0)!==operations)
   throw new Error('Invalid mirror group sizes from the topology worker.');
 }else if(operations%orbit)throw new Error('Invalid operation count from the topology worker.');
 const parents=result.splitParents;
 if(options?.onlySplits){
  if(!(parents instanceof Uint32Array)||parents.length!==operations*2)
   throw new Error('Invalid split parents from the topology worker.');
 }else if(parents!==undefined)throw new Error('Unexpected split parents from the topology worker.');
 if(!operations)return;
 const mesh=result.mesh;
 checkTopologyWorkerInputs(mesh,options);
 const {positions,indices}=mesh, vertices=positions.length/3;
 if(!Number.isInteger(vertices)||vertices<3||vertices>(options?.maxVertices??MAX_VERTICES)||
   indices.length<3||indices.length%3||indices.length/3>(options?.maxTriangles??MAX_TRIANGLES)||
   !positions.every(Number.isFinite))throw new Error('Invalid mesh size or coordinates from the topology worker.');
 if(parents){
  if(positions.length!==input.positions.length+operations*3||
     input.positions.some((v,i)=>!Object.is(v,positions[i])))
   throw new Error('Split-only topology changed existing vertices.');
  const first=input.positions.length/3;
  for(let i=0;i<operations;i++){
   const a=parents[i*2],b=parents[i*2+1],v=first+i;
   if(a>=v||b>=v||a===b)throw new Error('Invalid split parents from the topology worker.');
   for(let k=0;k<3;k++)if(!Object.is(positions[v*3+k],Math.fround((positions[a*3+k]+positions[b*3+k])/2)))
    throw new Error('Split parents do not match the midpoint.');
  }
 }
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i],b=indices[i+1],c=indices[i+2];
  if(a>=vertices||b>=vertices||c>=vertices||a===b||b===c||c===a)throw new Error('Invalid triangle index from the topology worker.');
 }
 for(const [key,width] of [['mask',1],['colors',input.colors?.length/(input.positions.length/3)],['uv',2],['uv1',2],['uv2',2],['uv3',2]]){
  const source=input[key], values=mesh[key];
  if(!source&&!values)continue;
  const normalized=key==='mask'||key==='colors';
  if(!source||!(values instanceof Float32Array)||values.length!==vertices*width||
     !values.every(v=>Number.isFinite(v)&&(!normalized||v>=0&&v<=1)))
   throw new Error('Missing or invalid '+key+' from the topology worker.');
 }
 if(Boolean(input.faceIds)!==Boolean(mesh.faceIds))
  throw new Error('Missing or unexpected face sets from the topology worker.');
 if(mesh.faceIds){
  const before=new Set(input.faceIds),after=new Set(mesh.faceIds);
  if(before.size!==after.size||[...after].some(id=>!before.has(id)))
   throw new Error('Face set identity changed in the topology worker.');
 }
 if(Boolean(input.materialIds)!==Boolean(mesh.materialIds))
  throw new Error('Missing or unexpected material groups from the topology worker.');
 if(mesh.materialIds){
  const tags=m=>new Set(Array.from(m.materialIds,(slot,i)=>slot+(m.faceIds?.[i]??0)*8));
  const before=tags(input),after=tags(mesh);
  if(before.size!==after.size||[...after].some(id=>!before.has(id)))
   throw new Error('Material slot identity changed in the topology worker.');
 }
 validateProtectedTriangles(input,mesh,options?.protectedFaceIds);
 const data=result.render, tuple=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 if(!(data?.normals instanceof Float32Array)||data.normals.length!==positions.length||!data.normals.every(Number.isFinite)||
   ![data.min,data.max,data.center].every(tuple)||data.min.some((v,k)=>v>data.max[k])||
   !Number.isFinite(data.radius)||data.radius<0)
  throw new Error('Invalid render data from the topology worker.');
 const [minX,minY,minZ]=data.min,[maxX,maxY,maxZ]=data.max,[cx,cy,cz]=data.center;
 // Worker bounds are installed directly for raycasting and frustum culling.
 // Match the ordering of the worker's arithmetic and allow its sqrt rounding.
 const radiusSquared=data.radius*data.radius*(1+4*Number.EPSILON);
 for(let i=0;i<positions.length;i+=3){
  const x=positions[i],y=positions[i+1],z=positions[i+2],dx=x-cx,dy=y-cy,dz=z-cz;
  const distanceSquared=dx*dx+dy*dy+dz*dz;
  if(x<minX||x>maxX||y<minY||y>maxY||z<minZ||z>maxZ||
     !Number.isFinite(distanceSquared)||distanceSquared>radiusSquared)
   throw new Error('Invalid render bounds from the topology worker.');
 }
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
 globalThis.addEventListener('message',({data})=>{
  const id=data?.id;
  if(!Number.isSafeInteger(id)||id<1)return;
  try{
   const result=runTopologyJob(data),{positions,indices,mask,colors,uv,uv1,uv2,uv3,faceIds,materialIds}=result.mesh;
   const transfer=[positions.buffer,indices.buffer];
   if(mask)transfer.push(mask.buffer);
   if(colors)transfer.push(colors.buffer);
   if(uv)transfer.push(uv.buffer);
   if(uv1)transfer.push(uv1.buffer);
   if(uv2)transfer.push(uv2.buffer);
   if(uv3)transfer.push(uv3.buffer);
   if(faceIds)transfer.push(faceIds.buffer);
   if(materialIds)transfer.push(materialIds.buffer);
   if(result.render)transfer.push(result.render.normals.buffer);
   if(result.splitParents)transfer.push(result.splitParents.buffer);
   // Send the private input back for an exact pre-commit comparison.
   // No-op jobs need no comparison and may already reuse the input.
   if(result.operations){
    result.input=data.mesh;
    for(const buffer of Object.values(data.mesh))transfer.push(buffer.buffer);
   }
   globalThis.postMessage({id,result},[...new Set(transfer)]);
  }catch(error){globalThis.postMessage({id,error:error instanceof Error?error.message:'Topology job failed.'});}
 });
}
