// Calibrated foreground reconstruction. No external uploads without explicit consent.
import {jobRequest} from './ai-contract.mjs';
import {diagnoseMesh,repairMesh,selectedMeshData,fillSingleHole,makeLodCopy} from './ai-geometry.mjs';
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
const string={type:'string'};
export const tools=[{
  name:'ai_reconstruct_submit',description:'Start calibrated silhouette reconstruction from already uploaded reference hashes. Requires explicit consent; hidden surfaces are uncertain. Views JSON: [{direction,file,background?,tolerance?,calibration?}], file hashes JSON keyed by file; bounds JSON [width,height,depth].',
  properties:{views:string,bounds:string,files:string,provider:{type:'string',enum:['local-visual-hull','triposr']},resolution:{type:'integer',minimum:8,maximum:48},seed:{type:'integer',minimum:0,maximum:2147483647},idempotencyKey:string,consent:{type:'boolean'}},
  required:['views','bounds','files','idempotencyKey','consent'],read:false,
  async run(host,args,granted){
    check(host.jobs,'Configure worker first.');
    const request=reconstructionRequest({...args,views:JSON.parse(args.views),bounds:JSON.parse(args.bounds),files:JSON.parse(args.files),project:projectId(host)});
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
    check(['local-visual-hull','triposr'].includes(status.manifest?.provenance.provider),'Not a supported reconstruction result.');
    return applyAiResult(host,status,()=>{check(beforeProject===projectId(host),'Project changed before insertion.');granted();});
  }
},{
  name:'ai_mesh_diagnose',description:'Read selected mesh topology and normal diagnostics. Intersection scan is bounded and reports unchecked for >2000 triangles.',
  properties:{},required:[],read:true,
  run(host){return diagnoseMesh(selectedMeshData(host.view()?.selectedObject));}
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
  name:'ai_mesh_fill_hole_copy',description:'After explicit confirmation, cap one isolated convex planar boundary on a small untextured static mesh, producing a separate undoable copy. Rejects UV/rig data or uncertain topology.',
  properties:{confirmHole:{type:'boolean'}},required:['confirmHole'],read:false,
  async run(host,{confirmHole},granted){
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
      check(data.positions.every((x,i)=>x===geometry.attributes.position.getComponent(Math.floor(i/3),i%3))&&
        data.indices.every((x,i)=>x===geometry.index.getX(i))&&data.indices.length===geometry.index.count,'Geometry changed during repair.');
    };
    exact();const result=await fillSingleHole(data);exact();
    const mesh=createAiMesh({...result.mesh,name:(source.name||'Mesh').slice(0,100)+' capped copy'},THREE);
    try{
      granted();exact();v.placeRetopoCopy(source,mesh);
      const uuid=host.insertMesh(mesh,source.userData.scultaProvenance);
      return {uuid,before:result.before,after:result.after,addedTriangles:result.addedTriangles,warnings:result.warnings};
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
      const {mesh:ignored,...metrics}=result;return {uuid,...metrics};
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
  name:'ai_reconstruct_quad_copy',description:'Pair all compatible source triangles into a native editable quad-panel copy preserving positions, UVs and face attributes. Refuses incomplete pairing, not arbitrary anatomical retopology.',
  properties:{},required:[],read:false,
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
    const cage=pairSourceTriangles(geometry,{keepRenderSeams,faceIds,materialIds});
    check(cage.renderIndices,'Not all triangles could be safely paired. Use manual or guided retopology.');
    granted();
    const copy=v.makePairedSurface(source,cage.renderIndices,cage.renderFaceIds,cage.renderMaterialIds);
    const {renderIndices,renderFaceIds,renderMaterialIds,...editable}=cage;
    cages.set(copy,editable);
    try{
      const uuid=host.insertMesh(copy,source.userData.scultaProvenance);
      return {uuid,quadPanels:cage.faces.length,triangles:renderIndices.length/3,sourceGeometryPreserved:true,limitations:'Compatible triangle pairing only; not anatomical edge-flow generation.'};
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
    if(model){const o=el('option','TripoSR learned mesh (one image)');o.value='triposr';provider.append(o);}
    else host.notify?.('TripoSR is not available on this worker.');
  }catch(e){host.notify?.(e.message,true);}};
  provider.onchange=()=>{frame.disabled=provider.value==='triposr';if(frame.disabled)frame.checked=false;};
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
  const repair=el('button','Insert repaired copy');repair.type='button';
  const hole=el('button','Cap one unintended planar hole (copy)');hole.type='button';
  const lod=el('button','Create 50% LOD copy');lod.type='button';
  const bake=el('button','Bake selected colors to UV atlas');bake.type='button';
  const quad=el('button','Create paired quad copy');quad.type='button';
  const quality=el('pre');quality.setAttribute('aria-live','polite');
  root.append(el('p','Mesh diagnostics and conservative repair. Texture, rig and editor-specific data are not modified; use native tools for those objects.'),diagnosis,repair,hole,bake,quad,lod,quality);
  const diagTool=tools.find(t=>t.name==='ai_mesh_diagnose'),repairTool=tools.find(t=>t.name==='ai_mesh_repair_copy');
  diagnosis.onclick=()=>{try{quality.textContent=JSON.stringify(diagTool.run(host),null,2);}catch(e){quality.textContent=e.message;}};
  bake.onclick=async()=>{bake.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_reconstruct_bake_uv').run(host,{size:512},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{bake.disabled=false;}};
  quad.onclick=async()=>{quad.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_reconstruct_quad_copy').run(host,{},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{quad.disabled=false;}};
  hole.onclick=async()=>{if(!globalThis.confirm('Close one unintended planar opening in a separate mesh copy? This cannot identify artist-intended openings.'))return;hole.disabled=true;try{quality.textContent=JSON.stringify(await tools.find(t=>t.name==='ai_mesh_fill_hole_copy').run(host,{confirmHole:true},()=>{}),null,2);}catch(e){quality.textContent=e.message;}finally{hole.disabled=false;}};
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
    check(['local-visual-hull','triposr'].includes(status.manifest?.provenance.provider),'Result is not from a supported reconstruction provider.');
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
    report.textContent=(iou?'Silhouette agreement: '+iou+'. Observed surface: '+Math.round((metrics.observedSurfaceFraction??0)*100)+'%. ':'Learned reconstruction: no measured hidden geometry or silhouette agreement. ')+(reg?'Registered frames: '+reg+'. ':'')+(result.warnings??[]).join(' ');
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
      reconstructionRequest({views,provider:providerId,bounds:dimensions,resolution,files:Object.fromEntries(views.map(v=>[v.file,'0'.repeat(64)])),project,idempotencyKey,consent:true});
      setBusy(true);controller=new AbortController();active=null;
      report.textContent='Uploading selected references…';
      const files={};
      for(const {direction,file} of selected){
        check(!controller.signal.aborted,'Cancelled.');
        files[direction]=await host.jobs.upload(new Uint8Array(await file.arrayBuffer()),{consent:true,signal:controller.signal});
      }
      check(!controller.signal.aborted,'Cancelled.');
      const req=reconstructionRequest({views,provider:providerId,bounds:dimensions,resolution,files,project,idempotencyKey,consent:true});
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
