import {surface} from './quality.mjs';
import {prepareRepair,watchGeometry} from './quality-edit.mjs';
import {topology,bend,brief,briefBend} from './quality-topology.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {diagnoseMesh,repairMesh,selectedMeshData} from './ai-geometry.mjs';
import {bytesToBase64} from './core.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {sceneMetadataFor} from './gap16-scene.mjs';
import {levelsFor} from './multires.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {regions} from './regions.mjs';
import {AnimationPNG} from './render-core.mjs';
const fallback=message=>{throw Error(message);};
const blocked=v=>v?.sculptStroke||v?.sculptMode||v?.paint||v?.weights||v?.retopo||v?.animationPlaying||v?.cinematicPlaying||v?.renderingFilm;
const slots=['map','roughnessMap','metalnessMap','normalMap','aoMap','emissiveMap'];
const colorSlots=new Set(['map','emissiveMap']);
export function materialReport(mesh){
 if(!mesh?.isMesh)fallback('Select a mesh first.');
 const warnings=[],materials=[mesh.material].flat().map(m=>{
  if(!m)fallback('Mesh material is missing.');
  const maps=Object.fromEntries(slots.filter(k=>m[k]).map(k=>{
   const tex=m[k],right=colorSlots.has(k)?tex.colorSpace===T.SRGBColorSpace:tex.colorSpace===T.NoColorSpace;
   if(!right)warnings.push(k+' color space should be '+(colorSlots.has(k)?'sRGB':'linear data'));
   return [k,{name:tex.name,width:tex.image?.width??null,height:tex.image?.height??null,colorSpace:tex.colorSpace,colorSpaceCorrect:right,uvChannel:tex.channel??0}];
  }));
  return {name:m.name,type:m.type,roughness:m.roughness??null,metalness:m.metalness??null,color:m.color?.getHexString?.()??null,maps};
 });
 if(materials.some(m=>Object.keys(m.maps).length)&&!mesh.geometry?.attributes?.uv)warnings.push('Textured mesh is missing UVs.');
 const geometry=mesh.geometry,uv=geometry.attributes.uv;
 let outsideUV=0,invalidUV=0,collapsedUVTriangles=0;
 if(uv){
  for(let i=0;i<uv.count;i++){const u=uv.getX(i),v=uv.getY(i);if(!Number.isFinite(u)||!Number.isFinite(v))invalidUV++;else if(u<0||u>1||v<0||v>1)outsideUV++;}
  const index=geometry.index,size=index?.count??uv.count;
  for(let i=0;i<size;i+=3){const [a,b,c]=[i,i+1,i+2].map(j=>index?index.getX(j):j);if(Math.abs((uv.getX(b)-uv.getX(a))*(uv.getY(c)-uv.getY(a))-(uv.getY(b)-uv.getY(a))*(uv.getX(c)-uv.getX(a)))<=1e-12)collapsedUVTriangles++;}
 }
 if(invalidUV||collapsedUVTriangles)warnings.push('Invalid or collapsed UV coordinates.');
 return {materials,uv:{present:!!uv,outsideUV,invalidUV,collapsedUVTriangles},warnings};
}
function meshFor(host){
 const v=host.view(),mesh=v?.selectedObject;
 if(!mesh?.isMesh||v.modelRoot?.getObjectById(mesh.id)!==mesh||blocked(v)||host.busy?.())fallback('Select a mesh and finish active tools/playback.');
 return {v,mesh};
}
export function normalizeReviewConstraints(value={}){
 if(typeof value==='string'){try{value=JSON.parse(value);}catch{fallback('Review constraints must be valid JSON.');}}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['dimensions','tolerance','maxTriangles','requiredMaps'].includes(k)))fallback('Invalid review constraints; use dimensions, tolerance, maxTriangles, requiredMaps.');
 const {dimensions,tolerance=.02,maxTriangles,requiredMaps}=value;
 if(dimensions!==undefined&&(!Array.isArray(dimensions)||dimensions.length!==3||dimensions.some(x=>!Number.isFinite(x)||x<=0||x>1e6)))fallback('Dimensions must contain three positive finite world units.');
 if(!Number.isFinite(tolerance)||tolerance<0||tolerance>1)fallback('Dimension tolerance must be from zero to one.');
 if(maxTriangles!==undefined&&(!Number.isInteger(maxTriangles)||maxTriangles<1||maxTriangles>150000))fallback('Triangle budget must be 1–150000.');
 if(requiredMaps!==undefined&&(!Array.isArray(requiredMaps)||requiredMaps.length>slots.length||new Set(requiredMaps).size!==requiredMaps.length||requiredMaps.some(k=>!slots.includes(k))))fallback('Use unique recognized material map slots.');
 return {dimensions,tolerance,maxTriangles,requiredMaps};
}
export function assessIntent(geometry,material,worldDimensions,constraints){
 const {dimensions,tolerance,maxTriangles,requiredMaps}=normalizeReviewConstraints(constraints),checks=[];
 if(dimensions){const deviation=worldDimensions.map((x,i)=>Math.abs(x-dimensions[i])/dimensions[i]);checks.push({metric:'dimensions',expected:dimensions,actual:worldDimensions,relativeDeviation:deviation,tolerance,pass:deviation.every(x=>x<=tolerance)});}
 if(maxTriangles!==undefined)checks.push({metric:'triangles',expected:maxTriangles,actual:geometry.triangles,excess:Math.max(0,geometry.triangles-maxTriangles),pass:geometry.triangles<=maxTriangles});
 if(requiredMaps){const missing=material.materials.flatMap((m,i)=>requiredMaps.filter(k=>!m.maps[k]?.colorSpaceCorrect).map(k=>({material:i,map:k})));checks.push({metric:'materialMaps',expected:requiredMaps,missing,pass:!missing.length});}
 return {checks,pass:checks.length?checks.every(c=>c.pass):null};
}
export function qualityReport(host,intent='',constraints={}){
 if(typeof intent!=='string'||intent.length>1000)fallback('Use a clear review intent up to 1000 characters.');
 const {mesh}=meshFor(host),geometry=diagnoseMesh(selectedMeshData(mesh)),material=materialReport(mesh);
 const box=mesh.geometry.boundingBox??(mesh.geometry.computeBoundingBox(),mesh.geometry.boundingBox);
 const bounds=box?.getSize(new T.Vector3()).toArray()??[];
 mesh.updateWorldMatrix(true,false);
 const world=new T.Box3().setFromObject(mesh,true).getSize(new T.Vector3()).toArray(),intentChecks=assessIntent(geometry,material,world,constraints);
 const notes=['Index-space topology checks: UV seams and overlapping disconnected shells may be reported separately.','No semantic realism or likeness score without independent visual review.'];
 if(geometry.degenerateTriangles||geometry.duplicateTriangles||geometry.isolatedVertices)notes.push('Safe cleanup candidate: degenerate or duplicate faces and unused vertices.');
 if(!geometry.intersectionsChecked)notes.push('Intersection check exceeds bounded diagnostic budget.');
 if(geometry.boundaryEdges)notes.push('Open boundaries may be intentional. Repair never fills them automatically.');
 return {meshId:mesh.uuid,name:mesh.name,intent,geometry,material,bounds,worldDimensions:world,intentChecks,notes};
}
export async function boundedImprove(initial,{measure,propose,maxIterations=3,minImprovement=0.000001,signal}={}){
 if(!Number.isInteger(maxIterations)||maxIterations<1||maxIterations>7||typeof measure!=='function'||typeof propose!=='function'||!Number.isFinite(minImprovement)||minImprovement<=0)fallback('Invalid bounded review settings.');
 let best=initial,score=await measure(initial),reason='iteration-limit';const steps=[];
 if(!Number.isFinite(score))fallback('Invalid baseline score.');
 for(let i=0;i<maxIterations;i++){
  signal?.throwIfAborted();
  const candidate=await propose(best,i);signal?.throwIfAborted();
  if(candidate==null){reason='no-candidate';break;}
  const next=await measure(candidate);
  if(!Number.isFinite(next))fallback('Invalid candidate score.');
  const accepted=score-next>=minImprovement;steps.push({iteration:i+1,before:score,after:next,accepted});
  if(!accepted){reason='stalled';break;}
  best=candidate;score=next;
  if(score===0){reason='target-reached';break;}
 }
 return {best,score,steps,reason};
}
const score=m=>m.degenerateTriangles+m.duplicateTriangles+m.isolatedVertices+(m.invalidNormals??0);
function checkRepair(host,expected){
 const {mesh,v}=meshFor(host);
 if(expected&&mesh!==expected)fallback('Selection changed.');
 for(let o=mesh;o;o=o.parent)if(organization.get(o)?.locked||sceneMetadataFor(o)?.locked)fallback('Unlock this object first.');
 if(v.componentMode!=='object'||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||
   levelsFor.has(mesh)||layersFor.has(mesh)||regions.has(mesh.geometry)||v.modifierStacks?.get(mesh.uuid)?.length||mesh.userData.scultaMask?.some(Boolean))
   fallback('Safe cleanup is limited to a static unprotected object; use native topology tools for more complex meshes.');
 if(!mesh.geometry.index)fallback('Use an indexed mesh for cleanup.');
 return {mesh,v};
}
function makeGeometry(data){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(data.positions,3));
 g.setIndex(data.indices);
 for(const [key,attr,width] of [['uvs','uv',2],['colors','color',3],['normals','normal',3]])if(data[key])g.setAttribute(attr,new T.Float32BufferAttribute(data[key],width));
 if(!data.normals)g.computeVertexNormals();
 g.computeBoundingBox();g.computeBoundingSphere();return g;
}
function normalsOnly(data){
 const g=makeGeometry(data);try{g.computeVertexNormals();return {...data,normals:Array.from(g.attributes.normal.array)};}finally{g.dispose();}
}
export async function planCleanup(host,{intent,maxIterations=3,signal}={}){
 if(typeof intent!=='string'||!intent.trim()||intent.length>1000)fallback('State a concrete review goal, e.g. remove duplicate triangles and broken normals.');
 // This is an explicit bounded safe repair policy, not an interpreter of arbitrary text.
 const {mesh,v}=checkRepair(host),geometry=mesh.geometry;
 const guard=watchGeometry(geometry);
 const before=selectedMeshData(mesh,{repair:true}),original=diagnoseMesh(before);
 const result=await boundedImprove(before,{maxIterations,signal,measure:data=>score(diagnoseMesh(data)),propose:data=>{
  const metrics=diagnoseMesh(data);
  if(metrics.degenerateTriangles||metrics.duplicateTriangles||metrics.isolatedVertices)return repairMesh(data).mesh;
  if(metrics.invalidNormals)return normalsOnly(data);
  return null;
 }});
 const after=diagnoseMesh(result.best);
 const risk=['nonManifoldEdges','windingEdges','disconnectedVertexFans'].some(k=>after[k]>original[k])||
   original.intersectionPairs!==null&&after.intersectionPairs!==null&&after.intersectionPairs>original.intersectionPairs;
 const improved=result.best!==before&&!risk;
 const summary={intent,before:original,after:improved?after:original,reason:risk?'geometry-regression':result.reason,steps:result.steps,improved,
  warnings:['Only safe duplicate/degenerate cleanup, unused vertex removal and bad-normal recomputation. No visual aesthetic guarantee.']};
 const candidate=improved?makeGeometry(result.best):null;
 summary.preview={object:mesh.name,objectId:mesh.uuid,action:improved?'insert corrected copy':'none',
  fields:candidate?['index',...Object.keys(candidate.attributes)]:[],affectedFrames:'No keyframe edits',
  guardBytes:guard.bytes,geometryBytes:candidate?[candidate.index,...Object.values(candidate.attributes)].reduce((sum,a)=>sum+(a?.array.byteLength||0),0):0};
 return {v,mesh,geometry,guard,summary,candidate,positions:mesh.geometry.attributes.position,positionVersion:mesh.geometry.attributes.position.version,index:mesh.geometry.index,indexVersion:mesh.geometry.index.version,material:mesh.material};
}
const fresh=(host,p)=>{const {mesh,v}=checkRepair(host,p.mesh);if(v!==p.v||p.guard.changed()||mesh.geometry!==p.geometry||mesh.material!==p.material||mesh.geometry.attributes.position!==p.positions||p.positions.version!==p.positionVersion||mesh.geometry.index!==p.index||p.index.version!==p.indexVersion)fallback('Mesh changed during review; inspect again.');};
export function applyCleanup(host,plan,granted=()=>{}){
 if(!plan?.candidate||!plan.summary.improved)fallback('No verified improvement to apply.');
 fresh(host,plan);granted();fresh(host,plan);
 const copy=new T.Mesh(plan.candidate,plan.material.clone());
 copy.name=(plan.mesh.name||'Mesh')+' corrected';
 try{
  plan.v.placeRetopoCopy(plan.mesh,copy);
  fresh(host,plan);
  const meshId=host.insertMesh(copy,plan.mesh.userData.scultaProvenance);
  plan.candidate=null;
  return {...plan.summary,meshId,originalPreserved:true};
 }catch(e){copy.material.dispose();throw e;}
}
const directions=[
 ['Front',[0,0,1]],['Right',[1,0,0]],['Rear',[0,0,-1]],['Left',[-1,0,0]],['Top',[0,1,0]],['Bottom',[0,-1,0]],
 ['Three quarter',[1,.7,1]],['Wireframe',[1,.7,1],'wire'],['Normals',[1,.7,1],'normal']
];
function canvas(size){const c=document.createElement('canvas');c.width=c.height=size;return c;}
function shot(v,mesh,camera,target,mode,geometry){
 const {renderer,scene,studio}=v,pixels=new Uint8Array(target.width*target.height*4);
 const hidden=[],replaced=[],oldGeometry=mesh.geometry,oldBg=scene.background,prior=renderer.getRenderTarget(),
  viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest();
 const override=mode==='wire'?new T.MeshBasicMaterial({color:0x97dbef,wireframe:true,side:T.DoubleSide}):mode==='normal'?new T.MeshNormalMaterial({side:T.DoubleSide}):mode==='mask'?new T.MeshBasicMaterial({color:0xffffff,toneMapped:false,side:T.DoubleSide}):null;
 const hide=o=>{if(o.visible){hidden.push(o);o.visible=false;}};
 try{
  for(const o of scene.children)if(o!==v.modelRoot&&!o.isLight)hide(o);
  v.modelRoot.traverse(o=>{if(o.isMesh&&(o!==mesh||o.userData.componentOverlay))hide(o);});
  if(geometry)mesh.geometry=geometry;
  if(override){replaced.push([mesh,mesh.material]);mesh.material=override;}
  scene.background=new T.Color(0x19232b);
  // Render-target viewport is already in physical pixels. setViewport()
  // multiplies by the changing desktop/Android preview pixel ratio.
  renderer.setRenderTarget(target);renderer.setScissorTest(false);renderer.clear();
  const draw=()=>renderer.render(scene,camera);if(studio?.reflect)studio.reflect(draw);else draw();
  if(renderer.getContext().isContextLost())fallback('Graphics context lost.');
  renderer.readRenderTargetPixels(target,0,0,target.width,target.height,pixels);
 }finally{
  renderer.setRenderTarget(prior);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);
  scene.background=oldBg;mesh.geometry=oldGeometry;
  for(const [o,m] of replaced)o.material=m;
  for(const o of hidden)o.visible=true;
  override?.dispose();
 }
 const result=new ImageData(target.width,target.height),row=target.width*4;
 for(let y=0;y<target.height;y++)result.data.set(pixels.subarray((target.height-1-y)*row,(target.height-y)*row),y*row);
 return result;
}
export async function captureReview(host,{size=256,signal,expectedMesh,geometry}={}){
 if(![128,256,384,512].includes(size))fallback('Use review panels from 128 to 512 pixels.');
 const {v,mesh}=meshFor(host);
 if(expectedMesh&&mesh!==expectedMesh)fallback('Selection changed.');
 if(!visibleInScene(mesh)||!v.renderer||!v.scene||mesh.isInstancedMesh)fallback('Selected mesh is not available for review rendering.');
 mesh.updateWorldMatrix(true,false);
 const box=new T.Box3().setFromObject(mesh,true),center=box.getCenter(new T.Vector3()),radius=box.getSize(new T.Vector3()).length()/2;
 if(!Number.isFinite(radius)||radius<=0)fallback('Invalid review geometry.');
 const camera=new T.OrthographicCamera(-radius*1.15,radius*1.15,radius*1.15,-radius*1.15,.001,Math.max(radius*20,10));
 const target=new T.WebGLRenderTarget(size,size,{depthBuffer:true,colorSpace:T.SRGBColorSpace});
 const sheet=canvas(size*3);sheet.height=size*3;const ctx=sheet.getContext('2d',{willReadFrequently:true});
 const tiles=[];
 try{
  for(const [i,[label,dir,mode]] of directions.entries()){
   signal?.throwIfAborted();if(host.view()!==v||v.selectedObject!==mesh)fallback('Selection changed.');
   camera.position.copy(center).add(new T.Vector3(...dir).normalize().multiplyScalar(radius*4+1));
   camera.up.set(0,Math.abs(dir[1])===1?0:1,Math.abs(dir[1])===1?-1:0);camera.lookAt(center);camera.updateMatrixWorld();
   const image=shot(v,mesh,camera,target,mode,geometry);
   const x=i%3*size,y=Math.floor(i/3)*size;
   const bg=image.data.slice(0,3);let changed=0;
   for(let p=0;p<image.data.length;p+=4)if(Math.abs(image.data[p]-bg[0])+Math.abs(image.data[p+1]-bg[1])+Math.abs(image.data[p+2]-bg[2])>15)changed++;
   let mask;
   if(!mode&&geometry!==undefined){const flat=shot(v,mesh,camera,target,'mask',geometry);mask=new Uint8Array(size*size);for(let p=0;p<flat.data.length;p+=4)if(flat.data[p]>160&&flat.data[p+1]>160&&flat.data[p+2]>160)mask[p/4]=1;}
   tiles.push({label,visiblePixels:changed,...(mask?{mask}:{})});
   ctx.putImageData(image,x,y);ctx.fillStyle='#10181f';ctx.fillRect(x,y+size-24,size,24);ctx.fillStyle='#ffffff';ctx.font='14px sans-serif';ctx.fillText(label,x+8,y+size-7);
   await yieldFrame();
  }
  signal?.throwIfAborted();
  const blob=await new Promise((ok,bad)=>sheet.toBlob(b=>b?ok(b):bad(Error('Review encoding failed.')),'image/png'));
  signal?.throwIfAborted();return {canvas:sheet,bytes:new Uint8Array(await blob.arrayBuffer()),tiles:tiles.map(({mask,...t})=>t),silhouettes:tiles.filter(t=>t.mask).map(t=>({label:t.label,mask:t.mask})),width:sheet.width,height:sheet.height};
 }finally{target.dispose();}
}
export function compareCleanupRenders(before,after){
 if(before.width!==after.width||before.height!==after.height||!before.tiles.length||before.tiles.length!==after.tiles.length)fallback('Candidate review views mismatch.');
 const rows=before.tiles.filter(t=>!['Wireframe','Normals'].includes(t.label)).map(t=>{
   const other=after.tiles.find(x=>x.label===t.label);if(!other||!Number.isFinite(t.visiblePixels)||!Number.isFinite(other.visiblePixels))fallback('Invalid review measurements.');
   const a=before.silhouettes?.find(x=>x.label===t.label)?.mask,b=after.silhouettes?.find(x=>x.label===t.label)?.mask;
   let deviation;
   if(a&&b&&a.length===b.length){let union=0,xor=0;for(let i=0;i<a.length;i++){union+=a[i]||b[i]?1:0;xor+=a[i]!==b[i]?1:0;}deviation=xor/Math.max(1,union);}
   else deviation=Math.abs(t.visiblePixels-other.visiblePixels)/Math.max(1,t.visiblePixels);
   // Allow a few edge pixels of antialiasing; reject lost or visibly altered silhouette.
   return {label:t.label,before:t.visiblePixels,after:other.visiblePixels,deviation,pass:deviation<=.05};
 });
 return {threshold:.05,views:rows,pass:rows.length>0&&rows.every(r=>r.pass)};
}
export async function reviewCleanup(host,{intent,maxIterations=3,signal,capture=captureReview,onProgress=()=>{}}={}){
 const plan=await planCleanup(host,{intent,maxIterations,signal});
 try{
  signal?.throwIfAborted();fresh(host,plan);onProgress('Rendering original');
  const before=await capture(host,{signal,expectedMesh:plan.mesh,size:128,geometry:plan.geometry});
  signal?.throwIfAborted();fresh(host,plan);
  if(!plan.candidate)return {...plan,reviewBefore:before};
  onProgress('Rendering proposed cleanup');
  const after=await capture(host,{signal,expectedMesh:plan.mesh,geometry:plan.candidate,size:128});
  signal?.throwIfAborted();fresh(host,plan);
  const comparison=compareCleanupRenders(before,after);plan.summary.renderComparison=comparison;
  if(!comparison.pass){
   plan.candidate.dispose();plan.candidate=null;plan.summary.improved=false;plan.summary.reason='render-regression';
   plan.summary.after=plan.summary.before;
  }
  return {...plan,reviewBefore:before,reviewAfter:after};
 }catch(e){plan.candidate?.dispose();throw e;}
}
export function orbitDirections(count){
 if(![8,12,16,24].includes(count))fallback('Choose 8, 12, 16 or 24 turntable frames.');
 return Array.from({length:count},(_,i)=>[Math.sin(2*Math.PI*i/count),.35,Math.cos(2*Math.PI*i/count)]);
}
const yieldFrame=()=>new Promise(resolve=>setTimeout(resolve,0));
export async function captureTurntable(host,{size=128,count=12,fps=8,signal,onProgress=()=>{}}={}){
 const directions=orbitDirections(count);
 if(![128,256,384].includes(size)||![6,8,12].includes(fps))fallback('Use 128/256/384 px and 6/8/12 fps.');
 const {v,mesh}=meshFor(host);
 if(mesh.isSkinnedMesh||mesh.isInstancedMesh||!visibleInScene(mesh)||!v.renderer||!v.scene)fallback('Select a visible static mesh for turntable.');
 mesh.updateWorldMatrix(true,false);
 const box=new T.Box3().setFromObject(mesh,true),center=box.getCenter(new T.Vector3()),radius=box.getSize(new T.Vector3()).length()/2;
 if(!Number.isFinite(radius)||radius<=0)fallback('Invalid turntable geometry.');
 const geometry=mesh.geometry,material=mesh.material,position=geometry.attributes.position,version=position.version,index=geometry.index,indexVersion=index?.version,matrix=mesh.matrixWorld.clone();
 const current=()=>{
  signal?.throwIfAborted();mesh.updateWorldMatrix(true,false);
  if(host.view()!==v||v.selectedObject!==mesh||blocked(v)||mesh.geometry!==geometry||mesh.material!==material||position.version!==version||index?.version!==indexVersion||!matrix.equals(mesh.matrixWorld))fallback('Scene or selection changed during turntable.');
 };
 const camera=new T.OrthographicCamera(-radius*1.15,radius*1.15,radius*1.15,-radius*1.15,.001,Math.max(radius*20,10));
 const target=new T.WebGLRenderTarget(size,size,{depthBuffer:true,colorSpace:T.SRGBColorSpace});
 const frame=canvas(size),ctx=frame.getContext('2d'),encoder=new AnimationPNG(count,fps);
 try{
  for(let i=0;i<count;i++){
   current();camera.position.copy(center).add(new T.Vector3(...directions[i]).normalize().multiplyScalar(radius*4+1));camera.up.set(0,1,0);camera.lookAt(center);camera.updateMatrixWorld();
   ctx.putImageData(shot(v,mesh,camera,target),0,0);
   const blob=await new Promise((ok,bad)=>frame.toBlob(b=>b?ok(b):bad(Error('Turntable frame encoding failed.')),'image/png'));
   current();encoder.add(new Uint8Array(await blob.arrayBuffer()));onProgress((i+1)/count);await yieldFrame();
  }
  current();return {bytes:new Uint8Array(await encoder.finish().arrayBuffer()),count,size,fps,mimeType:'image/png'};
 }finally{target.dispose();}
}
// Keep at most one reviewed candidate per editor. Never silently replan an edit.
const pendingRepair = new WeakMap();
async function reviewRepair(host,apply,granted){
 const {v,mesh}=meshFor(host), pending=pendingRepair.get(v);
 pendingRepair.delete(v);
 if(!apply){
  pending?.dispose();
  const plan=prepareRepair(v);
  if(plan.report.changed)pendingRepair.set(v,plan);
  else plan.dispose();
  return {...plan.report,applied:false};
 }
 const plan=pending || prepareRepair(v);
 try{
  if(!plan.report.changed)return {...plan.report,applied:false};
  if(!pending || mesh!==plan.mesh)throw Error('Stale or missing repair preview. Run the repair plan again.');
  granted();
  plan.apply();
  return {...plan.report,applied:true};
 }finally{plan.dispose();}
}
export const tools=[
 {name:'ai_inspect_topology',description:'Analyse selected mesh flow: poles, quad share, closed edge loops and loops around every joint. With pose, also compare neutral and bent edges and faces. Does not change scene.',properties:{pose:{type:'string',enum:['Squat','Shoulder lift','Elbow bend','Wrist twist','Neck turn','Walk']}},required:[],read:true,run(host,args){const {mesh}=meshFor(host);return {...brief(topology(mesh)),...(args.pose&&{bend:briefBend(bend(mesh,args.pose))})};}},
 {name:'ai_inspect_repair_plan',description:'Plan in-place mesh repair on the selected mesh: collapsed and duplicate faces, cracked identical vertices, mixed or inside-out winding and wrong normals. Reports what it keeps and what still needs a person. Does not change scene.',properties:{},required:[],read:true,run:host=>reviewRepair(host,false)},
 {name:'ai_inspect_repair_apply',description:'Apply the planned repair to the selected mesh itself as one undoable edit. Keeps openings, separate shells, UV seams, weights, morphs and locked regions.',properties:{},required:[],read:false,run:(host,args,granted)=>reviewRepair(host,true,granted)},
 {name:'ai_inspect_quality',description:'Read selected mesh objective geometry, material and UV warnings against stated intent; not a neural visual critique.',properties:{intent:{type:'string',maxLength:1000},constraints:{type:'string',maxLength:4096}},required:[],read:true,run:qualityTool},
 {name:'ai_inspect_views',description:'Render actual selected mesh front/right/rear/left/top/bottom/three-quarter/wireframe/normal contact sheet. Returns PNG.',properties:{size:{type:'integer',enum:[128,256,384]}},required:[],read:true,async run(host,args,granted){const r=await captureReview(host,args);granted();if(r.bytes.length>4*1024*1024)fallback('Review PNG exceeds MCP output limit. Use a lower resolution.');return {mimeType:'image/png',encoding:'base64',data:bytesToBase64(r.bytes),width:r.width,height:r.height,tiles:r.tiles};}},
 {name:'ai_inspect_cleanup_plan',description:'Evaluate bounded safe cleanup on a detached mesh and compare before/after geometry diagnostics. Does not change scene.',properties:{intent:{type:'string',maxLength:1000},maxIterations:{type:'integer',minimum:1,maximum:7}},required:['intent'],read:true,async run(host,args){const plan=await reviewCleanup(host,args);try{return plan.summary;}finally{plan.candidate?.dispose();}}},
 {name:'ai_inspect_cleanup_apply',description:'Insert an objectively improved repaired copy in one undoable edit, keeping the original. Rejects regression, stale target and unsupported protected meshes.',properties:{intent:{type:'string',maxLength:1000},maxIterations:{type:'integer',minimum:1,maximum:7}},required:['intent'],read:false,async run(host,args,granted){const plan=await reviewCleanup(host,args);try{return plan.summary.improved?applyCleanup(host,plan,granted):plan.summary;}finally{plan.candidate?.dispose();}}}
];
function qualityTool(host,args){
 const report=qualityReport(host,args.intent,args.constraints);
 try{
  const findings=surface(host.view().selectedObject);
  report.surface=Object.fromEntries(Object.entries(findings).map(([key,value])=>[key,Array.isArray(value)?{count:value.length,examples:value.slice(0,8)}:value]));
 }catch(error){report.surface={untested:error.message};}
 return report;
}
function element(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
export function mount(root,host){
 const help=element('p','Review actual geometry and material views. Safe cleanup tests detached candidates against measurable topology defects; aesthetic judgment remains with you.');
 const intent=element('input');intent.value='Remove duplicate or collapsed triangles and invalid normals';intent.maxLength=1000;intent.setAttribute('aria-label','Review intent');
 const constraints=element('textarea');constraints.value='{}';constraints.maxLength=4096;constraints.setAttribute('aria-label','Explicit review constraints JSON');
 const turn=element('button','Render silent turntable'),saveTurn=element('button','Save turntable APNG');
 const review=element('button','Inspect mesh and views'),propose=element('button','Preview safe cleanup'),apply=element('button','Insert verified cleanup copy'),cancel=element('button','Cancel review'),save=element('button','Save review PNG');
 for(const b of [review,turn,saveTurn,propose,apply,cancel,save])b.type='button';
 const status=element('p'),output=element('pre'),images=element('div');status.setAttribute('role','status');
 status.textContent='No inspection yet.';apply.disabled=cancel.disabled=save.disabled=saveTurn.disabled=true;
 let plan=null,controller=null,captured=null,turntable=null,previewUrl=null;
 function disposePlan(){plan?.candidate?.dispose();plan=null;apply.disabled=true;}
 const work=async fn=>{
  if(controller)return;controller=new AbortController();review.disabled=turn.disabled=propose.disabled=apply.disabled=true;cancel.disabled=false;
  try{await fn(controller.signal);}catch(e){status.textContent=e.message;host.notify?.(e.message,true);}
  finally{controller=null;cancel.disabled=true;review.disabled=turn.disabled=propose.disabled=false;apply.disabled=!plan?.candidate;}
 };
 function addImage(label,r){images.append(element('p',label),r.canvas);}
 review.onclick=()=>work(async signal=>{
  disposePlan();images.replaceChildren();save.disabled=true;
  output.textContent=JSON.stringify(qualityReport(host,intent.value,constraints.value),null,2);
  captured=await captureReview(host,{signal});addImage('Selected mesh',captured);
  save.disabled=false;status.textContent='Nine real rendered diagnostics; no changes made.';
 });
 propose.onclick=()=>work(async signal=>{
  disposePlan();images.replaceChildren();save.disabled=true;
  const next=await reviewCleanup(host,{intent:intent.value,signal,onProgress:message=>status.textContent=message});
  try{
   output.textContent=JSON.stringify(next.summary,null,2);
   captured=next.reviewBefore;addImage('Before',captured);
   if(next.reviewAfter)addImage('Proposed after',next.reviewAfter);
   fresh(host,next);plan=next;save.disabled=false;
   status.textContent=next.summary.improved?'An improvement was measured. Inspect both renders, then apply if appropriate.':'Stopped: '+next.summary.reason+'. Scene unchanged.';
  }catch(e){next.candidate?.dispose();throw e;}
 });
 apply.onclick=()=>{try{
   if(!plan?.candidate)return;
   // Explicit press after before/after inspection; no automatic destructive edits.
   applyCleanup(host,plan);status.textContent='Safe cleanup copy inserted. Undo removes only the copy; the original is unchanged.';disposePlan();
  }catch(e){status.textContent=e.message;disposePlan();host.notify?.(e.message,true);}};
 turn.onclick=()=>work(async signal=>{
  disposePlan();images.replaceChildren();saveTurn.disabled=true;turntable=null;
  if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}
  turntable=await captureTurntable(host,{signal,onProgress:p=>{status.textContent='Rendering turntable '+Math.round(p*100)+'%';}});
  previewUrl=URL.createObjectURL(new Blob([turntable.bytes],{type:'image/png'}));
  const img=element('img');img.alt='Animated turntable, actual rendered mesh';img.src=previewUrl;images.append(img);saveTurn.disabled=false;
  status.textContent='Turntable ready: '+turntable.count+' frames, '+turntable.fps+' fps. Silent APNG.';
 });
 saveTurn.onclick=async()=>{try{await host.exportFile('ai-turntable.png','image/png',turntable.bytes);}catch(e){status.textContent=e.message;}};
 cancel.onclick=()=>controller?.abort();
 save.onclick=async()=>{try{await host.exportFile('ai-review.png','image/png',captured.bytes);}catch(e){status.textContent=e.message;}};
 root.append(help,intent,element('p','Optional explicit JSON checks, e.g. {"dimensions":[2,3,4],"maxTriangles":12000,"requiredMaps":["map"]}'),constraints,review,turn,propose,apply,cancel,save,saveTurn,status,output,images);
}
