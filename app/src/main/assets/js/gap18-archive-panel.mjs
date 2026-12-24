import * as T from '../vendor/three/build/three.module.js';
import {FileSceneArchive,IndexedSceneArchiveBackend,staticSceneStamp,assertStaticSceneStamp} from './gap18-file-scene.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';
import {faces} from './morph.mjs';
import {cages} from './retopo.mjs';
import {effectsFor} from './effects.mjs';
import {CameraPageFollower} from './gap18-camera-pages.mjs';
import {ArchiveVisibilityCache,disposeArchivePreview} from './gap18-visible-archive-pages.mjs';
const activeState=v=>!!(v.sculptMode||v.sculptStroke||v.shapeDrag||v.paint||v.retopo||v.weights||v.animationPlaying||v.savingWardrobe||v.renderingFilm);
function assertSupported(view){
 let unsupported=false;view?.modelRoot?.traverse(o=>{if(layersFor.has(o)||levelsFor.has(o)||regions.has(o.geometry)||faces.has(o)||cages.has(o)||o.userData.scultaMask)unsupported=true;});
 if(!view?.modelRoot||view.componentMode!=='object'||activeState(view)||view.riggedMeshes.size||view.animationTracks.size||view.importedClips.length||view.stripDraft?.items.length||effectsFor(view.modelRoot)||
 [...view.modifierStacks.values()].some(v=>v.length)||unsupported)throw Error('Use a baked static scene. Close active tools, animation, rig/cloth, sculpt layers, masks, cages, effects and modifiers first.');
}
// UI operations use ordinary viewport geometry. An independent archive is not
// confused with the main project's autosave/export until explicitly restored.
export function createArchiveController(view,archive){
 const state=()=>view.fileScenePage;
 const current=()=>{assertSupported(view);return view.modelRoot;};
 const stamp=()=>staticSceneStamp(current());
 const guard=s=>()=>{assertSupported(view);assertStaticSceneStamp(view.modelRoot,s);};
 const dirty=()=>!!(view.hasEdits||view.organizationChanged);
 function verifySwitch(){if(state()&&dirty())throw Error('Commit the current page before switching or rebuilding.');}
 async function load(id,index,options={}){
  if(options.discard&&activeState(view))throw Error('Finish active tools or strokes before discarding the page.');if(!options.discard)verifySwitch();const root=view.modelRoot,was=state(),changed=dirty(),s=root&&!options.discard?stamp():null;
  const page=await archive.load(id,index,options);
  if(view.modelRoot!==root||state()!==was||dirty()!==changed||options.signal?.aborted||options.validate&&!options.validate()){dispose(page.root);throw new DOMException('Scene changed before page activation.','AbortError');}
  if(s)try{guard(s)();}catch(e){dispose(page.root);throw e;}
  if(options.signal?.aborted||options.validate&&!options.validate()){dispose(page.root);throw new DOMException('Scene changed before page activation.','AbortError');}
  view.installFileScenePage(page.root,{id,index,version:page.manifest.version,label:page.manifest.label},{preserveCamera:options.preserveCamera===true});return page.manifest;
 }
 function dispose(root){const gs=new Set(),ms=new Set(),maps=new Set();root.traverse(o=>{if(o.geometry)gs.add(o.geometry);if(o.material){ms.add(o.material);for(const t of Object.values(o.material))if(t?.isTexture)maps.add(t);}});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());maps.forEach(t=>t.dispose());}
 return {
  state,dirty,verifySwitch,
  list:()=>archive.list(),
  async create(label,options={}){if(state())throw Error('Restore the full archive before creating a separate archive.');const s=stamp();const m=await archive.create(s.root,label,{...options,current:guard(s)});guard(s)();return m;},
  load,
  async discardPage(options={}){const page=state();if(!page)throw Error('Open an archive page first.');return load(page.id,page.index,{...options,discard:true});},
  async commit(options={}){const page=state();if(!page)throw Error('Open an archive page first.');const s=stamp(),m=await archive.commitPage(page.id,page.index,s.root,page.version,{...options,current:guard(s)});guard(s)();if(state()!==page)throw Error('Page changed before storage completed.');view.archiveContext?.clear();view.fileScenePage={...page,version:m.version};view.hasEdits=false;view.organizationChanged=false;view.onEditChange(view.describeEditState());return m;},
  async restore(id,options={}){verifySwitch();const root=view.modelRoot,was=state(),s=root?stamp():null;const result=await archive.materialize(id,options);if(view.modelRoot!==root||state()!==was){dispose(result.root);throw Error('Scene changed before archive restore.');}if(s)try{guard(s)();}catch(e){dispose(result.root);throw e;}view.installFileScenePage(result.root,null);return result.manifest;},
  async remove(id){if(state()?.id===id)throw Error('Restore the full archive or open another clean page before removing it.');const m=(await archive.list()).find(x=>x.id===id);if(!m)throw Error('Archive not found.');return archive.remove(id,m.version);}
 };
}
export function mountFileScenePanel(view,{container,notify,busy=()=>false,setBusy=()=>{},protect=async()=>{}}={}){
 const panel=document.createElement('details');panel.id='gap18-file-scene';const heading=document.createElement('summary');heading.textContent='File-backed static scenes';panel.append(heading);
 const hint=document.createElement('p');hint.textContent='Pages are separate editable views of a local archive. Optional camera-follow loads the nearest editable spatial page. Visible neighbors can be shown as bounded read-only context. Select a mesh or edit to pin the current page. Commit each page before switching. Full scene export requires Restore full archive first. Supports baked nested static opaque indexed meshes and bounded RGBA8 texture maps. No rig, linked assets, masks, modifiers or layered data.';panel.append(hint);
 const name=document.createElement('input');name.id='gap18-file-scene-name';name.value='Static scene';name.maxLength=120;name.setAttribute('aria-label','Archive name');
 const archives=document.createElement('select');archives.id='gap18-file-scenes';archives.setAttribute('aria-label','Local scene archive');
 const pages=document.createElement('select');pages.id='gap18-file-scene-pages';pages.setAttribute('aria-label','Archive page');
 const follow=document.createElement('input'),followLabel=document.createElement('label');follow.type='checkbox';follow.id='gap18-file-scene-follow-camera';followLabel.append(follow,document.createTextNode(' Follow viewport target (loads nearest committed page, unselect to move)'));panel.append(followLabel);
 const context=document.createElement('input'),contextLabel=document.createElement('label');context.type='checkbox';context.id='gap18-file-scene-visible-neighbors';contextLabel.append(context,document.createTextNode(' Show nearby read-only pages (max 3 / 8 MiB)'));panel.append(contextLabel);
 const contextReport=document.createElement('p');contextReport.id='gap18-file-scene-context-status';contextReport.setAttribute('aria-live','polite');panel.append(contextReport);
 const report=document.createElement('p');report.id='gap18-file-scene-status';report.setAttribute('aria-live','polite');
 const row=document.createElement('div');row.className='workbar';row.append(name,archives,pages);panel.append(row);
 let backend,controller,active=null,manifests=[],follower=null,contextCache=null;
 let archiveStore;const archive=()=>{if(!controller){backend=new IndexedSceneArchiveBackend();archiveStore=new FileSceneArchive(T,backend);controller=createArchiveController(view,archiveStore);}return controller;};
 const choose=()=>manifests.find(m=>m.id===archives.value);
 function updatePages(preferred=0){const m=choose();pages.replaceChildren(...(m?.pages??[]).map((p,i)=>new Option(`Page ${i+1} · ${p.meshes} meshes · ${Math.ceil(p.bytes/1024)} KiB`,String(i))));pages.value=String(preferred);}
 async function refresh(id=archives.value,index=Number(pages.value)||0){manifests=await archive().list();archives.replaceChildren(...manifests.map(m=>new Option(`${m.label} · ${m.pages.length} pages`,m.id)));if(manifests.some(m=>m.id===id))archives.value=id;updatePages(index);scheduleContext();}
 archives.onchange=()=>updatePages();
 const buttons=document.createElement('div');buttons.className='workbar';
 const button=(id,text,operation)=>{const b=document.createElement('button');b.type='button';b.id='gap18-file-scene-'+id;b.textContent=text;b.style.minHeight='44px';b.onclick=async()=>{if(active||busy())return;follower?.cancel();contextCache?.clear();active=new AbortController();for(const x of buttons.querySelectorAll('button'))if(x!==cancel)x.disabled=true;setBusy(true);
   try{report.textContent='Working…';await operation(active.signal);}
   catch(e){report.textContent=e.message;notify?.(e.message,true);}
   finally{active=null;for(const x of buttons.querySelectorAll('button'))x.disabled=false;setBusy(false);scheduleContext();}};buttons.append(b);return b;};
 const progress=p=>report.textContent=`Stored ${p.objects??p.pages}/${p.total} · ${p.pages??''} pages`;
 button('create','Archive current scene',async signal=>{const m=await archive().create(name.value,{signal,onProgress:progress,spatial:true});await refresh(m.id,0);report.textContent=`Saved ${m.pages.length} real pages. Current full scene untouched. Open a page to reduce resident geometry.`;});
 button('open','Open page',async signal=>{const m=choose();if(!m)throw Error('Choose an archive.');if(!controller.state()){await protect();if(view.hasEdits&&!window.confirm('Open this stored page and replace the current editable scene? Save any unrelated edits first.'))throw Error('Cancelled. Current scene kept.');}const index=Number(pages.value),next=await archive().load(m.id,index,{signal});await refresh(next.id,index);report.textContent=`PAGE ${index+1}/${next.pages.length} ONLY · ${next.pages[index].meshes} meshes resident. Commit before switching. No full-scene export here.`;});
 button('discard','Discard page edits',async signal=>{if(!controller.state()||!window.confirm('Discard uncommitted edits and reload the stored archive page?'))return;const m=await archive().discardPage({signal});await refresh(m.id,controller.state().index);report.textContent='Reloaded stored page. Uncommitted page changes discarded.';});
 button('commit','Commit edited page',async signal=>{const m=await archive().commit({signal});await refresh(m.id,controller.state().index);report.textContent=`Committed archive version ${m.version}. Earlier pages retained; safe to switch.`;});
 button('restore','Restore full archive',async signal=>{const m=choose();if(!m)throw Error('Choose an archive.');if(!controller.state()){await protect();if(view.hasEdits&&!window.confirm('Restore this archive and replace the current editable scene? Save any unrelated edits first.'))throw Error('Cancelled. Current scene kept.');}const next=await archive().restore(m.id,{signal,onProgress:progress});report.textContent=`Restored all ${next.pages.length} pages into the normal editor. Full Project/GLB/FBX export is available.`;});
 button('remove','Remove archive',async()=>{const m=choose();if(!m||!window.confirm('Remove this local archive and its pages?'))return;await archive().remove(m.id);await refresh();report.textContent='Local archive removed.';});
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>active?.abort();buttons.append(cancel);panel.append(buttons,report);container.append(panel);
 // OrbitControls change is event-driven, not a permanent background task.
 // The frame tween can emit many changes; one debounced page request is active
 // and revalidated against the latest target immediately before publication.
 const currentManifest=()=>{const page=controller?.state();return page&&manifests.find(m=>m.id===page.id&&m.version===page.version);};
 let contextTimer=null,contextLost=false;
 function scheduleContext(){
   clearTimeout(contextTimer);if(!context.checked||contextLost||document.hidden||active||busy()||!controller?.state()){contextCache?.clear();return;}
   contextTimer=setTimeout(()=>{const m=currentManifest(),page=controller?.state();if(!m||!page||!context.checked||contextLost||document.hidden){contextCache?.clear();return;}void contextCache?.update(m,view.camera,view.controls.target.toArray(),page.index);},120);
 }
 context.onchange=()=>{
   contextCache?.dispose();contextCache=null;view.archiveContext=null;
   if(!context.checked){contextReport.textContent='';return;}
   if(!controller?.state()||!currentManifest()?.pages.every(p=>p.bounds)){context.checked=false;contextReport.textContent='Open a spatial archive page first.';return;}
   contextCache=new ArchiveVisibilityCache(T,{load:async(index,{signal,manifest})=>{const page=await archiveStore.load(manifest.id,index,{signal});if(page.manifest.version!==manifest.version){disposeArchivePreview(page.root);throw Error('Archive changed while loading context.');}return {root:page.root,bytes:page.bytes};},onChange:s=>{contextReport.textContent=`Read-only context: ${s.pages} pages · ${Math.ceil(s.bytes/1024)} KiB${s.active?' · loading…':''}${s.error?' · '+s.error:''}`;}});
   view.archiveContext=contextCache;scheduleContext();
 };
 const pinned=()=>contextLost||document.hidden||!follow.checked||!!active||busy()||!controller?.state()||controller.dirty()||!!view.selectedObject||activeState(view)||view.componentMode!=='object';
 let timer=null;function scheduleFollow(){if(!follow.checked||pinned()){follower?.cancel();return;}clearTimeout(timer);timer=setTimeout(()=>void follower?.tick(),160);}
 follow.onchange=()=>{
   follower?.dispose();follower=null;clearTimeout(timer);
   if(!follow.checked)return;
   if(!controller?.state()||!currentManifest()?.pages.every(p=>p.bounds)){follow.checked=false;report.textContent='Open a spatial archive page first. Older archives need new spatial bounds.';return;}
   follower=new CameraPageFollower({manifest:currentManifest,current:()=>controller?.state()?.index??-1,target:()=>view.controls.target.toArray(),pinned,
    onStatus:text=>report.textContent=text,load:async(index,options)=>{const m=currentManifest();if(!m)throw Error('Archive version changed.');const next=await controller.load(m.id,index,{...options,preserveCamera:true});await refresh(next.id,index);}});
   scheduleFollow();
 };
 view.controls.addEventListener('change',()=>{scheduleFollow();scheduleContext();});
 view.canvas.addEventListener('webglcontextlost',()=>{contextLost=true;follower?.cancel();contextCache?.clear();clearTimeout(contextTimer);});
 view.canvas.addEventListener('webglcontextrestored',()=>{contextLost=false;scheduleContext();scheduleFollow();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){follower?.cancel();clearTimeout(timer);contextCache?.clear();clearTimeout(contextTimer);}else scheduleContext();});
 panel.addEventListener('toggle',()=>{if(panel.open)refresh().catch(e=>report.textContent=e.message);});window.addEventListener('sculta-native-pause',()=>{active?.abort();follower?.cancel();clearTimeout(timer);contextCache?.clear();clearTimeout(contextTimer);});
}
