// Calibrated foreground reconstruction. No external uploads without explicit consent.
import {jobRequest} from './ai-contract.mjs';
import {diagnoseMesh,intersectingComponents,removeIntersectingComponent,diagnoseRigPose,auditRigLodCandidate,repairMesh,repairWinding,selectedMeshData,fillPlanarHoles,makeLodCopy,makeVerifiedQuadCage} from './ai-geometry.mjs';
const CAMERAS=['front','back','right','left','top','bottom'];
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA=/^[0-9a-f]{64}$/;
function check(ok,message){if(!ok)throw Error(message);}
export function reconstructionRequest({views,bounds,resolution=32,seed=0,files,project,idempotencyKey,consent=false,provider='local-visual-hull'}){
  check(consent===true,'Remote processing consent required for references.');
  check(Array.isArray(bounds)&&bounds.length===3&&bounds.every(v=>Number.isFinite(v)&&v>=.001&&v<=1000),'Enter positive dimensions (0.001-1000).');
  check(['local-visual-hull','triposr'].includes(provider),'Unknown reconstruction provider.');
  check(Array.isArray(views)&&views.length>=1&&views.length<=6,'Select 1-6 calibrated orthographic images.');
  check(provider!=='triposr'||views.length===1,'TripoSR supports single-image reconstruction only.');
  check(Number.isInteger(resolution)&&resolution>=8&&resolution<=48,'Resolution must be 8-48.');
  const directions=new Set();
  const inputViews=views.map(v=>{
    check(v&&CAMERAS.includes(v.direction)&&!directions.has(v.direction),'Invalid or repeated camera direction.');
    directions.add(v.direction);
    check(typeof v.file==='string'&&ID.test(v.file)&&SHA.test(files?.[v.file]??''),'Missing or invalid image file hash.');
    const view={direction:v.direction,file:v.file};
    if(v.calibration!==undefined){check(v.calibration==='color-frame'&&provider==='local-visual-hull','Colored frame calibration requires the visual hull provider.');view.calibration=v.calibration;}
    if(v.background!==undefined){
      check(Array.isArray(v.background)&&v.background.length===3&&v.background.every(x=>Number.isInteger(x)&&x>=0&&x<=255),'Background color requires 3 bytes.');
      check(Number.isFinite(v.tolerance??20)&&(v.tolerance??20)>=0&&(v.tolerance??20)<=255,'Invalid background tolerance.');
      Object.assign(view,{background:v.background,tolerance:v.tolerance??20});
    }
    return view;
  });
  return jobRequest({provider,operation:views.length===1?'image-to-3d':'multiview-to-3d',
    input:{views:inputViews,bounds,resolution},seed,files:Object.fromEntries(inputViews.map(v=>[v.file,files[v.file]])),project,idempotencyKey,consent});
}

export function stereoRequest({stereo,seed=0,files,project,idempotencyKey,consent=false}){
  check(consent===true,'Remote processing consent required for references.');
  check(stereo&&typeof stereo==='object','Provide calibrated stereo parameters.');
  const {left,right,fx,fy,cx,cy,baseline,minDisparity=1,maxDisparity=48,autoVerticalRegistration=false,partners=[]}=stereo;
  check(left!==right&&[left,right].every(v=>typeof v==='string'&&ID.test(v)&&SHA.test(files?.[v]??'')),'Provide two distinct stereo image files.');
  for(const [k,v,min,max] of [['fx',fx,1,1e5],['fy',fy,1,1e5],['cx',cx,0,383],['cy',cy,0,383],['baseline',baseline,1e-5,1e3]])check(Number.isFinite(v)&&v>=min&&v<=max,'Invalid stereo '+k+'.');
  const cameraKeys=new Set([left,right]);
  const rangeOK=(lo,hi)=>Number.isInteger(lo)&&Number.isInteger(hi)&&lo>=1&&lo<hi&&hi<=64;
  check(rangeOK(minDisparity,maxDisparity),'Invalid disparity range.');
  check(typeof autoVerticalRegistration==='boolean','Invalid stereo registration setting.');
  check(Array.isArray(partners)&&partners.length<=2,'Use at most two additional rectified partner cameras.');
  const extra=partners.map(p=>{
    check(p&&typeof p.right==='string'&&ID.test(p.right)&&SHA.test(files?.[p.right]??'')&&!cameraKeys.has(p.right),'Stereo camera files must be distinct.');
    cameraKeys.add(p.right);
    const {right,baseline,minDisparity=1,maxDisparity=48,autoVerticalRegistration=false}=p;
    check(Number.isFinite(baseline)&&baseline>=1e-5&&baseline<=1e3&&rangeOK(minDisparity,maxDisparity)&&typeof autoVerticalRegistration==='boolean','Invalid stereo partner calibration.');
    return {right,baseline,minDisparity,maxDisparity,...(autoVerticalRegistration?{autoVerticalRegistration}: {})};
  });
  return jobRequest({provider:'local-calibrated-stereo',operation:'multiview-to-3d',input:{stereo:{left,right,fx,fy,cx,cy,baseline,minDisparity,maxDisparity,...(autoVerticalRegistration?{autoVerticalRegistration}:{}),...(extra.length?{partners:extra}:{})}},seed,files:Object.fromEntries([...cameraKeys].map(k=>[k,files[k]])),project,idempotencyKey,consent});
}

export function stereoGroupRequest({groups,voxelSize,volume,seed=0,files,project,idempotencyKey,consent=false}){
  check(consent===true,'Remote processing consent required for references.');
  if(volume!==undefined){
    check(volume&&['min','max'].every(k=>Array.isArray(volume[k])&&volume[k].length===3&&volume[k].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e5)),'Invalid volume bounds.');
    const spans=volume.max.map((x,i)=>x-volume.min[i]);check(spans.every(x=>x>=1e-5&&x<=1e4),'Invalid volume bounds.');
    check(Number.isInteger(volume.resolution)&&volume.resolution>=8&&volume.resolution<=48,'Volume resolution must be 8–48.');
    check(Number.isFinite(volume.truncation)&&volume.truncation>=Math.max(...spans)/(volume.resolution-1)&&volume.truncation<=Math.max(...spans),'Invalid volume truncation.');
    check(volume.integration===undefined||['narrow-band','observed-free-space'].includes(volume.integration),'Invalid volume integration mode.');
  }else check(Number.isFinite(voxelSize)&&voxelSize>=1e-6&&voxelSize<=1000,'Invalid fusion voxel size.');
  check(Array.isArray(groups)&&groups.length>=2&&groups.length<=(volume!==undefined?8:4),'Use 2–4 calibrated stereo groups (up to 8 for observed volume).');
  const mergedFiles={};
  const calibrated=groups.map(g=>{
    if(g?.landmarks!==undefined){
      check(g.cameraToWorld===undefined,'Provide explicit extrinsics or landmarks, not both.');
      const lm=g.landmarks;
      if(lm?.referencePoints!==undefined){
        check(lm.imagePoints===undefined&&lm.cameraPoints===undefined,'Provide one landmark matching method.');
        const ref=lm.referenceFile;
        check(typeof ref==='string'&&ID.test(ref)&&SHA.test(files?.[ref]??'')&&ref!==g.stereo?.left,'Missing anchor reference image.');
        const validPoints=(a,d)=>Array.isArray(a)&&a.length>=8&&a.length<=32&&a.every(p=>Array.isArray(p)&&p.length===d&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5&&(d!==2||v>=0&&v<=383)));
        check(validPoints(lm.referencePoints,2)&&validPoints(lm.worldPoints,3)&&lm.referencePoints.length===lm.worldPoints.length&&(lm.targetHints===undefined||validPoints(lm.targetHints,2)&&lm.targetHints.length===lm.referencePoints.length),'Provide 8–32 reference/world anchors and optional target hints.');
        check(Number.isInteger(lm.radius)&&lm.radius>=4&&lm.radius<=64&&Number.isFinite(lm.threshold)&&lm.threshold>=.05&&lm.threshold<=5,'Invalid anchor radius or reprojection threshold.');
        const pair=stereoRequest({stereo:g.stereo,seed,files,project,idempotencyKey,consent});Object.assign(mergedFiles,pair.files,{[ref]:files[ref]});
        return {stereo:pair.input.stereo,landmarks:{referenceFile:ref,referencePoints:lm.referencePoints.map(p=>[...p]),worldPoints:lm.worldPoints.map(p=>[...p]),...(lm.targetHints?{targetHints:lm.targetHints.map(p=>[...p])}:{}),radius:lm.radius,threshold:lm.threshold}};
      }

      const pixel=lm?.imagePoints!==undefined;
      check(!(pixel&&lm?.cameraPoints!==undefined),'Provide pixel landmarks or metric camera points, not both.');
      const key=pixel?'imagePoints':'cameraPoints',min=lm.estimateIntrinsics===true?10:pixel?8:4,max=pixel?32:24;
      check(lm.estimateIntrinsics===undefined||lm.estimateIntrinsics===false||pixel&&lm.estimateIntrinsics===true,'Intrinsic calibration requires pixel/world target points.');
      check(lm&&[key,'worldPoints'].every(k=>Array.isArray(lm[k])&&lm[k].length>=min&&lm[k].length<=max&&lm[k].every(p=>Array.isArray(p)&&p.length===(k==='imagePoints'?2:3)&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5&&(k!=='imagePoints'||v>=0&&v<=383))))&&lm[key].length===lm.worldPoints.length,'Provide finite calibrated image/world or metric landmark pairs.');
      check(Number.isFinite(lm.threshold)&&lm.threshold>=(pixel?.05:1e-6)&&lm.threshold<=(pixel?5:10),'Invalid landmark residual threshold.');
      for(const cloud of [lm[key],lm.worldPoints]){
        const distinct=cloud.every((p,i)=>cloud.slice(i+1).every(q=>Math.hypot(...p.map((x,k)=>x-q[k]))>=Math.max(1e-8,pixel?0:lm.threshold*.01)));
        check(distinct,'Provide distinct landmark locations; repeated points cannot inflate consensus.');
      }
      const pair=stereoRequest({stereo:lm.estimateIntrinsics===true?{fx:120,fy:120,cx:0,cy:0,...g.stereo}:g.stereo,seed,files,project,idempotencyKey,consent});Object.assign(mergedFiles,pair.files);
      return {stereo:pair.input.stereo,landmarks:{...(lm.estimateIntrinsics===true?{estimateIntrinsics:true}:{}),[key]:lm[key].map(p=>[...p]),worldPoints:lm.worldPoints.map(p=>[...p]),threshold:lm.threshold}};
    }
    const t=g?.cameraToWorld;
    check(t&&Array.isArray(t.rotation)&&t.rotation.length===9&&Array.isArray(t.translation)&&t.translation.length===3&&[...t.rotation,...t.translation].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5),'Invalid camera-to-world extrinsics.');
    const r=t.rotation;
    const orthogonal=[0,1,2].every(a=>[0,1,2].every(b=>Math.abs([0,1,2].reduce((v,j)=>v+r[j*3+a]*r[j*3+b],0)-(a===b?1:0))<=1e-5));
    const det=r[0]*(r[4]*r[8]-r[5]*r[7])-r[1]*(r[3]*r[8]-r[5]*r[6])+r[2]*(r[3]*r[7]-r[4]*r[6]);
    check(orthogonal&&Math.abs(det-1)<1e-5,'Camera rotation must be orthonormal and right-handed.');
    const pair=stereoRequest({stereo:g.stereo,seed,files,project,idempotencyKey,consent});
    Object.assign(mergedFiles,pair.files);
    return {stereo:pair.input.stereo,cameraToWorld:{rotation:[...r],translation:[...t.translation]}};
  });
  check(Object.keys(mergedFiles).length<=(volume!==undefined?32:16),'Too many calibrated reference files.');
  return jobRequest({provider:'local-calibrated-stereo',operation:'multiview-to-3d',input:{groups:calibrated,...(volume!==undefined?{volume:{min:[...volume.min],max:[...volume.max],resolution:volume.resolution,truncation:volume.truncation,...(volume.integration?{integration:volume.integration}:{})}}:{voxelSize})},seed,files:mergedFiles,project,idempotencyKey,consent});
}
export function measuredDepthRequest({depthViews,volume,seed=0,files,project,idempotencyKey,consent=false}){
  check(consent===true,'Remote processing consent required for references.');
  check(volume&&['min','max'].every(k=>Array.isArray(volume[k])&&volume[k].length===3&&volume[k].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5)),'Invalid volume bounds.');
  const spans=volume.max.map((v,i)=>v-volume.min[i]);check(spans.every(v=>v>=1e-5&&v<=1e4),'Invalid volume bounds.');
  check(Number.isInteger(volume.resolution)&&volume.resolution>=8&&volume.resolution<=48,'Volume resolution must be 8–48.');
  check(Number.isFinite(volume.truncation)&&volume.truncation>=Math.max(...spans)/(volume.resolution-1)&&volume.truncation<=Math.max(...spans),'Invalid volume truncation.');
  check(volume.integration===undefined||['narrow-band','observed-free-space'].includes(volume.integration),'Invalid volume integration mode.');
  check(Array.isArray(depthViews)&&depthViews.length>=1&&depthViews.length<=8,'Provide 1–8 calibrated depth images.');
  const seen=new Set(),refs={};
  const views=depthViews.map(v=>{
    const depthFile=v?.depthFile;check(typeof depthFile==='string'&&ID.test(depthFile)&&SHA.test(files?.[depthFile]??'')&&!seen.has(depthFile),'Missing or repeated depth image.');seen.add(depthFile);refs[depthFile]=files[depthFile];
    for(const [key,min,max] of [['depthScale',1e-6,1000],['fx',1,1e5],['fy',1,1e5],['cx',0,383],['cy',0,383]])check(Number.isFinite(v[key])&&v[key]>=min&&v[key]<=max,'Invalid depth '+key+'.');
    const t=v.cameraToWorld,r=t?.rotation;
    check(Array.isArray(r)&&r.length===9&&Array.isArray(t.translation)&&t.translation.length===3&&[...r,...t.translation].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e5),'Invalid depth camera extrinsics.');
    const orthogonal=[0,1,2].every(a=>[0,1,2].every(b=>Math.abs([0,1,2].reduce((x,j)=>x+r[j*3+a]*r[j*3+b],0)-(a===b?1:0))<=1e-5));
    const det=r[0]*(r[4]*r[8]-r[5]*r[7])-r[1]*(r[3]*r[8]-r[5]*r[6])+r[2]*(r[3]*r[7]-r[4]*r[6]);
    check(orthogonal&&Math.abs(det-1)<1e-5,'Depth camera rotation must be right-handed.');
    if(v.colorFile!==undefined){check(typeof v.colorFile==='string'&&ID.test(v.colorFile)&&SHA.test(files?.[v.colorFile]??''),'Missing color reference.');refs[v.colorFile]=files[v.colorFile];}
    return {depthFile,depthScale:v.depthScale,fx:v.fx,fy:v.fy,cx:v.cx,cy:v.cy,cameraToWorld:{rotation:[...r],translation:[...t.translation]},...(v.colorFile!==undefined?{colorFile:v.colorFile}:{})};
  });
  return jobRequest({provider:'local-calibrated-stereo',operation:'multiview-to-3d',input:{depthViews:views,volume:{min:[...volume.min],max:[...volume.max],resolution:volume.resolution,truncation:volume.truncation,...(volume.integration?{integration:volume.integration}:{})}},seed,files:refs,project,idempotencyKey,consent});
}
export function confidenceColors(data,confidence){
  const v=confidence?.observedVertexFraction;
  check(confidence?.version===1&&Array.isArray(v)&&v.length===data.positions.length/3&&v.every(n=>Number.isFinite(n)&&n>=0&&n<=1),'Invalid confidence data.');
  return v.flatMap(n=>[1-.92*n,.08+.82*n,.05+.17*n]);
}
function projectId(host){
  const raw=host.project?.()??'default';
  check(typeof raw==='string'&&ID.test(raw),'Project identifier is not valid for worker jobs.');return raw;
}
function key(){
  const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);
  return 'recon-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
const string={type:'string'},json={type:'string',maxLength:65536};
export const tools=[{
  name:'ai_reconstruct_submit',description:'Start calibrated silhouette reconstruction from already uploaded reference hashes. Requires explicit consent; hidden surfaces are uncertain. Views JSON: [{direction,file,background?,tolerance?,calibration?}], file hashes JSON keyed by file; bounds JSON [width,height,depth].',
  properties:{views:json,bounds:json,files:json,provider:{type:'string',enum:['local-visual-hull','triposr']},resolution:{type:'integer',minimum:8,maximum:48},seed:{type:'integer',minimum:0,maximum:2147483647},idempotencyKey:string,consent:{type:'boolean'}},
  required:['views','bounds','files','idempotencyKey','consent'],read:false,
  async run(host,args,granted){
    check(host.jobs,'Configure worker first.');
    const request=reconstructionRequest({...args,views:JSON.parse(args.views),bounds:JSON.parse(args.bounds),files:JSON.parse(args.files),project:projectId(host)});
    granted();return host.jobs.submit(request);
  }
},{
  name:'ai_stereo_submit',description:'Start calibrated rectified stereo surface reconstruction. Stereo JSON specifies left/right file IDs, fx/fy/cx/cy pixels, baseline in world units, minDisparity and maxDisparity. Or use groups JSON: [{stereo,cameraToWorld:{rotation:[9 row-major values],translation:[x,y,z]}}] with voxelSize, or volume JSON {min:[x,y,z],max:[x,y,z],resolution:8–48,truncation:world units} for observed TSDF. Alternatively depthViews JSON [{depthFile,depthScale,fx,fy,cx,cy,cameraToWorld,colorFile?}] with volume accepts 1–8 calibrated 16-bit metric depth PNGs; zero means unknown. Explicit upload consent required.',
  properties:{stereo:json,groups:json,depthViews:json,volume:json,voxelSize:{type:'number',minimum:0.000001,maximum:1000},files:json,seed:{type:'integer',minimum:0,maximum:2147483647},idempotencyKey:string,consent:{type:'boolean'}},
  required:['files','idempotencyKey','consent'],read:false,
  async run(host,args,granted){
    check(host.jobs,'Configure worker first.');
    check([args.stereo,args.groups,args.depthViews].filter(x=>typeof x==='string').length===1,'Provide stereo, calibrated groups or measured depth views, not multiple sources.');
    check(args.volume===undefined||typeof args.groups==='string'||typeof args.depthViews==='string','Volume fusion requires calibrated groups or measured depth views.');

    const options={...args,files:JSON.parse(args.files),project:projectId(host)};
    const request=args.depthViews?measuredDepthRequest({...options,depthViews:JSON.parse(args.depthViews),volume:JSON.parse(args.volume)}):args.groups?stereoGroupRequest({...options,groups:JSON.parse(args.groups),volume:args.volume===undefined?undefined:JSON.parse(args.volume)}):stereoRequest({...options,stereo:JSON.parse(args.stereo)});
    granted();return host.jobs.submit(request);
  }
},{
  name:'ai_reconstruct_apply',description:'Insert validated reconstruction mesh from a completed worker job as one undoable scene edit.',
  properties:{id:string},required:['id'],read:false,
  async run(host,{id},granted){
    check(host.jobs,'Configure worker first.');
    const {applyAiResult}=await import('./ai-mesh-result.mjs');
    const beforeProject=projectId(host);
    const status=await host.jobs.status(id);
    check(['local-visual-hull','triposr','local-calibrated-stereo'].includes(status.manifest?.provenance.provider),'Not a supported reconstruction result.');
    return applyAiResult(host,status,()=>{check(beforeProject===projectId(host),'Project changed before insertion.');granted();});
  }
},{
  name:'ai_mesh_diagnose',description:'Read selected mesh topology and normal diagnostics. Intersection scan is bounded and reports unchecked for >2000 triangles.',
  properties:{},required:[],read:true,
  run(host){return diagnoseMesh(selectedMeshData(host.view()?.selectedObject));}
},{
  name:'ai_rig_pose_diagnose',description:'Read selected rigged mesh current-pose topology, skin-weight normalization, bone references, morph data and deformation strain. Does not mutate the selected mesh or skeleton.',
  properties:{},required:[],read:true,
  async run(host){const v=host.view(),source=v?.selectedObject;const report=await diagnoseRigPose(source);check(v===host.view()&&source===v.selectedObject,'Selection changed during inspection.');return report;}
},{
  name:'ai_rig_lod_audit',description:'Audit read-only decimated rig candidate on current and two isolated sampled joint poses. Does not insert a mesh or modify live rig.',
  properties:{ratio:{type:'number',minimum:.2,maximum:.9},maxError:{type:'number',minimum:.00001,maximum:.1}},required:[],read:true,
  async run(host,args){const v=host.view(),source=v?.selectedObject;const report=await auditRigLodCandidate(source,args,{clips:v?.importedClips??[]});check(source===v.selectedObject&&v===host.view(),'Selection changed during inspection.');return report;}
},{
  name:'ai_rig_lod_copy',description:'Create verified reduced copy of a registered simple rig, preserving retained weights and native bone animation. Refuses morph/follower rigs and unsupported source state.',
  properties:{ratio:{type:'number',minimum:.2,maximum:.9},maxError:{type:'number',minimum:.00001,maximum:.1}},required:[],read:false,
  async run(host,args,granted){
    const v=host.view(),source=v?.selectedObject,state=v?.riggedMeshes?.get(source),g=source?.geometry,project=projectId(host);
    check(source?.isSkinnedMesh&&state&&g?.index&&v.modelRoot&&typeof v.captureRetopoRig==='function'&&typeof v.insertLibraryMesh==='function','Select a registered editable indexed rig.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    check(!source.morphTargetInfluences?.length&&!Object.keys(g.morphAttributes??{}).length&&!source.userData.scultaFollowers?.length,'Morph or follower rigs require authored LOD workflow.');
    const n=g.attributes.position?.count,allowed={position:3,normal:3,uv:2,color:3,skinIndex:4,skinWeight:4};
    check(Number.isInteger(n)&&n>=3&&n<=10000&&g.index.count>=3&&g.index.count<=30000,'Rig LOD supports up to 10,000 vertices and triangles.');
    check(source.skeleton?.bones.length>0&&source.skeleton.bones.length<=256,'Rig LOD supports 1–256 bones.');
    check(!Array.isArray(source.material)&&!g.groups.length&&source.material?.isMaterial,'Grouped or multi-material rigs require authored LOD design.');
    check(Object.entries(g.attributes).every(([name,attr])=>allowed[name]===attr.itemSize&&attr.count===n)&&g.attributes.skinIndex&&g.attributes.skinWeight,'Unsupported rig attribute bounds.');
    const [T,{poseSnapshot},{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('../vendor/three/build/three.module.js'),import('./skinned-pose-diagnostic.mjs'),import('./multires.mjs'),import('./sculpt-layers.mjs'),import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const snapshot=poseSnapshot(source,{world:true}),buffers=Object.entries(g.attributes).map(([name,attr])=>[name,attr,Array.from({length:attr.count*attr.itemSize},(_,i)=>attr.getComponent(Math.floor(i/attr.itemSize),i%attr.itemSize))]),idx=Array.from(g.index.array);
    const exact=()=>{
      check(v===host.view()&&source===v.selectedObject&&state===v.riggedMeshes.get(source)&&g===source.geometry&&project===projectId(host)&&snapshot(),'Rig or pose changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(g)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent)check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked,'Unlock this rig first.');
      check(idx.length===g.index.count&&idx.every((x,i)=>x===g.index.getX(i))&&buffers.length===Object.keys(g.attributes).length&&buffers.every(([name,attr,values])=>g.attributes[name]===attr&&values.length===attr.count*attr.itemSize&&values.every((x,i)=>x===attr.getComponent(Math.floor(i/attr.itemSize),i%attr.itemSize))),'Rig geometry changed.');
    };
    exact();const result=await auditRigLodCandidate(source,args,{forCopy:true,clips:v.importedClips??[]});check(result.acceptable&&result.candidateGeometry,'LOD candidate failed sampled deformation checks.');
    const {candidateGeometry:geometry,retainedVertices:ids,...report}=result;
    let copy=null;
    try{
      exact();
      copy=new T.SkinnedMesh(geometry,source.material.clone());copy.name=(source.name||'Rig').slice(0,95)+' rig LOD';
      copy.userData.scultaRetopoRigSource=v.animationObjectId(source);
      const captured=v.captureRetopoRig(copy,geometry),payload=captured.payload.source;
      const skinIndices=Uint16Array.from(ids.flatMap(i=>Array.from(payload.skinIndices.slice(4*i,4*i+4))));
      const skinWeights=Float32Array.from(ids.flatMap(i=>Array.from(payload.skinWeights.slice(4*i,4*i+4))));
      granted();exact();check(captured.stillCurrent(),'Rig tracks changed.');
      const prepareRig=captured.finish({skinIndices,skinWeights});
      v.placeRetopoCopy(source,copy);v.insertLibraryMesh(copy,prepareRig);
      host.checkpoint?.();return {uuid:copy.uuid,...report};
    }catch(e){if(!copy?.parent){geometry.dispose();copy?.material.dispose();}throw e;}
  }
},{
  name:'ai_mesh_repair_copy',description:'Insert a repaired static mesh copy; remove duplicate/degenerate triangles and compact vertices. Refuses rigged, textured and specialized editor data. Original remains unchanged.',
  properties:{},required:[],read:false,
  async run(host,args,granted){
    const source=host.view()?.selectedObject;
    const result=repairMesh(selectedMeshData(source,{repair:true}));
    const [{createAiMesh},THREE]=await Promise.all([import('./ai-mesh-result.mjs'),import('../vendor/three/build/three.module.js')]);
    const mesh=createAiMesh(result.mesh,THREE);
    try{
      source.updateWorldMatrix(true,false);
      const root=host.view()?.modelRoot;
      if(root?.matrixWorld){
        root.updateWorldMatrix(true,false);
        new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(source.matrixWorld).decompose(mesh.position,mesh.quaternion,mesh.scale);
      }else{mesh.position.copy(source.position);mesh.quaternion.copy(source.quaternion);mesh.scale.copy(source.scale);}
      granted();
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      return {uuid,before:result.before,after:result.after,warnings:result.warnings};
    }catch(e){mesh.geometry.dispose();mesh.material.dispose();throw e;}
  }
},{
  name:'ai_mesh_fill_hole_copy',description:'After explicit confirmation, cap one isolated simple planar boundary or all (up to four) confirmed unintended rims on a small untextured static mesh, producing a separate undoable copy. Optional allowMildWarp accepts bounded warp up to 3%. Rejects UV/rig data or uncertain topology.',
  properties:{confirmHole:{type:'boolean'},allHoles:{type:'boolean'},allowMildWarp:{type:'boolean'}},required:['confirmHole'],read:false,
  async run(host,{confirmHole,allHoles=false,allowMildWarp=false},granted){
    check(confirmHole===true,'Confirm that this open rim is an unintended hole.');
    const v=host.view(),source=v?.selectedObject,geometry=source?.geometry;
    check(source?.isMesh&&geometry?.index&&v.modelRoot&&typeof v.placeRetopoCopy==='function','Select an indexed static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    const data=selectedMeshData(source,{repair:true}),beforeProject=projectId(host);
    const [{createAiMesh},THREE,{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('./ai-mesh-result.mjs'),import('../vendor/three/build/three.module.js'),
      import('./multires.mjs'),import('./sculpt-layers.mjs'),import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const exact=()=>{
      check(beforeProject===projectId(host)&&v===host.view()&&source===v.selectedObject&&geometry===source.geometry,'Selection or project changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(geometry)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent){const id=o.userData?.scultaAnimationId;check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked,'Unlock this object first.');check(!id||!v.animationTracks?.get(id)?.keyframes?.length,'Animated objects require native repair.');}
      check(data.indices.length===geometry.index.count&&data.indices.every((x,i)=>x===geometry.index.getX(i)),'Geometry changed during repair.');
      const live=selectedMeshData(source,{repair:true});
      check(['positions','uvs','colors','normals'].every(name=>{
        const saved=data[name],now=live[name];
        return saved===undefined?now===undefined:now!==undefined&&saved.length===now.length&&saved.every((x,i)=>x===now[i]);
      })&&JSON.stringify(data.materials)===JSON.stringify(live.materials),'Geometry attributes changed during repair.');
    };
    exact();const result=await fillPlanarHoles(data,{maxLoops:allHoles===true?4:1,allowMildWarp:allowMildWarp===true});exact();
    const mesh=createAiMesh({...result.mesh,name:(source.name||'Mesh').slice(0,100)+' capped copy'},THREE);
    try{
      granted();exact();v.placeRetopoCopy(source,mesh);
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      return {uuid,before:result.before,after:result.after,closedLoops:result.closedLoops,maxRelativeWarp:result.maxRelativeWarp,addedTriangles:result.addedTriangles,warnings:result.warnings};
    }catch(e){mesh.geometry.dispose();mesh.material.dispose();throw e;}
  }
},{
  name:'ai_mesh_winding_copy',description:'Repair inconsistent shared-edge winding on a static indexed mesh copy, preserving original vertex and face data. Does not infer outward orientation; rejects rigged/protected data.',
  properties:{},required:[],read:false,
  async run(host,args,granted){
    const v=host.view(),source=v?.selectedObject,geometry=source?.geometry;
    check(source?.isMesh&&geometry?.index&&v.modelRoot&&typeof v.placeRetopoCopy==='function','Select an indexed static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    const data=selectedMeshData(source,{repair:true}),beforeProject=projectId(host);
    const [{createAiMesh},THREE,{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('./ai-mesh-result.mjs'),import('../vendor/three/build/three.module.js'),
      import('./multires.mjs'),import('./sculpt-layers.mjs'),import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const exact=()=>{
      check(beforeProject===projectId(host)&&v===host.view()&&source===v.selectedObject&&geometry===source.geometry,'Selection or project changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(geometry)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent){const id=o.userData?.scultaAnimationId;check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked,'Unlock this object first.');check(!id||!v.animationTracks?.get(id)?.keyframes?.length,'Animated objects require native repair.');}
      check(data.indices.length===geometry.index.count&&data.indices.every((x,i)=>x===geometry.index.getX(i)),'Geometry changed during repair.');
      const live=selectedMeshData(source,{repair:true});
      check(['positions','uvs','colors','normals'].every(name=>{
        const saved=data[name],now=live[name];
        return saved===undefined?now===undefined:now!==undefined&&saved.length===now.length&&saved.every((x,i)=>x===now[i]);
      })&&JSON.stringify(data.materials)===JSON.stringify(live.materials),'Geometry attributes changed during repair.');
    };
    exact();const result=repairWinding(data);check(result.flippedFaces>0,'Mesh already has consistent winding.');exact();
    const mesh=createAiMesh({...result.mesh,name:(source.name||'Mesh').slice(0,100)+' oriented copy'},THREE);
    try{
      granted();exact();v.placeRetopoCopy(source,mesh);
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      return {uuid,before:result.before,after:result.after,flippedFaces:result.flippedFaces,warnings:result.warnings};
    }catch(e){mesh.geometry.dispose();mesh.material.dispose();throw e;}
  }
},{
  name:'ai_mesh_intersecting_components',description:'Read closed component IDs, bounds and internal intersection count to explicitly choose unwanted shell. Does not modify geometry.',
  properties:{},required:[],read:true,
  run(host){return intersectingComponents(selectedMeshData(host.view()?.selectedObject,{repair:true}));}
},{
  name:'ai_mesh_remove_intersecting_component',description:'After explicit confirmation, remove only specified unwanted closed intersecting component from separate static mesh copy. Inspect component IDs and bounds first.',
  properties:{component:{type:'integer',minimum:0,maximum:1999},confirmRemoval:{type:'boolean'}},required:['component','confirmRemoval'],read:false,
  async run(host,{component,confirmRemoval},granted){
    check(confirmRemoval===true,'Confirm that the selected intersecting shell is unwanted.');
    const v=host.view(),source=v?.selectedObject,geometry=source?.geometry;
    check(source?.isMesh&&geometry?.index&&v.modelRoot&&typeof v.placeRetopoCopy==='function','Select an indexed static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    const data=selectedMeshData(source,{repair:true}),beforeProject=projectId(host);
    const [{createAiMesh},THREE,{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('./ai-mesh-result.mjs'),import('../vendor/three/build/three.module.js'),
      import('./multires.mjs'),import('./sculpt-layers.mjs'),import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const exact=()=>{
      check(beforeProject===projectId(host)&&v===host.view()&&source===v.selectedObject&&geometry===source.geometry,'Selection or project changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(geometry)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent){const id=o.userData?.scultaAnimationId;check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked,'Unlock this object first.');check(!id||!v.animationTracks?.get(id)?.keyframes?.length,'Animated objects require native repair.');}
      check(data.indices.length===geometry.index.count&&data.indices.every((x,i)=>x===geometry.index.getX(i)),'Geometry changed during repair.');
      const live=selectedMeshData(source,{repair:true});
      check(['positions','uvs','colors','normals'].every(name=>{
        const saved=data[name],now=live[name];
        return saved===undefined?now===undefined:now!==undefined&&saved.length===now.length&&saved.every((x,i)=>x===now[i]);
      })&&JSON.stringify(data.materials)===JSON.stringify(live.materials),'Geometry attributes changed during repair.');
    };
    exact();const result=removeIntersectingComponent(data,{component});exact();
    const mesh=createAiMesh({...result.mesh,name:(source.name||'Mesh').slice(0,100)+' debris removed copy'},THREE);
    try{
      granted();exact();v.placeRetopoCopy(source,mesh);
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      return {uuid,before:result.before,after:result.after,removedComponent:result.removedComponent,removedTriangles:result.removedTriangles,warnings:result.warnings};
    }catch(e){mesh.geometry.dispose();mesh.material.dispose();throw e;}
  }
},{
  name:'ai_mesh_lod_copy',description:'Generate separate lower-detail static mesh with native bounded decimation; reject topology/silhouette or UV overlap regressions. Preserves exact retained vertex attributes.',
  properties:{ratio:{type:'number',minimum:.2,maximum:.9},maxError:{type:'number',minimum:.00001,maximum:.1}},required:[],read:false,
  async run(host,{ratio=.5,maxError=.01},granted){
    const v=host.view(),source=v?.selectedObject,geometry=source?.geometry;
    check(source?.isMesh&&geometry?.index&&v.modelRoot&&typeof v.placeRetopoCopy==='function','Select an indexed static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    const data=selectedMeshData(source,{repair:true}),beforeProject=projectId(host);
    const [{createAiMesh},THREE,{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('./ai-mesh-result.mjs'),import('../vendor/three/build/three.module.js'),import('./multires.mjs'),import('./sculpt-layers.mjs'),
      import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const exact=()=>{
      check(beforeProject===projectId(host)&&v===host.view()&&source===v.selectedObject&&geometry===source.geometry,'Selection or project changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(geometry)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent){const id=o.userData?.scultaAnimationId;check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked,'Unlock this object first.');check(!id||!v.animationTracks?.get(id)?.keyframes?.length,'Animated objects require native LOD tools.');}
      check(data.indices.length===geometry.index.count&&data.indices.every((x,i)=>x===geometry.index.getX(i))&&
        ['positions','uvs','colors','normals'].every((name,j)=>!data[name]||data[name].every((x,i)=>{const width=j===1?2:3,attr=geometry.attributes[['position','uv','color','normal'][j]];return attr&&x===attr.getComponent(Math.floor(i/width),i%width);})), 'Geometry or attributes changed.');
    };
    exact();const result=await makeLodCopy(data,{ratio,maxError});exact();
    const mesh=createAiMesh({...result.mesh,name:(source.name||'Mesh').slice(0,100)+' LOD copy'},THREE);
    try{
      if(result.mesh.normals)mesh.geometry.setAttribute('normal',new THREE.Float32BufferAttribute(result.mesh.normals,3));
      granted();exact();v.placeRetopoCopy(source,mesh);
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      const {mesh:ignored,retainedVertices:ignoredIds,...metrics}=result;return {uuid,...metrics};
    }catch(e){mesh.geometry.dispose();mesh.material.dispose();throw e;}
  }
},{
  name:'ai_reconstruct_bake_uv',description:'Use the native UV atlas and base-color bake on a selected visible-color reconstruction. Preserves the original geometry through native undo; not a photometric seam solver.',
  properties:{size:{type:'integer',enum:[256,512,1024]}},required:[],read:false,
  async run(host,{size=512},granted){
    check([256,512,1024].includes(size),'Choose 256, 512 or 1024 atlas resolution.');
    const v=host.view(),mesh=v?.selectedObject;
    check(mesh?.isMesh&&mesh.geometry?.attributes?.color&&mesh.geometry.index,'Select an indexed color reconstruction.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    const {quickUnwrap}=await import('./uv-tools.mjs');
    check(v===host.view()&&mesh===v.selectedObject,'Selection changed before UV bake.');
    granted();
    const result=quickUnwrap(v,{target:'selected',size});
    host.checkpoint?.();return result;
  }
},{
  name:'ai_reconstruct_voxel_quad_copy',description:'Create a native editable quad remesh of a closed static untextured shape with verified topology and sampled silhouette. Refuses authored UV/color/rig data.',
  properties:{cells:{type:'integer',enum:[12,16,24,36,64]},maxFaces:{type:'integer',minimum:1,maximum:2500},minSilhouette:{type:'number',minimum:.9,maximum:1}},required:[],read:false,
  async run(host,{cells=16,maxFaces=2500,minSilhouette=.9},granted){
    const v=host.view(),source=v?.selectedObject,g=source?.geometry,project=projectId(host);
    check(source?.isMesh&&v.modelRoot&&typeof v.placeRetopoCopy==='function','Select an editable static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    check(g.attributes.position.count<=30000&&(g.index?.count??g.attributes.position.count)<=30000,'Use up to 10,000 triangles and 30,000 render vertices.');
    const snapshot=selectedMeshData(source,{repair:true});check(!snapshot.uvs&&!snapshot.colors,'Authored UV or color data requires native cage projection.');
    const [T,{cages},{levelsFor},{layersFor},{regions},{organization},{sceneMetadataFor}]=await Promise.all([
      import('../vendor/three/build/three.module.js'),import('./retopo.mjs'),import('./multires.mjs'),import('./sculpt-layers.mjs'),import('./regions.mjs'),import('./outliner.mjs'),import('./gap16-scene.mjs')]);
    const exact=()=>{
      check(v===host.view()&&project===projectId(host)&&source===v.selectedObject&&g===source.geometry,'Selection or project changed.');
      check(!levelsFor.has(source)&&!layersFor.has(source)&&!regions.has(g)&&!v.modifierStacks?.get(source.uuid)?.length,'Protected geometry requires native tools.');
      for(let o=source;o;o=o.parent){const id=o.userData?.scultaAnimationId;check(!organization.get(o)?.locked&&!sceneMetadataFor(o)?.locked&&!v.animationTracks?.get(id)?.keyframes?.length,'Unlock or use native authored animation workflow.');}
      const current=selectedMeshData(source,{repair:true});check(JSON.stringify(snapshot)===JSON.stringify(current),'Geometry or material changed.');
    };
    exact();const result=await makeVerifiedQuadCage(g,{cells,maxFaces,minSilhouette});exact();
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(result.positions,3));geometry.setIndex(result.indices);geometry.computeVertexNormals();
    const copy=new T.Mesh(geometry,source.material.clone());copy.name=(source.name||'Mesh').slice(0,90)+' verified voxel quads';copy.userData.scultaQuadPanels=true;
    cages.set(copy,result.cage);
    try{granted();exact();v.placeRetopoCopy(source,copy);const uuid=host.insertMesh(copy,source.userData.scultaProvenance);
      const {cage,positions,indices,...report}=result;return {uuid,...report};
    }catch(e){geometry.dispose();copy.material.dispose();throw e;}
  }
},{
  name:'ai_reconstruct_quad_copy',description:'Pair all compatible source triangles into a native editable quad-panel copy preserving positions, UVs and face attributes. Optional guideEdges JSON array of source vertex-ID pairs and autoFlowAxis (0=X,1=Y,2=Z) preserve existing aligned limb edge flow. Refuses incomplete pairing.',
  properties:{guideEdges:json,autoFlowAxis:{type:'integer',enum:[0,1,2]}},required:[],read:false,
  async run(host,args,granted){
    const v=host.view(),source=v?.selectedObject;
    check(source?.isMesh&&v.modelRoot&&typeof v.makePairedSurface==='function','Select an editable static mesh.');
    check(!host.busy?.()&&v.componentMode==='object'&&!v.sculptMode&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying,'Finish active editor tools first.');
    check(!source.isSkinnedMesh&&!source.isInstancedMesh&&!source.morphTargetInfluences?.length,'Select a static mesh.');
    const geometry=source.geometry;
    const [{pairSourceTriangles,cages},{regions},{projectMaterialIds},{levelsFor},{layersFor}]=await Promise.all([
      import('./retopo.mjs'),import('./regions.mjs'),import('./project-material-groups.mjs'),import('./multires.mjs'),import('./sculpt-layers.mjs')]);
    check(source===v.selectedObject&&geometry===source.geometry&&v===host.view(),'Selection changed.');
    check(!levelsFor.has(source)&&!layersFor.has(source)&&!v.modifierStacks?.get(source.uuid)?.length,'Bake sculpt layers, levels and modifiers first.');
    const faceIds=regions.get(geometry)?.ids.slice(),materialIds=projectMaterialIds(source);
    const keepRenderSeams=!!geometry.attributes.uv||!!geometry.attributes.uv1;
    const guideEdges=args.guideEdges===undefined?[]:JSON.parse(args.guideEdges);
    const cage=pairSourceTriangles(geometry,{keepRenderSeams,faceIds,materialIds,guideEdges,autoFlowAxis:args.autoFlowAxis});
    check(cage.renderIndices,'Not all triangles could be safely paired. Use manual or guided retopology.');
    granted();
    const copy=v.makePairedSurface(source,cage.renderIndices,cage.renderFaceIds,cage.renderMaterialIds);
    const {renderIndices,renderFaceIds,renderMaterialIds,...editable}=cage;
    cages.set(copy,editable);
    try{
      const uuid=host.insertMesh(copy,source.userData.scultaProvenance);
      return {uuid,quadPanels:cage.faces.length,triangles:renderIndices.length/3,sourceGeometryPreserved:true,protectedGuideEdges:guideEdges.length,autoFlowProtectedEdges:cage.autoFlowProtectedEdges??0,limitations:'Compatible triangle pairing only; not anatomical edge-flow generation.'};
    }catch(e){copy.geometry.dispose();for(const m of Array.isArray(copy.material)?copy.material:[copy.material])m.dispose();throw e;}
  }
}];

function el(tag,text){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;}
function label(root,text,input){const row=el('label',text+' ');row.append(input);root.append(row);return input;}
function number(root,name,value,min,max,step){
  const inp=el('input');inp.type='number';inp.value=String(value);inp.min=String(min);inp.max=String(max);inp.step=String(step);return label(root,name,inp);
}
export function mount(root,host){
  root.append(el('p','Calibrated silhouette carving (CPU, non-neural). Use transparent masks or solid-background photos, centered and aligned to a common orthographic frame. Missing views and occluded geometry are not recovered accurately.'));
  const inputs=CAMERAS.map(direction=>{
    const row=el('div');root.append(row);const file=el('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';label(row,direction,file);
    return {direction,file};
  });
  root.append(el('p','Front looks from +Z, right from +X; top looks from +Y. All images span the same entered world bounding box.'));
  const frame=el('input');frame.type='checkbox';label(root,'Register from four colored frame markers',frame);
  root.append(el('p','Optional: place reserved magenta (top-left), cyan (top-right), yellow (bottom-left), green (bottom-right) square markers at the calibrated world-frame corners. Use sharply visible PNG marks, no matching colors on subject. Marker frame must be axis-aligned, with all centers visible; workers solve image offset and independent X/Y scale, not camera pose or perspective.'));
  const provider=el('select');const local=el('option','Calibrated visual hull (CPU)');local.value='local-visual-hull';provider.append(local);label(root,'Reconstruction provider',provider);
  const available=el('button','Refresh available providers');available.type='button';root.append(available);
  available.onclick=async()=>{try{
    const rows=await host.jobs.providers(),model=rows.find(x=>x.id==='triposr'&&x.available);
    provider.replaceChildren(local);
    if(rows.some(x=>x.id==='local-calibrated-stereo'&&x.available)){const o=el('option','Calibrated rectified stereo (CPU)');o.value='local-calibrated-stereo';provider.append(o);}
    provider.onchange?.();
    if(model){const o=el('option','TripoSR learned mesh (one image)');o.value='triposr';provider.append(o);}
    else host.notify?.('TripoSR is not available on this worker.');
  }catch(e){host.notify?.(e.message,true);}};
  const stereoBox=el('fieldset');stereoBox.hidden=true;root.append(stereoBox);
  stereoBox.append(el('legend','Rectified stereo calibration'));
  stereoBox.append(el('p','Use the front slot for the left camera and back slot for the right camera. Use same-size pre-rectified photos (16–384 px). Camera baseline is in scene units; focal lengths and principal point are pixels. Not arbitrary photographs.'));
  const stereoFields=Object.fromEntries([['fx',120,1,1e5,.1],['fy',120,1,1e5,.1],['cx',48,0,383,.1],['cy',32,0,383,.1],['baseline',.1,.00001,1000,.001],['minDisparity',1,1,63,1],['maxDisparity',48,2,64,1]].map(([k,v,min,max,step])=>[k,number(stereoBox,k,v,min,max,step)]));
  const autoRegister=el('input');autoRegister.type='checkbox';label(stereoBox,'Estimate residual vertical offset (up to 8 pixels)',autoRegister);
  stereoBox.append(el('p','Optional third/fourth same-intrinsics cameras: put the additional rightward baselines in right/left slots respectively.'));
  const partnerBaselines={right:number(stereoBox,'Third camera baseline',.15,.00001,1000,.001),left:number(stereoBox,'Fourth camera baseline',.2,.00001,1000,.001)};
  const volumeMode=el('input');volumeMode.type='checkbox';label(stereoBox,'Fuse two calibrated stereo groups as observed TSDF',volumeMode);
  const volumeBox=el('fieldset');volumeBox.hidden=true;stereoBox.append(volumeBox);
  volumeBox.append(el('legend','Observed volume bounds and camera poses'));
  volumeBox.append(el('p','Use front/back for group 1 and right/left for group 2. Both groups use the lens and disparity settings above. Enter measured group 2 camera-to-world rotation (row-major) and translation; group 1 defines world origin. Hidden geometry is not invented.'));
  const volumeMin=['X','Y','Z'].map((axis,i)=>number(volumeBox,'Volume minimum '+axis,[-.65,-.4,-2.2][i],-1e5,1e5,.01));
  const volumeMax=['X','Y','Z'].map((axis,i)=>number(volumeBox,'Volume maximum '+axis,[.65,.4,-1.8][i],-1e5,1e5,.01));
  const volumeRes=number(volumeBox,'Volume grid resolution',32,8,48,1);
  const volumeTrunc=number(volumeBox,'Volume truncation',.08,.00001,1e4,.01);
  const freeSpaceMode=el('input');freeSpaceMode.type='checkbox';label(volumeBox,'Integrate observed free-space and bilinear depths',freeSpaceMode);
  const group2Baseline=number(volumeBox,'Group 2 stereo baseline',.1,.00001,1000,.001);
  const group2Rotation=el('input');group2Rotation.type='text';group2Rotation.value='[1,0,0,0,1,0,0,0,1]';label(volumeBox,'Group 2 rotation JSON',group2Rotation);
  const group2Translation=['X','Y','Z'].map((axis,i)=>number(volumeBox,'Group 2 translation '+axis,i===0?.1:0,-1e5,1e5,.01));
  const group2Landmarks=el('textarea');group2Landmarks.placeholder='Optional {imagePoints:[[u,v],...],worldPoints:[[x,y,z],...],threshold:0.5} or {cameraPoints:[[x,y,z],...],worldPoints:...,threshold:0.005}';label(volumeBox,'Group 2 matching 3D or image-pixel landmarks JSON (optional)',group2Landmarks);
  volumeBox.append(el('p','If supplied, metric 3D landmark pairs estimate group 2 rigid pose and override rotation/translation. Use estimateIntrinsics:true with 10+ pixel/world calibration-target pairs to solve pinhole optics; 4+ metric 3D pairs, 8+ noncoplanar pixel/world pairs, or referenceFile (front or uploaded top), referencePoints, worldPoints, optional targetHints, radius (4–64px) and threshold (0.05–5px) for local reciprocal matching. Not arbitrary-photo matching.'));
  volumeMode.onchange=()=>{volumeBox.hidden=!volumeMode.checked;};
  provider.onchange=()=>{frame.disabled=provider.value!=='local-visual-hull';if(frame.disabled)frame.checked=false;stereoBox.hidden=provider.value!=='local-calibrated-stereo';};
  const bounds=['Width X','Height Y','Depth Z'].map((s,i)=>number(root,s,i===1?2:1,.001,1000,.01));
  const n=number(root,'Voxel resolution',32,8,48,1);
  const bg=el('input');bg.type='checkbox';label(root,'Use explicit solid background instead of transparency',bg);
  const color=el('input');color.type='color';color.value='#ffffff';label(root,'Background color',color);
  const tolerance=number(root,'Color tolerance',20,0,255,1);
  const consent=el('input');consent.type='checkbox';label(root,'Allow these specific files to be sent to my configured worker',consent);
  const start=el('button','Reconstruct');start.type='button';
  const cancel=el('button','Cancel');cancel.type='button';cancel.disabled=true;
  const resume=el('button','Load existing result');resume.type='button';
  const jobId=el('input');jobId.type='text';jobId.placeholder='Worker job ID';label(root,'Previous job',jobId);
  const apply=el('button','Insert editable mesh');apply.type='button';apply.disabled=true;
  const progress=el('progress');progress.max=1;progress.value=0;
  const report=el('p');report.setAttribute('role','status');report.setAttribute('aria-live','polite');
  const canvas=el('canvas');canvas.width=360;canvas.height=240;canvas.hidden=true;canvas.setAttribute('aria-label','Reconstructed mesh preview');
  const certainty=el('input');certainty.type='checkbox';certainty.disabled=true;label(root,'Show observed-surface map (red unseen, green observed; not geometric accuracy)',certainty);
  root.append(start,cancel,resume,progress,report,canvas,apply);
  const diagnosis=el('button','Diagnose selected mesh');diagnosis.type='button';
  const rigDiagnosis=el('button','Diagnose selected rig pose');rigDiagnosis.type='button';
  const rigLod=el('button','Audit 50% rig LOD candidate');rigLod.type='button';
  const rigCopy=el('button','Create 50% registered rig LOD copy');rigCopy.type='button';
  const repair=el('button','Insert repaired copy');repair.type='button';
  const winding=el('button','Repair winding (copy)');winding.type='button';
  const hole=el('button','Cap one unintended planar hole (copy)');hole.type='button';
  const holes=el('button','Cap all unintended planar holes (copy)');holes.type='button';
  const warpedHole=el('button','Cap one mildly warped hole (copy)');warpedHole.type='button';
  const componentScan=el('button','Inspect intersecting closed components');componentScan.type='button';
  const componentId=el('input');componentId.type='number';componentId.min='0';componentId.max='1999';componentId.step='1';componentId.setAttribute('aria-label','Unwanted intersecting component ID');
  const componentRemove=el('button','Remove selected unwanted intersecting component (copy)');componentRemove.type='button';
  const lod=el('button','Create 50% LOD copy');lod.type='button';
  const bake=el('button','Bake selected colors to UV atlas');bake.type='button';
  const quad=el('button','Create paired quad copy');quad.type='button';
  const voxelQuad=el('button','Create verified voxel quad copy');voxelQuad.type='button';
  const voxelQuadDensity=el('select');voxelQuadDensity.setAttribute('aria-label','Verified voxel quad density');for(const density of [12,16,24,36,64]){const option=el('option',String(density));option.value=String(density);voxelQuadDensity.append(option);}voxelQuadDensity.value='16';
  const axisFlow=el('select');axisFlow.setAttribute('aria-label','Automatic aligned limb flow axis');for(const [value,labelText] of [['','Off'],['0','X'],['1','Y'],['2','Z']]){const option=el('option',labelText);option.value=value;axisFlow.append(option);}
  const guideEdges=el('input');guideEdges.placeholder='[[0,1],[1,2]]';guideEdges.setAttribute('aria-label','Protected source edge vertex IDs (JSON)');
  const quality=el('pre');quality.setAttribute('aria-live','polite');
  root.append(el('p','Mesh diagnostics and conservative repair. Texture, rig and editor-specific data are not modified; use native tools for those objects.'),diagnosis,rigDiagnosis,rigLod,rigCopy,repair,winding,hole,holes,warpedHole,componentScan,componentId,componentRemove,bake,el('p','Optional protected source edges by vertex ID (JSON pairs). Existing edges only.'),guideEdges,axisFlow,quad,voxelQuadDensity,voxelQuad,lod,quality);
  const diagTool=tools.find(t=>t.name==='ai_mesh_diagnose'),repairTool=tools.find(t=>t.name==='ai_mesh_repair_copy');
  diagnosis.onclick=()=>{try{quality.textContent=JSON.stringify(diagTool.run(host),null,2);}catch(e){quality.textContent=e.message;}};
  rigDiagnosis.onclick=async()=>{rigDiagnosis.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_rig_pose_diagnose').run(host,{},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{rigDiagnosis.disabled=false;}};
  rigLod.onclick=async()=>{rigLod.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_rig_lod_audit').run(host,{ratio:.5,maxError:.01}),null,2);}catch(e){quality.textContent=e.message;}finally{rigLod.disabled=false;}};
  rigCopy.onclick=async()=>{rigCopy.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_rig_lod_copy').run(host,{ratio:.5,maxError:.01},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{rigCopy.disabled=false;}};
  bake.onclick=async()=>{bake.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_reconstruct_bake_uv').run(host,{size:512},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{bake.disabled=false;}};
  voxelQuad.onclick=async()=>{voxelQuad.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_reconstruct_voxel_quad_copy').run(host,{cells:Number(voxelQuadDensity.value),maxFaces:2500,minSilhouette:.9},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{voxelQuad.disabled=false;}};
  quad.onclick=async()=>{quad.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_reconstruct_quad_copy').run(host,{guideEdges:guideEdges.value.trim()||'[]',...(axisFlow.value!==''?{autoFlowAxis:Number(axisFlow.value)}:{})},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{quad.disabled=false;}};
  winding.onclick=async()=>{winding.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_winding_copy').run(host,{},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{winding.disabled=false;}};
  hole.onclick=async()=>{if(!globalThis.confirm('Close one unintended planar opening in a separate mesh copy? This cannot identify artist-intended openings.'))return;hole.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_fill_hole_copy').run(host,{confirmHole:true},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{hole.disabled=false;}};
  warpedHole.onclick=async()=>{if(!globalThis.confirm('Close one unintended mildly warped opening in a separate copy? This rejects warps above 3% of rim diameter.'))return;warpedHole.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_fill_hole_copy').run(host,{confirmHole:true,allowMildWarp:true},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{warpedHole.disabled=false;}};
  componentScan.onclick=()=>{try{quality.textContent=JSON.stringify(tools.find(t=>t.name==='ai_mesh_intersecting_components').run(host),null,2);}catch(e){quality.textContent=e.message;}};
  componentRemove.onclick=async()=>{const id=Number(componentId.value);if(!componentId.value.trim()||!Number.isInteger(id)||id<0){quality.textContent='Inspect components and choose an explicit unwanted shell ID.';return;}if(!globalThis.confirm('Remove unwanted closed component '+id+' in a separate copy?'))return;componentRemove.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_remove_intersecting_component').run(host,{component:id,confirmRemoval:true},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{componentRemove.disabled=false;}};
  holes.onclick=async()=>{if(!globalThis.confirm('Close all (up to four) unintended planar openings in a separate mesh copy? Use only when every opening is unwanted.'))return;holes.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_fill_hole_copy').run(host,{confirmHole:true,allHoles:true},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{holes.disabled=false;}};
  lod.onclick=async()=>{lod.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_lod_copy').run(host,{ratio:.5,maxError:.01},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{lod.disabled=false;}};
  repair.onclick=async()=>{repair.disabled=true;try{quality.textContent=JSON.stringify(await repairTool.run(host,{},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{repair.disabled=false;}};

  let active=null,controller=null,result=null,meshHelpers=null,resultProject=null,confidence=null;
  certainty.onchange=()=>{if(result)meshHelpers.renderAiMeshPreview(canvas,certainty.checked&&confidence?{...result.data,colors:confidenceColors(result.data,confidence)}:result.data);};
  const update=status=>{
    progress.value=status.progress;
    report.textContent=status.state+': '+status.message+(status.error?' '+status.error:'');
  };
  const fail=e=>{report.textContent=String(e.message??e);host.notify?.(String(e.message??e),true);};
  async function display(status){
    update(status);if(status.state!=='succeeded')return;
    check(['local-visual-hull','triposr','local-calibrated-stereo'].includes(status.manifest?.provenance.provider),'Result is not from a supported reconstruction provider.');
    meshHelpers=await import('./ai-mesh-result.mjs');
    const beforeProject=projectId(host);
    result=await meshHelpers.loadAiResult(host,status);
    check(beforeProject===projectId(host),'Project changed before result preview.');resultProject=beforeProject;
    confidence=null;certainty.checked=false;certainty.disabled=true;
    const asset=status.manifest.assets.find(a=>a.name==='confidence.json'&&a.kind==='report');
    if(asset){
      const bytes=await host.jobs.download(status.id,asset.name,{signal:controller?.signal});
      confidence=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));confidenceColors(result.data,confidence);
      certainty.disabled=false;
    }
    canvas.hidden=false;meshHelpers.renderAiMeshPreview(canvas,result.data);
    const metrics=result.metrics??{};
    const iou=Object.entries(metrics.silhouetteIoU??{}).map(([d,v])=>d+' '+Math.round(v*100)+'%').join(', ');
    const reg=Object.entries(metrics.calibration??{}).filter(([,x])=>x.method==='color-frame').map(([d,x])=>d+' '+x.residualPixels.toFixed(2)+'px marker residual').join(', ');
    report.textContent=(iou?'Silhouette agreement: '+iou+'. Observed surface: '+Math.round((metrics.observedSurfaceFraction??0)*100)+'%. ':metrics.observedGridFraction!==undefined?'Observed TSDF: '+metrics.groups+' groups, '+Math.round(metrics.observedGridFraction*100)+'% observed grid; '+metrics.boundaryEdges+' boundary edges. '+(metrics.closedConsistentEdges?'Closed consistent surface edges. ':'')+(metrics.integration==='observed-free-space'?'Measured free-space '+Math.round(metrics.freeSpaceGridFraction*100)+'%. ':''):metrics.groups!==undefined?'Calibrated group fusion: '+metrics.groups+' groups, '+metrics.mergedVertices+' vertices welded. ':metrics.consistentMatchFraction!==undefined?'Consistent stereo matches: '+Math.round(metrics.consistentMatchFraction*100)+'%. Depth range: '+metrics.depthRange.map(x=>x.toFixed(3)).join(' – ')+' scene units. ':'Learned reconstruction: no measured hidden geometry or silhouette agreement. ')+(reg?'Registered frames: '+reg+'. ':'')+(metrics.topology?' Hull edge audit: '+metrics.topology.boundaryEdges+' boundary, '+metrics.topology.nonManifoldEdges+' non-manifold, '+metrics.topology.inconsistentWindingEdges+' winding errors. ':'')+(metrics.landmarkRegistration?.length?' Landmark pose estimates: '+metrics.landmarkRegistration.map(x=>x.inliers+'/'+x.totalLandmarks+' inliers, RMS '+(x.rmsResidualPixels!==undefined?x.rmsResidualPixels.toFixed(5)+' px':x.rmsResidual.toFixed(5))+(x.intrinsics?' (fx '+x.intrinsics.fx.toFixed(2)+', fy '+x.intrinsics.fy.toFixed(2)+', cx '+x.intrinsics.cx.toFixed(2)+', cy '+x.intrinsics.cy.toFixed(2)+')':x.anchorMatches?' ('+x.anchorMatches.matches+'/'+x.anchorMatches.totalAnchors+' anchored matches)':'')).join('; ')+'. ':'')+(metrics.verticalRegistration?' Stereo row offset: '+metrics.verticalRegistration.offsetPixels+'px. ':'')+(metrics.cameraCount>2?' Fused '+metrics.cameraCount+' cameras; shared support '+Math.round(metrics.fusedOverlapFraction*100)+'%. ':'')+(result.warnings??[]).join(' ');
    apply.disabled=false;
  }
  async function waitFor(status){
    active=status.id;jobId.value=active;update(status);
    const final=await host.jobs.wait(active,{signal:controller.signal,onStatus:update});
    if(!controller.signal.aborted)await display(final);
  }
  function setBusy(value){start.disabled=value;resume.disabled=value;cancel.disabled=!value;}
  start.onclick=async()=>{
    if(start.disabled)return;result=null;apply.disabled=true;canvas.hidden=true;
    try{
      check(consent.checked,'Check remote processing consent.');
      check(host.jobs,'Configure a worker first.');
      const selected=inputs.filter(x=>x.file.files.length).map(({direction,file})=>({direction,file:file.files[0]}));
      check(selected.length,'Choose one or more calibrated images.');
      check(selected.every(x=>x.file.size>0&&x.file.size<=32*1024*1024),'References must be between 1 byte and 32 MiB.');
      // Validate geometry and dimensions before uploading anything.
      const dimensions=bounds.map(x=>Number(x.value)),resolution=Number(n.value);
      const project=projectId(host),idempotencyKey=key();
      const background=bg.checked?color.value.slice(1).match(/../g).map(x=>parseInt(x,16)):undefined;
      const providerId=provider.value;
      const views=selected.map(({direction})=>({direction,file:direction,...(frame.checked?{calibration:'color-frame'}:{}),...(background?{background,tolerance:Number(tolerance.value)}:{})}));
      const stereo=providerId==='local-calibrated-stereo'?{left:'front',right:'back',autoVerticalRegistration:autoRegister.checked,...Object.fromEntries(Object.entries(stereoFields).map(([k,v])=>[k,Number(v.value)]))}:null;
      if(stereo){
        check(selected.length>=2&&selected.length<=(volumeMode.checked?5:4)&&selected.some(x=>x.direction==='front')&&selected.some(x=>x.direction==='back')&&selected.every(x=>(volumeMode.checked?['front','back','right','left','top']:['front','back','right','left']).includes(x.direction)),'Stereo requires front/back, optionally right/left partner images.');
        stereo.partners=selected.filter(x=>Object.hasOwn(partnerBaselines,x.direction)).map(x=>({right:x.direction,baseline:Number(partnerBaselines[x.direction].value),minDisparity:stereo.minDisparity,maxDisparity:stereo.maxDisparity,autoVerticalRegistration:autoRegister.checked}));
      }
      let groups,volume;
      if(stereo&&volumeMode.checked){
        check(['front','back','right','left'].every(k=>selected.some(x=>x.direction===k)),'Observed TSDF requires front/back and right/left as two separate stereo pairs.');
        const {partners,...base}=stereo;
        const identity=[1,0,0,0,1,0,0,0,1];
        groups=[{stereo:base,cameraToWorld:{rotation:identity,translation:[0,0,0]}},
          {stereo:{...base,left:'right',right:'left',baseline:Number(group2Baseline.value)},...(group2Landmarks.value.trim()?{landmarks:JSON.parse(group2Landmarks.value)}:{cameraToWorld:{rotation:JSON.parse(group2Rotation.value),translation:group2Translation.map(x=>Number(x.value))}})}];
        volume={min:volumeMin.map(x=>Number(x.value)),max:volumeMax.map(x=>Number(x.value)),resolution:Number(volumeRes.value),truncation:Number(volumeTrunc.value),...(freeSpaceMode.checked?{integration:"observed-free-space"}:{})};
      }
      const makeRequest=files=>groups?stereoGroupRequest({groups,volume,files,project,idempotencyKey,consent:true}):stereo?stereoRequest({stereo,files,project,idempotencyKey,consent:true}):reconstructionRequest({views,provider:providerId,bounds:dimensions,resolution,files,project,idempotencyKey,consent:true});
      makeRequest(Object.fromEntries(views.map(v=>[v.file,'0'.repeat(64)])));
      setBusy(true);controller=new AbortController();active=null;
      report.textContent='Uploading selected references…';
      const files={};
      for(const {direction,file} of selected){
        check(!controller.signal.aborted,'Cancelled.');
        files[direction]=await host.jobs.upload(new Uint8Array(await file.arrayBuffer()),{consent:true,signal:controller.signal});
      }
      check(!controller.signal.aborted,'Cancelled.');
      const req=makeRequest(files);
      await waitFor(await host.jobs.submit(req));
    }catch(e){if(controller?.signal.aborted)report.textContent='Cancelled.';else fail(e);}
    finally{setBusy(false);controller=null;active=null;consent.checked=false;}
  };
  cancel.onclick=async()=>{
    controller?.abort();const id=active;
    if(id)try{await host.jobs.cancel(id);}catch(e){fail(e);}
  };
  resume.onclick=async()=>{
    if(resume.disabled)return;result=null;apply.disabled=true;
    try{
      check(host.jobs,'Configure a worker first.');check(ID.test(jobId.value.trim()),'Enter the worker job ID.');
      setBusy(true);controller=new AbortController();
      let status=await host.jobs.status(jobId.value.trim());
      if(status.state==='interrupted')status=await host.jobs.resume(status.id);
      await waitFor(status);
    }catch(e){if(controller?.signal.aborted)report.textContent='Cancelled.';else fail(e);}
    finally{setBusy(false);active=null;controller=null;}
  };
  apply.onclick=async()=>{
    if(!result)return;
    try{apply.disabled=true;check(resultProject===projectId(host),'Project changed since reconstruction preview; reopen job in the original project.');await meshHelpers.insertAiMesh(host,result.data,result.origin,()=>check(resultProject===projectId(host),'Project changed before insertion.'));host.notify?.('Reconstruction inserted.');}
    catch(e){fail(e);apply.disabled=false;}
  };
}
