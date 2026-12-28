import {SceneGraph,sceneGraphFromObjects,ensureSceneMetadata,sceneMetadataFor,updateSceneMetadata,validateSceneManagement,validateLinkedAsset} from './gap16-scene.mjs';
import {listLibraryMeshSources,readLibraryMeshSource} from './library.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {collectSceneItems} from './scene-tree.mjs';
import {stamp} from './history.mjs';
import {openVersionStore,diffBundle,openSourceStore,scriptSourceNames,sha256,linkedAssetStatus,createProjectBundle,readProjectBundle} from './gap16-storage.mjs';
import {validateImport} from './gap15-interchange.mjs';
import {unpackProject} from './project-core.mjs';
import {base64ToBytes} from './core.mjs';
import {createSyncSession,hostLocalSync,connectLocalSync,SyncClient} from './gap16-sync.mjs';
import {packSharedMesh,prepareSharedMesh,installSharedMesh} from './gap16-mesh.mjs';
import {connectDevSync} from './gap16-http-sync.mjs';
import {openOfflineQueueStore} from './gap16-offline-store.mjs';
import {inspectExternalProject,extractExternalMesh,planExternalLink,applyExternalLink,openExternalSourceStore,externalProjectStatus,externalPinsInProject,gatherExternalPins,preparePortablePins,extractExternalHierarchy,planExternalHierarchyLink,applyExternalHierarchyLink,disposeExternalHierarchyPlan} from './gap16-linked-project.mjs';

const reachable=(view,o)=>Boolean(o&&view.modelRoot?.getObjectById(o.id)===o);
const own=(o,k)=>Object.hasOwn(o,k);
function sceneState(view){return sceneGraphFromObjects(view.modelRoot,{stateFor:o=>organization.get(o),historyBytes:0});}
function metadataFields(meta){return {tags:meta?.tags??[],links:meta?.links??[],linkedAsset:meta?.linkedAsset??null};}
function capture(object){return {object,parent:object.parent,index:object.parent.children.indexOf(object),name:object.name,visible:object.visible,
 position:object.position.clone(),quaternion:object.quaternion.clone(),scale:object.scale.clone(),org:organization.get(object),meta:sceneMetadataFor(object)};}
function validateReady(view){
 if(!view?.modelRoot)throw Error('Build or open a scene first.');
 if(view.sculptStroke||view.paint||view.weights||view.retopo||view.sculptMode||view.componentMode&&view.componentMode!=='object')throw Error('Close active mesh editing before scene management.');
}
function dynamic(view,object){
 let result=Boolean(view.importedClips?.length);
 function check(o){
   if(o.isSkinnedMesh||o.isBone||view.riggedMeshes?.has(o)||view.modifierStacks?.get(o.uuid)?.length||
      (o.userData?.scultaAnimationId&&view.animationTracks?.get(o.userData.scultaAnimationId)?.keyframes?.length))result=true;
 }
 object.traverse(check);
 for(let p=object.parent;p&&p!==view.modelRoot;p=p.parent)check(p);
 return result;
}
function reparentTransform(object,parent){
 object.updateWorldMatrix(true,false);parent.updateWorldMatrix(true,false);
 if(Math.abs(parent.matrixWorld.determinant())<1e-15)throw Error('Target parent has a collapsed transform.');
 const local=parent.matrixWorld.clone().invert().multiply(object.matrixWorld);
 const position=object.position.clone(),quaternion=object.quaternion.clone(),scale=object.scale.clone();
 local.decompose(position,quaternion,scale);
 const recomposed=local.clone().compose(position,quaternion,scale);
 if(recomposed.elements.some((v,i)=>!Number.isFinite(v)||Math.abs(v-local.elements[i])>1e-5*Math.max(1,Math.abs(local.elements[i]))))
   throw Error('Reparent would introduce shear. Apply transforms first.');
 return {position,quaternion,scale};
}
function installStates(view,states){
 // Restore all parent changes first; a management transaction supports at most one reparent.
 for(const row of states){
   const {object,parent,index}=row;
   if(object.parent!==parent){
     parent.add(object);
     const children=parent.children,current=children.indexOf(object);
     if(current>=0&&index>=0&&index<children.length){children.splice(current,1);children.splice(index,0,object);}
   }
   object.position.copy(row.position);object.quaternion.copy(row.quaternion);object.scale.copy(row.scale);
   object.name=row.name;object.visible=row.visible;
   if(row.org===undefined)organization.delete(object);else organization.set(object,{...row.org});
   updateSceneMetadata(object,metadataFields(row.meta));
   object.updateMatrixWorld(true);
 }
}
function publish(view){
 view.organizationChanged=true;view.hasEdits=true;
 view.studio?.update({});
 for(const [mesh,state] of view.riggedMeshes??[])if(state.helper)state.helper.visible=visibleInScene(mesh);
 if(view.selectedObject&&(organization.get(view.selectedObject)?.locked||!visibleInScene(view.selectedObject)))view.setSelection(null);
 view.sceneItems=collectSceneItems(view.modelRoot);view.onSceneChange?.(view.sceneItems);view.onEditChange?.(view.describeEditState?.());
}
export function applyManagedSceneEdit(view,updates){
 validateReady(view);
 const {graph,byId}=sceneState(view);
 if(!Array.isArray(updates)||updates.length>500)throw Error('Select up to 500 scene items.');
 const affected=[];
 if(updates.filter(u=>own(u.changes??{},'parentId')).length>1)throw Error('Reparent one object at a time.');
 for(const update of updates){
   const object=byId.get(update.id),c=update.changes;
   if(!object||!c)throw Error('Scene changed. Refresh before editing.');
   if(Object.keys(c).some(k=>!['name','visible','locked','collection','tags','links','parentId','linkedAsset'].includes(k)))throw Error('Unsupported scene management operation.');
   if(c.collection?.length>40)throw Error('Collection names support 40 characters.');
   if((own(c,'locked')||own(c,'collection'))&&!object.isMesh)throw Error('Lock and collection edits apply to mesh objects only.');
   if((own(c,'name')||own(c,'parentId'))&&dynamic(view,object))throw Error('Animated, rigged or live-modifier hierarchies cannot be renamed or reparented.');
   affected.push({object,c,id:update.id});
 }
 const assetChanges=affected.some(({object,c})=>own(c,'linkedAsset')&&JSON.stringify(sceneMetadataFor(object)?.linkedAsset??null)!==JSON.stringify(c.linkedAsset));
 for(const {c} of affected)if(own(c,'linkedAsset')&&c.linkedAsset!==null)validateLinkedAsset(c.linkedAsset);
 if(!graph.edit(updates)&&!assetChanges)return false;
 const before=affected.map(({object})=>capture(object)),after=[];
 for(const row of before){
   const edit=affected.find(({object})=>object===row.object),node=graph.get(edit.id),next={...row,name:node.name,visible:node.visible,meta:{...row.meta,tags:node.tags,links:node.links}};
   if(own(edit.c,'linkedAsset'))next.meta.linkedAsset=edit.c.linkedAsset;
   if(own(edit.c,'locked')||own(edit.c,'collection'))next.org={...row.org,locked:node.locked,group:node.collection};
   if(own(edit.c,'parentId')){
     const parent=node.parentId?byId.get(node.parentId):view.modelRoot;
     if(!parent||parent.isMesh||parent.isBone||dynamic(view,parent))throw Error('Reparent to an unanimated group or scene root.');
     if(parent!==row.parent)Object.assign(next,{parent,index:parent.children.length,...reparentTransform(row.object,parent)});
   }
   after.push(next);
 }
 try{installStates(view,after);validateSceneManagement(view.modelRoot);}
 catch(error){installStates(view,before);throw error;}
 const entry={kind:'gap16-management',root:view.modelRoot,before,after,direction:'undo',hadEdits:view.hasEdits};
 view.editHistory.push(entry);view.trimEditHistory();publish(view);
 return true;
}
export function undoManagedSceneEdit(view,entry,source,destination){
 if(entry.root!==view.modelRoot||entry.before.some(({object,parent})=>!reachable(view,object)||!reachable(view,parent)))
   throw Error('Restore original scene hierarchy before undoing management edits.');
 validateReady(view);
 const target=entry.direction==='undo'?entry.before:entry.after,rollback=entry.direction==='undo'?entry.after:entry.before;
 try{installStates(view,target);validateSceneManagement(view.modelRoot);}catch(error){installStates(view,rollback);throw error;}
 source.pop();destination.push(stamp({...entry,direction:entry.direction==='undo'?'redo':'undo'},entry));
 publish(view);return true;
}

// Explicit metadata sync excludes hierarchy reparenting, geometry, linked source and scripts.
const SYNC_FIELDS=['name','tags','collection','visible','locked'];
export function diffManagedMetadata(before,after){
 const baseline=new Map(before.map(n=>[n.id,n])),current=new Map(after.map(n=>[n.id,n]));
 if(baseline.size!==before.length||current.size!==after.length||baseline.size!==current.size||[...baseline.keys()].some(id=>!current.has(id)))
   throw Error('Different scene identities. Open the same project version before sync.');
 const changes=[];
 for(const [key,old] of baseline){
   const next=current.get(key),delta={};
   for(const field of SYNC_FIELDS)if(JSON.stringify(old[field])!==JSON.stringify(next[field]))delta[field]=structuredClone(next[field]);
   if(Object.keys(delta).length)changes.push({id:key,changes:delta});
 }
 return changes;
}

function control(tag,props={}){
 const item=document.createElement(tag);Object.assign(item,props);item.style.minHeight='44px';
 return item;
}
function button(id,text,action){
 const b=control('button',{id,textContent:text,type:'button'});b.onclick=action;return b;
}
function bar(...children){const d=document.createElement('div');d.className='workbar';d.append(...children);return d;}
export function bindGap16Panel({view,snapshot,restore,projectId=()=>null,notify=()=>{},checkpoint=()=>{},busy=()=>false,save,chooseImport,chooseExternalProject,validateSources=async()=>{},activateSources=async()=>{}}){
 const host=document.getElementById('scene-list');
 if(!host)throw Error('Scene hierarchy panel missing.');
 if(document.getElementById('gap16-panel'))throw Error('Scene management already mounted.');
 const panel=document.createElement('details');panel.id='gap16-panel';
 const summary=document.createElement('summary');summary.textContent='Scene management & versions';summary.style.minHeight='44px';panel.append(summary);
 host.insertAdjacentElement('afterend',panel);
 const search=control('input',{id:'gap16-search',type:'search',placeholder:'Search names, IDs, tags',maxLength:160});search.setAttribute('aria-label','Search scene');
 const filter=control('select',{id:'gap16-filter'});filter.setAttribute('aria-label','Filter scene visibility');filter.append(new Option('All objects','all'),new Option('Visible','visible'),new Option('Hidden','hidden'),new Option('Locked','locked'));
 panel.append(bar(search,filter));
 const rows=document.createElement('div');rows.id='gap16-rows';rows.style.maxHeight='280px';rows.style.overflow='auto';rows.setAttribute('role','group');rows.setAttribute('aria-label','Select scene objects');
 panel.append(rows);
 const status=document.createElement('output');status.id='gap16-status';status.setAttribute('role','status');
 let offset=0,root=null,selected=new Set(),byId=new Map(),running=false,storePromise,sourcePromise;
 const prev=button('gap16-prev','Previous',()=>{offset=Math.max(0,offset-40);refresh();});
 const next=button('gap16-next','Next',()=>{offset+=40;refresh();});
 const selectPage=button('gap16-page','Select page',()=>{for(const input of rows.querySelectorAll('input[type=checkbox]'))selected.add(input.value);refresh();});
 const clear=button('gap16-clear','Clear selection',()=>{selected.clear();refresh();});
 panel.append(bar(prev,next,selectPage,clear),status);
 const editValue=control('input',{id:'gap16-value',placeholder:'Collection name or comma-separated tags',maxLength:160});editValue.setAttribute('aria-label','Scene property value');
 const apply=(changes,single=false)=>{
   try{
     if(busy()||running)throw Error('Wait for current project operation.');
     const current=view();if(!selected.size)throw Error('Select scene objects first.');
     if(single&&selected.size!==1)throw Error('Select exactly one scene object.');
     if(applyManagedSceneEdit(current,[...selected].map(id=>({id,changes})))){
       notify('Scene management applied. Undo is available.');checkpoint();
     }
     refresh();
   }catch(error){notify(error.message,true);}
 };
 const collection=button('gap16-collection','Set collection',()=>apply({collection:editValue.value.trim()}));
 const tags=button('gap16-tags','Set tags',()=>apply({tags:editValue.value.split(',').map(t=>t.trim()).filter(Boolean)}));
 const rename=button('gap16-rename','Rename',()=>apply({name:editValue.value.trim()},true));
 const links=button('gap16-links','Set dependency IDs',()=>apply({links:editValue.value.split(',').map(t=>t.trim()).filter(Boolean)},true));
 panel.append(bar(editValue),bar(collection,tags,rename,links));
 panel.append(bar(button('gap16-hide','Hide',()=>apply({visible:false})),button('gap16-show','Show',()=>apply({visible:true})),
  button('gap16-lock','Lock',()=>apply({locked:true})),button('gap16-unlock','Unlock',()=>apply({locked:false}))));
 const parentId=control('input',{id:'gap16-parent',placeholder:'Parent group ID (empty = scene root)',maxLength:128});parentId.setAttribute('aria-label','Stable parent group ID');
 panel.append(bar(parentId,button('gap16-reparent','Reparent',()=>apply({parentId:parentId.value.trim()||null},true))));
 const sourceHeading=document.createElement('h3');sourceHeading.textContent='Linked source resources';panel.append(sourceHeading);
 const sourceSelect=control('select',{id:'gap16-source'});sourceSelect.setAttribute('aria-label','Imported local mesh source');
 const sourceStatus=document.createElement('output');sourceStatus.id='gap16-source-status';sourceStatus.setAttribute('role','status');
 const sources=()=>sourcePromise??=(openSourceStore().catch(error=>{sourcePromise=null;throw error;}));
 async function listSources(){
   const store=await sources(),list=await store.names(),previous=sourceSelect.value;
   sourceSelect.replaceChildren(new Option('Select local source',''),...list.map(name=>new Option(name,name)));
   if(list.includes(previous))sourceSelect.value=previous;
   sourceStatus.textContent=list.length+' imported local mesh source(s).';
 }
 // The source is a provenance/hash link, separate from material/mesh overrides.
 // Relinking restores availability for rebuild, not destructive replacement of edited geometry.
 function neededSources(projectBytes){
   const project=unpackProject(projectBytes).project,names=new Set(scriptSourceNames(project.script)),required=new Map();
   view()?.modelRoot?.traverse(object=>{
     const link=sceneMetadataFor(object)?.linkedAsset;
     if(!link)return;
     if(required.has(link.label)&&required.get(link.label).sha256!==link.sha256)throw Error('Conflicting linked resource hashes: '+link.label);
     required.set(link.label,link);names.add(link.label);
   });
   return [...names].map(name=>({name,link:required.get(name)}));
 }
 async function gatherSources(projectBytes){
   const needed=neededSources(projectBytes),store=await sources(),assets=[];
   for(const {name,link} of needed){
     const value=await store.get(name);
     if(!value)throw Error('Missing source '+name+'. Import the exact original resource before bundling.');
     if(link&&await linkedAssetStatus(link,()=>value)!=='available')throw Error('Source hash mismatch for '+name+'. Relink the exact original.');
     assets.push({label:name,bytes:value});
   }
   return assets;
 }
 async function gatherPinnedSources(bytes){return externalPinsInProject(bytes).length?gatherExternalPins(bytes,(await externalStore()).get):[];}
 /** Every file the project needs besides itself: available, missing or mismatch (the stored copy changed). */
 async function dependencies(projectBytes){
   const store=await sources(),rows=[],pins=externalPinsInProject(projectBytes);
   for(const {name,link} of neededSources(projectBytes)){
     const read=()=>store.get(name);
     rows.push({name,kind:'mesh resource',status:link?await linkedAssetStatus(link,read):await read()?'available':'missing'});
   }
   const read=pins.length?(await externalStore()).get:null;
   for(const pin of new Map(pins.map(p=>[p.sha256,p])).values())rows.push({name:pin.label,kind:'linked project',status:await externalProjectStatus(pin,read)});
   return rows;
 }
 panel.append(bar(sourceSelect,button('gap16-source-refresh','Refresh sources',()=>work(listSources))),bar(
  button('gap16-source-link','Link selected',()=>work(async()=>{
    const name=sourceSelect.value;if(!name)throw Error('Select a local imported source.');
    if(!selected.size)throw Error('Select scene objects first.');
    const original=view()?.modelRoot,ids=[...selected];
    const value=await (await sources()).get(name);
    if(!value)throw Error('Source no longer available.');
    const hash=await sha256(value);
    if(original!==view()?.modelRoot)throw Error('Scene changed before linking resource.');
    if(applyManagedSceneEdit(view(),ids.map(id=>({id,changes:{linkedAsset:{label:name,sha256:hash,byteLength:value.length}}}))))checkpoint();
    sourceStatus.textContent='Source linked by SHA-256. Baked edited geometry is unchanged.';refresh();
  })),button('gap16-source-unlink','Unlink selected',()=>apply({linkedAsset:null})),button('gap16-source-check','Check links',()=>work(async()=>{
    const v=view();if(!v?.modelRoot)throw Error('Build or open a scene first.');
    const store=await sources(),links=[];
    v.modelRoot.traverse(object=>{const link=sceneMetadataFor(object)?.linkedAsset;if(link&&(!selected.size||selected.has(sceneMetadataFor(object).id)))links.push(link);});
    if(!links.length)throw Error('No linked objects.');
    const states=await Promise.all(links.map(async link=>[link.label,await linkedAssetStatus(link,store.get)]));
    sourceStatus.textContent=states.map(([name,state])=>name+': '+state).join(' · ');
  }))),sourceStatus);
 // External project pins are independent from script asset imports. Explicit
 // picker callback never intercepts a normal project open.
 const external=document.createElement('details');external.id='gap16-external-project';
 const externalTitle=document.createElement('summary');externalTitle.textContent='Linked external project mesh';externalTitle.style.minHeight='44px';external.append(externalTitle);
 const explanation=document.createElement('p');explanation.textContent='Choose a saved static Sculta project or bundle; link compatible source mesh positions to your selected existing mesh. Local name, transform, material and UV remain unchanged. Source scripts never run. Refresh is explicit and Undo restores prior geometry and pin.';external.append(explanation);
 const externalStatus=document.createElement('output');externalStatus.id='gap16-external-status';externalStatus.setAttribute('role','status');
 const externalSelect=control('select',{id:'gap16-external-object'});externalSelect.setAttribute('aria-label','External saved mesh');
 let externalCandidate=null,externalStorePromise=null;
 const externalStore=()=>externalStorePromise??=(openExternalSourceStore().catch(error=>{externalStorePromise=null;throw error;}));
 function selectedExternalTarget(){
   validateReady(view());const mesh=view()?.selectedObject;if(!mesh?.isMesh)throw Error('Select a compatible mesh in the ordinary scene list or viewport.');return mesh;
 }
 async function stageExternal(bytes,bundle){
   externalCandidate=null;externalSelect.replaceChildren();
   const record=await inspectExternalProject(bytes,{bundle});
   if(record.projectId===projectId())throw Error('Cannot link this project to itself.');
   externalCandidate=record;externalSelect.replaceChildren(...record.candidates.map(row=>new Option(row.label,row.id)),...(record.groups??[]).map(row=>new Option('Group: '+row.label+' · '+row.meshIds.length+' meshes','group:'+row.id)));
   const link=sceneMetadataFor(view()?.selectedObject)?.linkedProject;
   if(link?.projectId===record.projectId&&record.candidates.some(row=>row.id===link.objectId))externalSelect.value=link.objectId;
   externalStatus.textContent='External '+record.label+' · '+record.candidates.length+' compatible source mesh(es) · '+(record.groups?.length??0)+' groups. Review before linking.';
 }
 async function onExternalProjectImport(name,bytes){
   if(!/\.(scultaproject|scultabundle)$/i.test(name))throw Error('Select a .scultaproject or .scultabundle source.');
   await stageExternal(bytes,/\.scultabundle$/i.test(name));return true;
 }
 external.append(bar(button('gap16-external-choose','Choose external project',()=>{
   if(!chooseExternalProject)return notify('External project picker unavailable.',true);
   if(running||busy())return notify('Wait for current project operation.',true);
   try{chooseExternalProject();}catch(error){notify(error.message,true);}
 })),bar(externalSelect),bar(button('gap16-external-link','Link / refresh positions',()=>work(async()=>{
   const target=selectedExternalTarget(),v=view(),record=externalCandidate,id=externalSelect.value;
   if(!record||!id||id.startsWith('group:'))throw Error('Choose an external saved mesh, or use the group link button.');
   const existing=sceneMetadataFor(target)?.linkedProject;
   const expected={version:1,projectId:record.projectId,objectId:id,sha256:record.sha256,byteLength:record.byteLength,label:record.label,geometryHash:'0'.repeat(64)};
   if(!globalThis.confirm('Apply external source mesh positions? Local object transform and material will remain unchanged, position edits may be replaced. Undo is available.'))return;
   const targetHash=await sha256(await packSharedMesh(v,target));
   const resource=await extractExternalMesh(record,id);let plan,installed=false;
   try{
     if(target!==selectedExternalTarget()||v!==view()||targetHash!==await sha256(await packSharedMesh(v,target)))throw Error('Scene or selection changed before linking.');
     plan=await planExternalLink(v,target,resource.mesh,expected,{currentProjectId:projectId()});
     await (await externalStore()).put(record);
     if(target!==selectedExternalTarget()||v!==view())throw Error('Scene or selection changed before linking.');
     applyExternalLink(v,target,plan);installed=true;checkpoint();
     externalStatus.textContent=(existing?'External link refreshed.':'External source linked.')+' Snapshot pinned; local pose/material kept.';
     refresh();
   }finally{resource.dispose();if(plan&&!installed)plan.next.dispose();}
 })),button('gap16-external-check','Check source',()=>work(async()=>{
   const mesh=selectedExternalTarget(),reference=sceneMetadataFor(mesh)?.linkedProject;
   if(!reference)throw Error('Selected mesh has no external link.');
   externalStatus.textContent=reference.label+' · '+await externalProjectStatus(reference,(await externalStore()).get)+'. Baked local mesh remains editable.';
 }))),bar(button('gap16-external-reload','Load pinned source',()=>work(async()=>{
   const mesh=selectedExternalTarget(),reference=sceneMetadataFor(mesh)?.linkedProject;
   if(!reference)throw Error('Selected mesh has no external link.');
   const store=await externalStore(),entry=await store.get(reference.sha256);
   if(!entry||await externalProjectStatus(reference,()=>entry)!=='available')throw Error('Pinned source missing or changed. Choose the exact original project file to recover it.');
   await stageExternal(entry.bytes,entry.bundle);
 })),button('gap16-external-unlink','Unlink',()=>work(async()=>{
   const mesh=selectedExternalTarget(),reference=sceneMetadataFor(mesh)?.linkedProject;
   if(!reference)throw Error('Selected mesh has no external source.');
   if(!globalThis.confirm('Unlink source? Local baked geometry remains unchanged and Undo can restore the link.'))return;
   view().swapSurfaces([{mesh,geometry:mesh.geometry,material:mesh.material,linkedProject:null}]);checkpoint();
   externalStatus.textContent='Source unlinked; baked mesh kept.';
 }))),bar(button('gap16-external-remove','Forget cached source',()=>work(async()=>{
   const mesh=selectedExternalTarget(),reference=sceneMetadataFor(mesh)?.linkedProject;
   if(!reference)throw Error('Selected mesh has no external link.');
   if(!globalThis.confirm('Forget the cached source bytes? Any other meshes pinned to the same file will report missing, but baked geometry stays intact. Reimport the exact source file to recover it.'))return;
   await (await externalStore()).remove(reference.sha256);externalStatus.textContent='Cached source removed. Pinned baked geometry remains editable; exact source can be reimported.';
 }))),externalStatus);
 panel.append(external);
 // Existing group keeps its local hierarchy and per-object overrides. All
 // matching static descendants receive new source positions in one history entry.
 external.insertBefore(bar(button('gap16-external-group','Link / refresh matching group',()=>work(async()=>{
   validateReady(view());const v=view(),target=v.selectedObject,record=externalCandidate,option=externalSelect.value;
   if(!target||target.isMesh||!option.startsWith('group:')||!record)throw Error('Select a local hierarchy group and an external group.');
   const id=option.slice(6),candidate=record.groups.find(row=>row.id===id);
   if(!candidate)throw Error('Choose a compatible external group.');
   if(!globalThis.confirm('Refresh '+candidate.meshIds.length+' matched static mesh positions? Local group hierarchy, object transforms and material remain unchanged. Undo restores all together.'))return;
   const resource=await extractExternalHierarchy(record,id);let plan,installed=false;
   try{
     if(v!==view()||target!==v.selectedObject)throw Error('Scene selection changed before linking.');
     plan=await planExternalHierarchyLink(v,target,resource.group,resource.meshes,record,{currentProjectId:projectId()});
     await (await externalStore()).put(record);
     if(v!==view()||target!==v.selectedObject)throw Error('Scene selection changed before linking.');
     const count=applyExternalHierarchyLink(v,target,plan);installed=true;checkpoint();refresh();
     externalStatus.textContent='External group linked · '+count+' meshes. Local hierarchy and overrides kept; Undo available.';
   }finally{resource.dispose();if(!installed&&plan)disposeExternalHierarchyPlan(plan);}
 }))),externalStatus);
 // Link exact library bytes through the same content-verified mesh asset store
 // already used for portable CAD dependencies. Library origin/credit remains in GLB extras.
 const librarySource=control('select',{id:'gap16-library-source'});librarySource.setAttribute('aria-label','Local library mesh source');
 panel.append(bar(librarySource,button('gap16-library-refresh','Find library meshes',()=>work(async()=>{
   const entries=await listLibraryMeshSources();
   librarySource.replaceChildren(...entries.map(row=>new Option(row.name+(row.credit?' · '+row.credit:''),row.name)));
   sourceStatus.textContent=entries.length+' reusable library mesh source(s).';
 }))),bar(button('gap16-library-link','Pin selected library source',()=>work(async()=>{
   const name=librarySource.value;if(!name||!selected.size)throw Error('Choose a library source and scene objects first.');
   const v=view(),original=v.modelRoot,ids=[...selected],source=await readLibraryMeshSource(name),hash=await sha256(source.bytes);
   validateImport(source.bytes,'library.glb');
   const label='library-'+hash+'.glb';
   if(original!==view()?.modelRoot)throw Error('Scene changed before linking library resource.');
   const store=await sources(),installed=await store.install([{sha256:hash,labels:[label],bytes:source.bytes}],async(name,bytes)=>validateSources([{name,bytes}]));
   try{
     if(original!==view()?.modelRoot)throw Error('Scene changed before linking library resource.');
     if(applyManagedSceneEdit(view(),ids.map(id=>({id,changes:{linkedAsset:{label,sha256:hash,byteLength:source.bytes.length}}}))))checkpoint();
   }catch(error){await store.rollback(installed);throw error;}
   await activateSources(installed);await listSources();refresh();
   sourceStatus.textContent='Exact library source pinned by SHA-256; existing scene geometry and material overrides kept.';
 }))));
 const heading=document.createElement('h3');heading.textContent='Project version history';panel.append(heading);
 const description=control('input',{id:'gap16-description',placeholder:'Version note',maxLength:120});description.setAttribute('aria-label','Version note');
 const versions=control('select',{id:'gap16-versions'});versions.setAttribute('aria-label','Stored project versions');
 const historyStatus=document.createElement('output');historyStatus.id='gap16-version-status';historyStatus.setAttribute('role','status');
 let knownVersions=[];
 const getStore=()=>storePromise??=(openVersionStore().catch(error=>{storePromise=null;throw error;}));
 async function list(){
   const store=await getStore();
   knownVersions=await store.list();
   const selected=versions.value;
   versions.replaceChildren(...knownVersions.slice().reverse().map(v=>new Option(v.description+' · '+new Date(v.time).toLocaleString()+' · '+v.projectId.slice(0,12),v.id)));
   if([...versions.options].some(o=>o.value===selected))versions.value=selected;
   historyStatus.textContent=knownVersions.length+' verified local versions · '+(knownVersions.reduce((n,v)=>n+v.size,0)/1048576).toFixed(2)+' MiB / 64 MiB';
 }
 const work=async(fn)=>{
   if(running||busy())return notify('Wait for the active project operation.',true);
   running=true;
   try{await fn();}catch(error){notify(error.message,true);historyStatus.textContent=error.message;}finally{running=false;}
 };
 async function saveVersion(note,{guard=()=>{},signal}={}){
   guard();
   if(!view()?.modelRoot)throw Error('Build or open a scene first.');
   const original=view().modelRoot;
   if(view()?.sculptStroke||view()?.paint?.drawing||view()?.weights?.drawing)throw Error('Finish the active stroke before saving a version.');
   const store=await getStore(),bytes=await snapshot(),p=unpackProject(bytes).project,pid=projectId()??p.id;
   guard();
   if(original!==view()?.modelRoot)throw Error('Scene changed during version save.');
   const prior=(await store.list(pid)).at(-1)?.id??null;
   const assets=await gatherSources(bytes),pins=await gatherPinnedSources(bytes);
   guard();
   const saved=await store.save(bytes,{assets,pins,projectId:pid,description:note,expectedHead:prior,previousVersion:prior,signal,stillCurrent:()=>{guard();return !signal?.aborted&&original===view()?.modelRoot;}});
   await list();versions.value=saved.id;notify('Local project version saved.');return saved;
 }
 panel.append(bar(description,button('gap16-version-save','Save version',()=>work(()=>saveVersion(description.value.trim()||'Saved version')))));
 panel.append(bar(versions,button('gap16-version-refresh','Refresh',()=>work(list))),bar(
  button('gap16-version-diff','Compare previous',()=>work(async()=>{
    const entry=knownVersions.find(v=>v.id===versions.value),store=await getStore();
    if(!entry)throw Error('Select a saved version.');
    const previous=knownVersions.filter(v=>v.projectId===entry.projectId&&v.id!==entry.id&&v.time<=entry.time).at(-1);
    if(!previous)throw Error('No previous retained version for this project.');
    const comparison=diffBundle(await store.read(previous.id),await store.read(entry.id));
    historyStatus.textContent=(comparison.projectChanged?'Project bytes changed':'Project bytes unchanged')+' · '+comparison.addedAssets.length+' resource hashes added · '+comparison.removedAssets.length+' removed · '+(comparison.addedPins?.length??0)+' external source pins added · '+(comparison.removedPins?.length??0)+' removed';
  })),
  button('gap16-version-restore','Restore version',()=>work(async()=>{
    if(!versions.value)throw Error('Select a saved version.');
    if(!globalThis.confirm('Restore this verified local project version? Export unsaved work first.'))return;
    const data=await (await getStore()).read(versions.value);await restoreBundle(data);refresh();await list();notify('Verified version restored.');
  }))),historyStatus);
 async function restoreBundle(bundle){
   const decoded=unpackProject(bundle.projectBytes);
   const scene=decoded.bytes??(decoded.project.sceneSnapshot?base64ToBytes(decoded.project.sceneSnapshot.data):null);
   if(scene)validateImport(scene,'project.glb');
   const store=await sources();
   // Validate resources before committing anything. No scripts or external URLs.
   const staged=bundle.assets.flatMap(asset=>asset.labels.map(name=>({name,bytes:asset.bytes})));
   for(const entry of staged)validateImport(entry.bytes,entry.name);
   await validateSources(staged);
   const pinned=await preparePortablePins(bundle.projectBytes,bundle.pins??[]);
   const pinStore=pinned.length?await externalStore():null;
   const installed=await store.install(bundle.assets);let installedPins=[];
   try{
     if(pinStore)installedPins=await pinStore.install(pinned);
     await restore(bundle.projectBytes);
   }catch(error){
     try{if(pinStore)await pinStore.rollback(installedPins);}finally{await store.rollback(installed);}
     throw error;
   }
   // A loaded project does not need the CAD sources until rebuilding the script.
   // Register after successful restore so failed scene import never changes engine assets.
   await activateSources(installed);
   return installed;
 }
 async function onBundleImport(bytes){
   const bundle=await readProjectBundle(bytes,{limitBytes:25*1024*1024});
   if(!globalThis.confirm('Restore verified Sculta bundle? '+bundle.assets.length+' mesh resource(s), '+(bundle.pins?.length??0)+' external source pin(s). Existing same-name files are never overwritten. Export unsaved work first.'))return false;
   // Existing caller owns the appBusy import lock. No nested busy check.
   const installed=await restoreBundle(bundle);
   refresh();await listSources();
   notify('Project bundle restored · '+installed.length+' missing source(s) recovered.');return true;
 }
 panel.append(bar(button('gap16-bundle-export','Export project bundle',()=>work(async()=>{
   if(!save)throw Error('Native export unavailable.');
   if(!view()?.modelRoot)throw Error('Build or open a scene first.');
   const original=view().modelRoot,bytes=await snapshot(),project=unpackProject(bytes).project;
   const assets=await gatherSources(bytes),pins=await gatherPinnedSources(bytes);
   if(original!==view()?.modelRoot)throw Error('Scene changed during bundle export.');
   const output=await createProjectBundle(bytes,{assets,pins,projectId:project.id,limitBytes:25*1024*1024});
   if(original!==view()?.modelRoot)throw Error('Scene changed during bundle export.');
   const filename=project.name.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,75)||'Sculta_project';
   save(filename+'.scultabundle',output);notify('Verified project bundle prepared.');
 })),button('gap16-bundle-import','Import project bundle',()=>{if(!chooseImport)return notify('Native import unavailable.',true);chooseImport();})));
 const syncPanel=document.createElement('details');syncPanel.id='gap16-local-sync';
 const syncSummary=document.createElement('summary');syncSummary.textContent='Local tab collaboration';syncSummary.style.minHeight='44px';syncPanel.append(syncSummary);
 const syncHint=document.createElement('p');syncHint.textContent='Same-browser tabs only. Share invitations only with your own trusted tabs. Open the same saved project first. Explicit push/pull syncs names, tags, collections, visibility and locks; selected static mesh positions can be published/pulled separately; material, topology and sources do not transfer.';syncPanel.append(syncHint);
 const invite=control('textarea',{id:'gap16-sync-invitation',rows:3,maxLength:1000,placeholder:'Local invitation'});invite.setAttribute('aria-label','Local collaboration invitation');invite.style.width='100%';
 const role=control('select',{id:'gap16-sync-role'});role.setAttribute('aria-label','Invitation permission');role.append(new Option('Editor','editor'),new Option('Read only','viewer'));
 const syncStatus=document.createElement('output');syncStatus.id='gap16-sync-status';syncStatus.setAttribute('role','status');syncStatus.textContent='Disconnected';
 let connection=null,hosting=null,syncRoot=null,baseSync=null,permission='viewer',pendingOp=null,sentOps=[],lastInvitation=null;
 const appliedMeshHashes=new Map();
 const presenceStatus=document.createElement('output');presenceStatus.id='gap16-presence-status';presenceStatus.setAttribute('role','status');presenceStatus.textContent='Selection presence off; share manually for 30 seconds.';
 const syncWork=fn=>work(async()=>{try{await fn();}catch(error){syncStatus.textContent=error.message;throw error;}});
 function syncNodes(){validateReady(view());return sceneState(view()).graph.snapshot();}
 function checkSession(){if(!connection||syncRoot!==view()?.modelRoot)throw Error('Open the same project and connect before synchronization.');}
 function disconnect(keepInvitation=false){
   if(connection&&!hosting){const previous=connection;void previous.setPresence(null).catch(()=>{}).finally(()=>previous.close());}else connection?.close();hosting?.transport.close();connection=null;hosting=null;baseSync=null;syncRoot=null;permission='viewer';pendingOp=null;sentOps=[];lastInvitation=null;appliedMeshHashes.clear();
   if(!keepInvitation)invite.value='';
   syncStatus.textContent='Disconnected. Current local scene is preserved.';presenceStatus.textContent='Selection presence off; share manually for 30 seconds.';
 }
 function applyRemote(remote,before){
   const nodes=syncNodes(),changes=diffManagedMetadata(nodes,remote.nodes);
   if(changes.length){
     if(!globalThis.confirm('Apply '+changes.length+' remote scene metadata edit(s) locally? Undo is available.'))throw Error('Remote changes not applied.');
     if(applyManagedSceneEdit(view(),changes))checkpoint();
   }
   baseSync=structuredClone(remote);sentOps=[];refresh();
   syncStatus.textContent='Synchronized · revision '+remote.revision;
 }
 syncPanel.append(bar(button('gap16-sync-host','Host local session',()=>syncWork(async()=>{
   if(connection)throw Error('Disconnect current synchronization first.');
   const nodes=syncNodes();if(nodes.length>500)throw Error('Local editor collaboration currently supports up to 500 scene objects.');
   let pid=projectId();
   // A stable native project ID establishes the common scene lineage.
   if(!pid){const original=view().modelRoot;pid=unpackProject(await snapshot()).project.id;if(original!==view()?.modelRoot)throw Error('Scene changed while starting collaboration.');}
   const {server,ownerToken}=createSyncSession(nodes,{requireGeometryPayload:true}),transport=hostLocalSync(server);
   hosting={server,ownerToken,transport,pid};syncRoot=view().modelRoot;permission='owner';connection=connectLocalSync(transport.channel,ownerToken);
   baseSync=server.snapshot(ownerToken);syncStatus.textContent='Hosting local project · revision 0. Save and open same project in second tab.';
 })),button('gap16-sync-disconnect','Disconnect',()=>{if(!connection)return notify('Not connected.');if(globalThis.confirm('Disconnect? Local edits remain; unsynchronized edits will not be pushed.'))disconnect(true);})));
 syncPanel.append(bar(role,button('gap16-sync-invite','Create invitation',()=>syncWork(async()=>{
   if(!hosting)throw Error('Only a local host creates invitations.');
   if(lastInvitation)hosting.server.revoke(hosting.ownerToken,lastInvitation);
   const token=hosting.server.grant(hosting.ownerToken,'tab-'+crypto.randomUUID(),role.value);lastInvitation=token;
   invite.value=JSON.stringify({version:1,channel:hosting.transport.channel,token,projectId:hosting.pid,role:role.value});
   syncStatus.textContent='Local invitation ready. Paste into another trusted same-browser tab.';
 })),button('gap16-sync-revoke','Revoke invite',()=>syncWork(async()=>{
   if(!hosting||!lastInvitation)throw Error('No active invitation.');
   hosting.server.revoke(hosting.ownerToken,lastInvitation);lastInvitation=null;invite.value='';syncStatus.textContent='Last local invitation revoked.';
 }))),invite,bar(button('gap16-sync-join','Join local session',()=>syncWork(async()=>{
   if(connection)throw Error('Disconnect current synchronization first.');
   const parsed=JSON.parse(invite.value);
   if(parsed?.version!==1||!['editor','viewer'].includes(parsed.role)||parsed.projectId!==projectId())throw Error('Different project identity. Open the shared project version first.');
   const candidate=connectLocalSync(parsed.channel,parsed.token);
   try{
     const remote=await candidate.snapshot(),local=syncNodes(),differences=diffManagedMetadata(local,remote.nodes);
     if(differences.length&&!globalThis.confirm('Apply '+differences.length+' host metadata edits to this local project copy?'))throw Error('Join canceled.');
     if(differences.length&&applyManagedSceneEdit(view(),differences))checkpoint();
     baseSync=remote;connection=candidate;syncRoot=view().modelRoot;permission=parsed.role;
     refresh();syncStatus.textContent='Connected · '+permission+' · revision '+remote.revision;
   }catch(error){candidate.close();throw error;}
 })),button('gap16-sync-push','Push edits',()=>syncWork(async()=>{
   checkSession();if(permission==='viewer')throw Error('Read-only invitation: cannot push.');
   // Detect actual local metadata changes including global Undo/Redo, not just panel button edits.
   const local=syncNodes(),changes=diffManagedMetadata(baseSync.nodes,local);
   if(!changes.length){syncStatus.textContent='No local metadata changes to push.';return;}
   if(changes.length>128)throw Error('Push up to 128 changed objects per sync operation.');
   // Retain the same request ID across a transport timeout. Conflicts preserve local scene.
   const fingerprint=JSON.stringify(changes);
   if(!pendingOp||pendingOp.fingerprint!==fingerprint)pendingOp={fingerprint,operation:{id:crypto.randomUUID(),baseRevision:baseSync.revision,updates:changes,...(sentOps.length?{predecessors:sentOps.slice(-128)}:{})}};
   const sent=pendingOp.operation;
   await connection.apply(sent);
   // Keep the sent changes acknowledged even if a follow-up fetch fails.
   const committed=await connection.snapshot();
   pendingOp=null;
   if(syncRoot!==view()?.modelRoot)throw Error('Scene changed during synchronization.');
   const current=syncNodes();
   if(JSON.stringify(current)!==JSON.stringify(local)){
     // Keep the old base: remote edits not yet shown here must still conflict, not be overwritten.
     sentOps.push(sent.id);throw Error('Local scene changed during push. Review and push remaining edits.');
   }
   // Apply newly arrived non-overlapping remote fields without discarding local edits.
   applyRemote(committed,local);
 })),button('gap16-sync-pull','Pull changes',()=>syncWork(async()=>{
   checkSession();
   const local=syncNodes();
   if(diffManagedMetadata(baseSync.nodes,local).length){
     if(!globalThis.confirm('Unsynchronized local metadata edits exist. Pull host values and discard local metadata changes? They are saved as a project version first.'))throw Error('Local edits preserved.');
     await saveVersion('Local edits before pull');
   }
   const committed=await connection.snapshot();
   if(syncRoot!==view()?.modelRoot)throw Error('Scene changed during synchronization.');
   if(JSON.stringify(syncNodes())!==JSON.stringify(local))throw Error('Scene changed while pulling. Retry.');
   pendingOp=null;applyRemote(committed,local);
 }))),syncStatus);
 // Transient selection presence is explicitly opt-in and carries only a
 // stable scene ID. It never publishes geometry, filenames or project content.
 async function refreshPresence(action){
   checkSession();const current=connection,scene=syncRoot,v=view();
   if(action==='share'){
     const selection=v.selectedObject,selectedId=selection?sceneMetadataFor(selection)?.id??null:null;
     await current.setPresence({selected:selectedId});
   }else if(action==='clear')await current.setPresence(null);
   const active=await current.listPresence();
   if(connection!==current||view()?.modelRoot!==scene)return;
   const nodes=sceneState(v).graph.snapshot(),names=new Map(nodes.map(node=>[node.id,node.name]));
   presenceStatus.textContent=active.length+' active · '+active.map(({actorId,selected})=>actorId.slice(0,12)+': '+(selected?names.get(selected)??'Unknown object':'No selected object')).join(' · ');
 }
 syncPanel.append(bar(button('gap16-presence-share','Share selection (30s)',()=>syncWork(()=>refreshPresence('share'))),button('gap16-presence-refresh','Refresh presence',()=>syncWork(()=>refreshPresence('refresh'))),button('gap16-presence-clear','Clear my presence',()=>syncWork(()=>refreshPresence('clear')))),presenceStatus);
 // Positions are independent of metadata pushes; track only the mesh revisions
 // actually applied on this local copy, never implicitly advance from metadata pulls.
 function sharedSelection(){
   checkSession();const v=view(),mesh=v.selectedObject;
   if(!mesh?.isMesh)throw Error('Select a static mesh in the ordinary scene list or viewport.');
   return {v,mesh,id:ensureSceneMetadata(mesh).id,original:mesh.geometry};
 }
 async function sameSelection(target,bytes){
   const current=sharedSelection();
   if(current.mesh!==target.mesh||current.original!==target.original||await sha256(await packSharedMesh(current.v,current.mesh))!==await sha256(bytes))
     throw Error('Local mesh changed during collaboration. Retry.');
 }
 syncPanel.append(bar(button('gap16-sync-publish-mesh','Publish selected mesh positions',()=>syncWork(async()=>{
   if(permission==='viewer')throw Error('Read-only invitation: cannot publish geometry.');
   const target=sharedSelection(),bytes=await packSharedMesh(target.v,target.mesh),hash=await sha256(bytes);
   const remote=await connection.snapshot(),published=new Map(remote.geometry).get(target.id);
   if(published===hash){appliedMeshHashes.set(target.id,hash);syncStatus.textContent='Selected mesh already synchronized.';return;}
   if(published!==appliedMeshHashes.get(target.id))throw Error('Remote mesh changed. Pull its positions before publishing a new edit.');
   if(!globalThis.confirm('Publish selected mesh positions to trusted local collaborators? Topology and materials will not change.'))return;
   const lease=await connection.acquireMeshLease(target.id);
   try{
     await sameSelection(target,bytes);
     await connection.uploadGeometry(target.id,lease,hash,bytes);
     await sameSelection(target,bytes);
     const result=await connection.apply({id:crypto.randomUUID(),baseRevision:remote.revision,lease:{[target.id]:lease},updates:[{id:target.id,changes:{geometryHash:hash}}]});
     appliedMeshHashes.set(target.id,hash);syncStatus.textContent='Mesh positions published · revision '+result.revision+' · '+bytes.length+' bytes.';
   }finally{try{await connection.releaseMeshLease(target.id,lease);}catch{}}
 })),button('gap16-sync-pull-mesh','Pull selected mesh positions',()=>syncWork(async()=>{
   const target=sharedSelection(),before=await packSharedMesh(target.v,target.mesh),currentHash=await sha256(before);
   const remote=await connection.snapshot(),hash=new Map(remote.geometry).get(target.id);
   if(!hash)throw Error('No published positions for selected mesh.');
   if(hash===currentHash){appliedMeshHashes.set(target.id,hash);syncStatus.textContent='Selected mesh already synchronized.';return;}
   const bytes=await connection.readGeometry(target.id,hash);
   const replacement=await prepareSharedMesh(target.v,target.mesh,bytes,hash);
   let installed=false;
   try{
     if(!globalThis.confirm('Replace selected local mesh positions with published positions? Local edits may be replaced; Undo is available.'))return;
     await sameSelection(target,before);
     installSharedMesh(target.v,target.mesh,replacement,target.original);
     installed=true;appliedMeshHashes.set(target.id,hash);checkpoint();
     syncStatus.textContent='Mesh positions pulled · revision '+remote.revision+' · Undo available.';
   }finally{if(!installed)replacement.dispose();}
 }))));
 panel.append(syncPanel);
 // Explicit developer transport only in an editor served by the localhost
 // reference host. APK file/WebView origins never expose these controls.
 if(globalThis.location?.protocol==='http:'&&globalThis.location?.hostname==='127.0.0.1'&&new URLSearchParams(globalThis.location.search).get('devSync')==='1'){
   const dev=document.createElement('details');dev.id='gap16-dev-sync';
   const title=document.createElement('summary');title.textContent='Localhost development project sync';title.style.minHeight='44px';dev.append(title);
   const hint=document.createElement('p');hint.textContent='Optional localhost reference server. Project bundles transfer to this computer only. In-memory sessions are cleared when stopped; the optional private journal allows owner-authorized crash recovery. No internet account, public deployment or automatic upload.';dev.append(hint);
   const devStatus=document.createElement('output');devStatus.id='gap16-dev-status';devStatus.setAttribute('role','status');
   const admin=control('input',{id:'gap16-dev-admin',type:'password',placeholder:'Host administrator capability',maxLength:128});admin.setAttribute('aria-label','Host administrator capability');
   const invitation=control('textarea',{id:'gap16-dev-invitation',rows:3,maxLength:1000,placeholder:'Project session invitation'});invitation.setAttribute('aria-label','Development project invitation');invitation.style.width='100%';
   const devRole=control('select',{id:'gap16-dev-role'});devRole.append(new Option('Editor','editor'),new Option('Read only','viewer'));devRole.setAttribute('aria-label','Development invitation permission');
   const bundles=control('select',{id:'gap16-dev-versions'});bundles.setAttribute('aria-label','Published project bundles');
   let devConnection=null,devIdentity=null,devToken=null,devPermission='viewer',devTransfer=null,devPausedUpload=null,devClient=null,devReview=false,devQueueStorePromise=null;
   const devQueueStore=()=>devQueueStorePromise??=(openOfflineQueueStore().catch(error=>{devQueueStorePromise=null;throw error;}));
   function queueIdentity(){assertDev();return {projectId:devIdentity,sessionId:devConnection.sessionId};}
   async function queueRestore(remote){const stored=await (await devQueueStore()).get(queueIdentity());devClient=stored?new SyncClient(stored.base,stored.queue):new SyncClient(remote);return stored?.queue.length??0;}
   async function persistDevQueue(){const store=await devQueueStore(),identity=queueIdentity(),queue=devClient.exportQueue();if(queue.length)await store.put({...identity,base:devClient.exportBase(),queue});else await store.remove(identity);}
   const devWork=fn=>work(async()=>{try{await fn();}catch(error){devStatus.textContent=error.message;throw error;}});
   function assertDev(){if(!devConnection)throw Error('Connect localhost project sync first.');}
   function checkDevProject(){assertDev();if(projectId()!==devIdentity)throw Error('Open the connected project before uploading.');}
   async function listDev(){
     assertDev();const list=await devConnection.listBundles();
     bundles.replaceChildren(...list.map(row=>new Option(row.hash.slice(0,12)+' · '+(row.size/1048576).toFixed(2)+' MiB',row.hash)));
     devStatus.textContent=list.length+' published verified bundle(s).';
   }
   dev.append(bar(admin,button('gap16-dev-host','Host project',()=>devWork(async()=>{
     if(devConnection)throw Error('Disconnect current development session first.');
     validateReady(view());const original=view().modelRoot,bytes=await snapshot(),pid=unpackProject(bytes).project.id;
     if(original!==view()?.modelRoot)throw Error('Scene changed during host setup.');
     const nodes=syncNodes();
     const result=await connectDevSync(location.origin).host(admin.value,pid,nodes);
     admin.value='';devIdentity=pid;devPermission='owner';devConnection=connectDevSync(location.origin,result);await queueRestore(await devConnection.snapshot());
     devStatus.textContent='Localhost project hosted. Explicitly upload a bundle to share a snapshot.';
   }))),bar(devRole,button('gap16-dev-invite','Create invitation',()=>devWork(async()=>{
     assertDev();if(devPermission!=='owner')throw Error('Only the host can invite.');
     const requestedRole=devRole.value;invitation.value='';invitation.readOnly=true;devStatus.textContent='Creating invitation…';
     try{
       if(devToken){await devConnection.revoke(devToken);devToken=null;}
       devToken=await devConnection.grant('dev-'+crypto.randomUUID(),requestedRole);
       invitation.value=JSON.stringify({version:1,sessionId:devConnection.sessionId,token:devToken,projectId:devIdentity,role:requestedRole});
     }finally{invitation.readOnly=false;}
     devStatus.textContent='Invitation ready for another trusted local development client.';
   })),button('gap16-dev-owner-resume','Show owner reconnect code',()=>devWork(async()=>{
     assertDev();if(devPermission!=='owner')throw Error('Only the owner can view the owner reconnect code.');
     if(!globalThis.confirm('Show this private owner capability for your own later localhost reconnection? Do not share it.'))return;
     invitation.value=JSON.stringify({version:1,sessionId:devConnection.sessionId,token:devConnection.token,projectId:devIdentity,role:'owner'});
     devStatus.textContent='Private owner reconnect code ready. Keep it private.';
   })),button('gap16-dev-revoke','Revoke invitation',()=>devWork(async()=>{
     assertDev();if(devPermission!=='owner'||!devToken)throw Error('No active invitation.');
     await devConnection.revoke(devToken);devToken=null;invitation.value='';devStatus.textContent='Invitation revoked.';
   }))),invitation,bar(button('gap16-dev-join','Connect',()=>devWork(async()=>{
     if(devConnection)throw Error('Disconnect current development session first.');
     let parsed;try{parsed=JSON.parse(invitation.value);}catch{throw Error('Invalid localhost invitation. Paste the complete invitation from the host.');}
     if(parsed?.version!==1||!['viewer','editor','owner'].includes(parsed.role)||typeof parsed.sessionId!=='string'||typeof parsed.token!=='string')
       throw Error('Invalid localhost invitation.');
     const candidate=connectDevSync(location.origin,parsed),remote=await candidate.snapshot();
     if(remote.projectId!==parsed.projectId||remote.role!==parsed.role)throw Error('Project invitation identity or permission mismatch.');
     devConnection=candidate;devIdentity=remote.projectId;devPermission=remote.role;const queued=await queueRestore(remote);await listDev();
     const differs=projectId()===devIdentity?diffManagedMetadata(syncNodes(),remote.nodes).length:0;
     devReview=!queued&&differs>0;
     if(devReview)devStatus.textContent+=' '+differs+' object(s) differ from the host. Pull metadata before editing, or queue to replace the host values.';
   })),button('gap16-dev-disconnect','Disconnect',()=>{
     if(running||devTransfer)return notify('Pause or finish the transfer first.',true);
     if(devPausedUpload&&!globalThis.confirm('Disconnect and discard captured upload? The server’s partial upload expires after 30 minutes.'))return;
     devConnection=null;devIdentity=null;devPermission='viewer';devToken=null;devPausedUpload=null;devClient=null;devReview=false;invitation.value='';bundles.replaceChildren();devStatus.textContent='Disconnected. Local project preserved.';
   })));
   dev.append(bar(button('gap16-dev-upload','Upload / resume project',()=>devWork(async()=>{
     checkDevProject();if(devPermission==='viewer')throw Error('Read-only invitation: cannot upload.');
     if(!globalThis.confirm(devPausedUpload?'Resume the original captured project snapshot upload? Later local edits remain local.':'Share the current project and its linked local sources with this localhost session?'))return;
     if(!devPausedUpload){
       const original=view()?.modelRoot,bytes=await snapshot(),project=unpackProject(bytes).project,assets=await gatherSources(bytes),pins=await gatherPinnedSources(bytes);
       if(project.id!==devIdentity||original!==view()?.modelRoot)throw Error('Project changed before upload.');
       const exact=await createProjectBundle(bytes,{assets,pins,projectId:project.id,limitBytes:25*1024*1024});
       if(original!==view()?.modelRoot||projectId()!==devIdentity)throw Error('Project changed before upload.');
       devPausedUpload=exact;
     }
     const controller=new AbortController();devTransfer=controller;
     try{
       await devConnection.uploadBundle(devPausedUpload,{signal:controller.signal,onProgress:(done,total)=>devStatus.textContent='Uploading '+Math.floor(100*done/total)+'%.'});
       devPausedUpload=null;await listDev();notify('Verified localhost project snapshot uploaded.');
     }finally{devTransfer=null;}
   })),button('gap16-dev-pause','Pause transfer',()=>{devTransfer?.abort();})),bar(button('gap16-dev-cancel-upload','Cancel paused upload',()=>devWork(async()=>{
     if(!devPausedUpload)throw Error('No captured upload.');
     const hash=await sha256(devPausedUpload),transfer=await devConnection.beginBundle({hash,size:devPausedUpload.length});
     if(transfer.id)await devConnection.cancelBundle(transfer.id);
     devPausedUpload=null;devStatus.textContent='Paused upload discarded.';
   }))),bar(bundles,button('gap16-dev-refresh','Refresh bundles',()=>devWork(listDev))),bar(button('gap16-dev-restore','Download & restore selected',()=>devWork(async()=>{
     assertDev();const hash=bundles.value;if(!hash)throw Error('Select a published project bundle.');
     if(!globalThis.confirm('Download this verified project snapshot and restore it locally? Export unsaved work first. Existing same-name source files are never overwritten.'))return;
     const controller=new AbortController();devTransfer=controller;
     try{
       const bytes=await devConnection.downloadBundle(hash,{signal:controller.signal,onProgress:(done,total)=>devStatus.textContent='Downloading '+Math.floor(100*done/total)+'%.'});
       const bundle=await readProjectBundle(bytes,{limitBytes:25*1024*1024});
       if(bundle.projectId!==devIdentity)throw Error('Downloaded project identity mismatch.');
       await restoreBundle(bundle);refresh();await listSources();
       devStatus.textContent='Verified localhost project restored. Local edits may continue.';
     }finally{devTransfer=null;}
   }))),devStatus);
   // Opt-in metadata queue uses actual viewport edits, retains original
   // revisions on reconnect, and saves before attempting remote transmission.
   dev.append(bar(button('gap16-dev-queue','Queue local metadata edits',()=>devWork(async()=>{
     checkDevProject();if(devPermission==='viewer')throw Error('Read-only invitation: cannot queue edits.');
     const changes=diffManagedMetadata(devClient.localSnapshot.nodes,syncNodes());
     if(!changes.length){devStatus.textContent='No pending local metadata edits.';return;}
     if(changes.length>128)throw Error('Queue up to 128 edited objects at a time.');
     if(devReview&&!globalThis.confirm('This scene already differed from the host when you connected. Queue values that replace the host on '+changes.length+' object(s)?'))throw Error('Not queued. Pull metadata to take the host values.');
     const previous={base:devClient.exportBase(),queue:devClient.exportQueue()};
     devClient.enqueue(changes);
     try{await persistDevQueue();}catch(error){devClient=new SyncClient(previous.base,previous.queue);throw error;}
     devReview=false;
     devStatus.textContent=devClient.exportQueue().length+' offline metadata operation(s) saved locally. No data sent yet.';
   })),button('gap16-dev-flush','Send queued metadata',()=>devWork(async()=>{
     checkDevProject();if(devPermission==='viewer')throw Error('Read-only invitation: cannot send edits.');
     const before=devClient.exportQueue().length;
     if(!before){devStatus.textContent='No queued metadata edits.';return;}
     if(!globalThis.confirm('Send '+before+' queued metadata operation(s) to this localhost project?'))return;
     // Persist the remaining queue before reporting. A crash before this save
     // resends exactly the same operation IDs. Server idempotency preserves revision ordering.
     const result=await devClient.flushAsync(async op=>{
       const ack=await devConnection.apply(op);return ack;
     });
     await persistDevQueue();
     devStatus.textContent=result.remaining?(result.remaining+' offline operation(s) retained · '+result.error):'Queued metadata synchronized ('+result.accepted.length+' accepted).';
   }))),bar(button('gap16-dev-pull-meta','Pull metadata',()=>devWork(async()=>{
     checkDevProject();
     if(devClient.exportQueue().length)throw Error('Send or discard queued edits before pulling metadata.');
     const local=syncNodes(),remote=await devConnection.snapshot(),changes=diffManagedMetadata(local,remote.nodes);
     if(!changes.length){devClient.reconcile(remote);devReview=false;devStatus.textContent='Local metadata already synchronized.';return;}
     if(!globalThis.confirm('Apply '+changes.length+' remote metadata edits to this local project? Undo is available.'))return;
     if(devReview||diffManagedMetadata(devClient.localSnapshot.nodes,local).length)await saveVersion('Local edits before pull');
     if(JSON.stringify(syncNodes())!==JSON.stringify(local))throw Error('Local metadata changed while pulling.');
     applyManagedSceneEdit(view(),changes);checkpoint();devClient.reconcile(remote);devReview=false;refresh();
     devStatus.textContent='Remote scene metadata pulled; Undo available.';
   })),button('gap16-dev-discard-meta','Discard queued metadata',()=>devWork(async()=>{
     assertDev();if(!globalThis.confirm('Discard unsent metadata queue? Current local scene remains unchanged.'))return;
     await (await devQueueStore()).remove(queueIdentity());
     // Keep the last seen base, so host edits not yet pulled still conflict.
     for(const op of devClient.exportQueue())devClient.discardOperation(op.id);
     devStatus.textContent='Offline metadata queue discarded; local scene kept. Pull metadata to take the host values.';
   }))));
   panel.append(dev);
 }

 function refresh(){
   if(!panel.open)return;
   try{
     const v=view();if(v?.modelRoot!==root){if(connection&&syncRoot!==v?.modelRoot)disconnect(true);root=v?.modelRoot;selected.clear();offset=0;}
     if(!root){rows.replaceChildren();status.textContent='Build or open a scene.';return;}
     const state=sceneState(v);byId=state.byId;
     selected=new Set([...selected].filter(id=>byId.has(id)));
     const opts={offset,limit:40,query:search.value,...(filter.value==='visible'?{visible:true}:filter.value==='hidden'?{visible:false}:filter.value==='locked'?{locked:true}:{})};
     let result=state.graph.window(opts);
     if(offset&&offset>=result.total){offset=Math.max(0,Math.floor((result.total-1)/40)*40);result=state.graph.window({...opts,offset});}
     const fragment=document.createDocumentFragment();
     for(const item of result.rows){
       const line=document.createElement('div');line.className='object-row';line.style.paddingLeft=(Math.min(item.depth,5)*7)+'px';
       const check=control('input',{type:'checkbox',value:item.id,checked:selected.has(item.id)});check.style.minWidth='44px';check.style.minHeight='44px';check.setAttribute('aria-label','Bulk select '+item.name);
       check.onchange=()=>{if(check.checked)selected.add(item.id);else selected.delete(item.id);status.textContent=selected.size+' selected · '+result.total+' results';};
       const label=button('',(item.effectiveVisible?'':'Hidden · ')+item.name,()=>{v.selectObject?.(byId.get(item.id)?.uuid);});label.removeAttribute('id');label.style.flex='1';label.style.textAlign='left';label.style.overflowWrap='anywhere';
       label.disabled=item.effectiveLocked||!item.effectiveVisible;
       const copy=button('','ID',()=>{editValue.value=item.id;parentId.value=item.id;notify('Stable ID copied into property fields.');});copy.removeAttribute('id');copy.title=item.id;copy.style.minWidth='44px';copy.setAttribute('aria-label','Use stable ID for '+item.name);
       line.append(check,label,copy);fragment.append(line);
     }
     rows.replaceChildren(fragment);prev.disabled=offset===0;next.disabled=offset+40>=result.total;
     status.textContent=selected.size+' selected · '+result.total+' results · '+(result.total?offset+1:0)+'–'+Math.min(result.total,offset+40);
   }catch(error){rows.replaceChildren();status.textContent=error.message;}
 }
 search.oninput=filter.onchange=()=>{offset=0;refresh();};
 // Read-only, so no work() lock: gap17 reopens this panel while startup is still busy.
 panel.ontoggle=()=>{if(panel.open){refresh();list().then(listSources).catch(error=>{notify(error.message,true);historyStatus.textContent=error.message;});}};
 const observer=new MutationObserver(refresh);observer.observe(host,{childList:true,subtree:true});
 return {refresh,onBundleImport,restoreBundle,dependencies,collect:async bytes=>({assets:await gatherSources(bytes),pins:await gatherPinnedSources(bytes)}),onExternalProjectImport,async saveAddonVersion(note,guard,signal){
  if(running||busy())throw Error('Wait for the active project operation.');
  running=true;try{return await saveVersion(note,{guard,signal});}finally{running=false;}
 },dispose(){observer.disconnect();disconnect();panel.remove();storePromise?.then(store=>store.close()).catch(()=>{});sourcePromise?.then(store=>store.close()).catch(()=>{});externalStorePromise?.then(store=>store.close()).catch(()=>{});}};
}
