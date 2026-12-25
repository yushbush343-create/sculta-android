"""Actual Chromium archive page storage/load/editor commit/reopen/full export."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
 c=b.new_context(viewport={'width':390,'height':844},has_touch=True);page=c.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));url=f'http://127.0.0.1:{server.server_port}'
 page.goto(url+'/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 # Actual application contains explicit archive controls; open a separate normal
 # ScultaViewport with realistic repeated procedural static tiles to avoid
 # depending on default generated shapes/metadata outside the supported scope.
 page.wait_for_selector('#gap18-file-scene',state='attached')
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {ScultaViewport}=await import('/js/viewport.mjs');
  const {FileSceneArchive,IndexedSceneArchiveBackend}=await import('/js/gap18-file-scene.mjs');const {createArchiveController}=await import('/js/gap18-archive-panel.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m);};const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:300px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});cancelAnimationFrame(view.frameId);const root=new T.Group(),geo=new T.BoxGeometry(.8,.8,.8,12,12,12),mat=new T.MeshStandardMaterial({color:0x38886a});
  for(let i=0;i<96;i++){const m=new T.Mesh(geo.clone(),mat);m.name='Tile'+i;m.position.set((i%12)-5.5,0,Math.floor(i/12)-3.5);root.add(m);}
  view.installFileScenePage(root,null);const before=await view.exportEditedGlb({project:true});
  let backend=new IndexedSceneArchiveBackend(indexedDB,'archive-browser-test'),archive=new FileSceneArchive(T,backend,{pageMeshes:8,maxPageBytes:2*1024*1024}),ctl=createArchiveController(view,archive);
  let reads=0;const read=backend.read.bind(backend);backend.read=async key=>{reads++;return read(key);};const manifest=await ctl.create('Plaza');assert(manifest.pages.length===12&&reads===0,'Create not staged by page');
  const bytes=manifest.pages.reduce((n,p)=>n+p.bytes,0),start=performance.now();await ctl.load(manifest.id,2);const pageMs=performance.now()-start;
  assert(reads===1&&view.modelRoot.children.length===8&&view.fileScenePage.index===2,'Only requested page should be resident');
  assert(view.topologyByObject.size===8&&view.baseMeshesByObject.size===8,'Hidden page retained editor caches');
  await view.exportEditedGlb({project:true}).then(()=>{throw Error('Page exported partial project');},e=>assert(/page only/i.test(e.message),'Wrong export error'));
  const selected=view.modelRoot.children[1],original=selected.position.x;view.setSelection(selected);view.applyTransform({operation:'move',values:[.25,0,0]});assert(view.hasEdits,'Native edit not recorded');
  await ctl.load(manifest.id,3).then(()=>{throw Error('Dirty page switched');},e=>assert(/commit/i.test(e.message),'Wrong dirty protection'));
  view.stepHistory('undo');assert(selected.position.x===original,'Native undo failed');view.stepHistory('redo');assert(selected.position.x===original+.25,'Native redo failed');
  const committed=await ctl.commit();assert(committed.version===2&&!view.hasEdits,'Commit not persisted');await ctl.load(manifest.id,3);assert(view.modelRoot.children[0].name==='Tile24','Wrong next page');
  await backend.close();backend=new IndexedSceneArchiveBackend(indexedDB,'archive-browser-test');archive=new FileSceneArchive(T,backend,{pageMeshes:8,maxPageBytes:2*1024*1024});ctl=createArchiveController(view,archive);
  await ctl.load(manifest.id,2);assert(view.modelRoot.children[1].position.x===original+.25,'Committed edit not restored from closed DB');
  // Actual full restoration and ordinary GLB export, not a partial archive page.
  await ctl.restore(manifest.id);assert(!view.fileScenePage&&view.modelRoot.children.length===96,'Full restore failed');assert(view.modelRoot.children[17].position.x===original+.25,'Edited instance lost');
  const out=await view.exportEditedGlb({project:true}),doc=JSON.parse(new TextDecoder().decode(out.subarray(20,20+new DataView(out.buffer,out.byteOffset).getUint32(12,true))));
  assert(doc.nodes.filter(n=>n.mesh!==undefined).length===96,'Missing full GLB mesh node');
  const fullGLB=out.length;await ctl.remove(manifest.id);assert(!(await archive.list()).length,'Archive remove failed');
  const db=await backend.ready,count=store=>new Promise((res,rej)=>{const q=db.transaction(store).objectStore(store).count();q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});const counts=await Promise.all(['manifest','page','stage'].map(count));assert(counts.every(x=>x===0),'Stale archive pages '+counts);
  await backend.close();view.dispose();container.remove();return {sourceMeshes:96,residentMeshes:8,pages:manifest.pages.length,totalArchiveBytes:bytes,pageBytes:manifest.pages[2].bytes,pageMs,initialGlbBytes:before.length,fullGLB,counts};
 }''');assert not errors,errors;print(result);b.close()
server.shutdown()
