// Validated editable mesh boundary for local and worker-generated geometry.
// No network, DOM or renderer imports at module load. UVs may intentionally tile.
const MAX_VERTICES=500000,MAX_TRIANGLES=1000000,MAX_JSON=64*1024*1024;
const fail=(condition,message)=>{if(!condition)throw Error(message);};
const values=(x,n,fn)=>Array.isArray(x)&&x.length===n&&x.every(fn);
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const color=x=>finite(x)&&x>=0&&x<=1;
const defaultMaterial={name:'Generated',color:[.65,.68,.7],roughness:.8,metalness:0};
export function validateAiMesh(data){
 fail(data&&data.version===1&&typeof data.name==='string'&&data.name.trim()&&data.name.length<=120,'Invalid editable mesh document.');
 const {positions:p,indices:i,colors,uvs}=data;
 fail(Array.isArray(p)&&p.length>=9&&p.length%3===0&&p.length/3<=MAX_VERTICES&&p.every(v=>finite(v)&&Math.abs(v)<=1e5),'Invalid or oversized mesh positions.');
 const n=p.length/3;
 fail(Array.isArray(i)&&i.length>=3&&i.length%3===0&&i.length/3<=MAX_TRIANGLES&&i.every(v=>Number.isInteger(v)&&v>=0&&v<n),'Invalid mesh indices.');
 if(colors!=null)fail(values(colors,p.length,color),'Invalid linear vertex color.');
 if(uvs!=null)fail(values(uvs,n*2,v=>finite(v)&&Math.abs(v)<=1e5),'Invalid UV coordinates.');
 const seen=new Set();
 for(let k=0;k<i.length;k+=3){
  const [a,b,c]=i.slice(k,k+3),key=[a,b,c].sort((x,y)=>x-y).join(':');
  fail(a!==b&&b!==c&&a!==c&&!seen.has(key),'Duplicate or degenerate face.');seen.add(key);
  const x=p.slice(3*b,3*b+3).map((v,j)=>v-p[3*a+j]),y=p.slice(3*c,3*c+3).map((v,j)=>v-p[3*a+j]);
  const magnitude=Math.hypot(x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]);
  fail(magnitude>1e-14,'Zero-area generated triangle.');
 }
 const mats=data.materials??[defaultMaterial];
 fail(Array.isArray(mats)&&mats.length>0&&mats.length<=8,'Invalid material list.');
 const materials=mats.map(m=>{
  fail(m&&typeof m.name==='string'&&m.name.length>0&&m.name.length<=120&&values(m.color,3,color)&&(m.roughness===undefined||color(m.roughness))&&(m.metalness===undefined||color(m.metalness)),'Invalid generated material.');
  return {name:m.name,color:[...m.color],roughness:m.roughness??.8,metalness:m.metalness??0};
 });
 const mi=data.materialIndices;
 if(mi!=null)fail(values(mi,i.length/3,x=>Number.isInteger(x)&&x>=0&&x<materials.length),'Invalid face material index.');
 return {version:1,name:data.name,positions:p,indices:i,materials,...(mi?{materialIndices:mi}:{}),...(colors?{colors}:{}),...(uvs?{uvs}:{})};
}
export function meshBounds(data){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let k=0;k<data.positions.length;k++){const axis=k%3,v=data.positions[k];min[axis]=Math.min(min[axis],v);max[axis]=Math.max(max[axis],v);}
 return {min,max,size:max.map((v,i)=>v-min[i])};
}
export function createAiMesh(data,THREE){
 const d=validateAiMesh(data),g=new THREE.BufferGeometry(),m=[];
 try{
  g.setAttribute('position',new THREE.Float32BufferAttribute(d.positions,3));
  g.setIndex(new THREE.Uint32BufferAttribute(d.indices,1));
  if(d.colors)g.setAttribute('color',new THREE.Float32BufferAttribute(d.colors,3));
  if(d.uvs)g.setAttribute('uv',new THREE.Float32BufferAttribute(d.uvs,2));
  for(const s of d.materials){
   const material=new THREE.MeshStandardMaterial({color:new THREE.Color(...s.color),roughness:s.roughness,metalness:s.metalness,vertexColors:!!d.colors});material.name=s.name;m.push(material);
  }
  if(m.length>1){
   fail(d.indices.length<=300000&&d.positions.length/3<=100000,'Multi-material mesh exceeds editable project geometry budget.');
   // Consolidate disjoint face runs per material without changing triangles.
   // This keeps at most eight groups and preserves the project's round trip.
   const slots=m.map(()=>[]);for(let k=0;k<d.indices.length;k+=3){const s=slots[d.materialIndices?.[k/3]??0];s.push(d.indices[k],d.indices[k+1],d.indices[k+2]);}
   fail(slots.every(s=>s.length),'Generated mesh has unused material slots.');
   const ordered=new Uint32Array(d.indices.length);let start=0;
   for(let k=0;k<slots.length;k++){ordered.set(slots[k],start);g.addGroup(start,slots[k].length,k);start+=slots[k].length;}
   g.setIndex(new THREE.Uint32BufferAttribute(ordered,1));
  }
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  const mesh=new THREE.Mesh(g,m.length===1?m[0]:m);mesh.name=d.name;mesh.castShadow=true;mesh.receiveShadow=true;return mesh;
 }catch(e){g.dispose();m.forEach(x=>x.dispose());throw e;}
}
function learnedSize(origin){
 const revision='7bd337afdea1c17842e1c3cc45c4e268356dba40',settings=origin?.settings;
 fail(origin?.model==='openai/shap-e'&&origin.revision===revision&&origin.license==='MIT (model card)'&&
      Number.isInteger(origin.seed)&&origin.seed>=0&&origin.seed<=0x7fffffff&&typeof origin.prompt==='string'&&
      origin.prompt.trim()&&origin.prompt.length<=2000,'Invalid Shap-E model provenance.');
 fail(settings?.weights===revision&&['cuda','cpu'].includes(settings.device)&&settings.steps===64&&settings.guidance===15&&
      ['realistic','stylized','low-poly style'].some(style=>settings.effectivePrompt===origin.prompt.trim()+', '+style)&&
      values(settings.size,3,v=>finite(v)&&v>=.001&&v<=1000),'Invalid Shap-E model settings.');
 return settings.size;
}
function validateLearnedMesh(data,size){
 // Provider compaction guarantees that every vertex contributes to actual
 // faces. Bounds cannot include orphan points producing invalid normals.
 const referenced=new Uint8Array(data.positions.length/3);
 for(const i of data.indices)referenced[i]=1;
 fail(referenced.every(v=>v===1),'Unreferenced learned mesh vertex.');
 const b=meshBounds(data),near=(a,v,s)=>Math.abs(a-v)<=Math.max(1e-7,s*1e-5);
 fail(b.size.every((v,i)=>near(v,size[i],size[i]))&&near(b.min[1],0,size[1])&&
      near(b.min[0],-size[0]/2,size[0])&&near(b.min[2],-size[2]/2,size[2]),
      'Learned mesh dimensions or grounding differ from reported size.');
}
export async function loadAiResult(host,status){
 fail(status?.state==='succeeded'&&status.manifest,'The generation job has not completed.');
 const manifest=status.manifest,{assets=[]}=manifest,mesh=assets.find(a=>a.kind==='mesh'&&a.mime==='application/json');
 if(!mesh)throw Error(assets.some(a=>a.kind==='splat')?'Splat-only outputs are not editable meshes.':'No supported editable mesh result.');
 fail(host?.jobs&&typeof host.jobs.download==='function','Worker is disconnected.');
 fail(Number.isInteger(mesh.bytes)&&mesh.bytes>0&&mesh.bytes<=MAX_JSON&&typeof mesh.sha256==='string'&&
      /^[0-9a-f]{64}$/.test(mesh.sha256),'Mesh result has invalid asset manifest.');
 const size=manifest.provenance?.provider==='shap-e'?learnedSize(manifest.provenance):null;
 if(size)fail(assets.length===1,'Expected one Shap-E mesh asset.');
 const bytes=await host.jobs.download(status.id,mesh.name,{expectedAsset:mesh});
 fail(bytes instanceof Uint8Array&&bytes.length===mesh.bytes,'Mesh result has invalid download size.');
 fail(globalThis.crypto?.subtle,'Secure mesh digest unavailable.');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 fail(hash===mesh.sha256,'Worker mesh hash changed after manifest.');
 const data=validateAiMesh(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
 if(size)validateLearnedMesh(data,size);
 return {data,origin:manifest.provenance,metrics:manifest.metrics??{},warnings:manifest.warnings??[]};
}
export async function insertAiMesh(host,data,origin,granted=()=>{},options={}){
 const THREE=options.THREE??await import('../vendor/three/build/three.module.js'),mesh=createAiMesh(data,THREE);
 try{granted();return host.insertMesh(mesh,origin);}
 catch(e){mesh.geometry.dispose();for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])material.dispose();throw e;}
}
export async function applyAiResult(host,status,granted=()=>{},options={}){
 const result=await loadAiResult(host,status);
 return insertAiMesh(host,result.data,result.origin,granted,options);
}
// A bounded software preview of the actual output triangles; no WebGL context
// needed. Depth sorts a sampled set only when dense and labels that accurately.
export function renderAiMeshPreview(canvas,data,{yaw=.65,pitch=.35,maxFaces=20000}={}){
 const d=validateAiMesh(data),ctx=canvas.getContext('2d');
 if(!ctx)return false;
 const w=canvas.width,h=canvas.height,p=d.positions,indices=d.indices,b=meshBounds(d),center=b.min.map((v,i)=>(v+b.max[i])/2),scale=Math.min(w,h)*.83/Math.max(1e-9,Math.hypot(...b.size));
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const project=k=>{const x=p[k*3]-center[0],y=p[k*3+1]-center[1],z=p[k*3+2]-center[2],u=x*cy+z*sy,v=z*cy-x*sy;return [w/2+u*scale,h/2-(y*cp-v*sp)*scale,(y*sp+v*cp)*scale];};
 const step=Math.max(1,Math.ceil(indices.length/3/maxFaces));
 // A depth buffer resolves roof/window overlap correctly, unlike painter
 // sorting by centroid. Bound allocation to 1080 x 1080 and downsample larger
 // canvases at the caller rather than allocate unbounded preview memory.
 fail(w>0&&h>0&&w*h<=1080*1080,'Preview dimensions exceed the raster budget.');
 const frame=ctx.createImageData(w,h),pixels=frame.data,depth=new Float32Array(w*h);
 depth.fill(-Infinity);
 for(let i=0;i<pixels.length;i+=4){pixels[i]=24;pixels[i+1]=32;pixels[i+2]=43;pixels[i+3]=255;}
 let work=0;
 for(let k=0;k<indices.length;k+=3*step){
  const [a,b,c]=indices.slice(k,k+3).map(project),nx=(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),ny=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),nz=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  if(Math.abs(nz)<1e-9)continue;
  const xmin=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))),xmax=Math.min(w-1,Math.ceil(Math.max(a[0],b[0],c[0]))),ymin=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))),ymax=Math.min(h-1,Math.ceil(Math.max(a[1],b[1],c[1])));
  work+=(xmax-xmin+1)*(ymax-ymin+1);
  if(work>40e6){break;}
  const tint=d.materials[d.materialIndices?.[k/3]??0].color;
  const rgb=d.colors?[0,1,2].map(q=>tint[q]*(d.colors[indices[k]*3+q]+d.colors[indices[k+1]*3+q]+d.colors[indices[k+2]*3+q])/3):tint;
  const shade=.48+.52*Math.abs((.25*nx-.55*ny+.8*nz)/(Math.hypot(nx,ny,nz)||1));
  const bytes=rgb.map(v=>Math.round(255*Math.min(1,Math.pow(v*shade,1/2.2))));
  for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
   const dx=x+.5-a[0],dy=y+.5-a[1],u=(dx*(c[1]-a[1])-dy*(c[0]-a[0]))/nz,v=(dy*(b[0]-a[0])-dx*(b[1]-a[1]))/nz;
   if(u<0||v<0||u+v>1)continue;
   const z=a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]),at=y*w+x;
   if(z<=depth[at])continue;
   depth[at]=z;pixels[at*4]=bytes[0];pixels[at*4+1]=bytes[1];pixels[at*4+2]=bytes[2];
  }
 }
 ctx.putImageData(frame,0,0);
 if(step>1||work>40e6){ctx.fillStyle='#fff';ctx.font='12px sans-serif';ctx.fillText('Sampled preview · full geometry on insert',8,h-8);}
 return true;
}
