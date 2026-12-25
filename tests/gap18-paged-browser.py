"""Actual selected authored mesh -> IndexedDB paged edit -> native undo/redo/export."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 # Real mobile-sized app control (same editor host as the rest of the test).
 page.locator('.scene-item').last.tap()
 page.locator('#performance').evaluate('(node)=>node.open=true')
 page.locator('#perf-paged-edit').tap()
 page.wait_for_function("()=>document.querySelector('#perf-paged-report').textContent.includes('Use Undo to restore.')",timeout=60000)
 print(page.locator('#perf-paged-report').text_content())
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {ScultaViewport}=await import('/js/viewport.mjs');
  const {translateSelectedPaged}=await import('/js/gap18-live-paged.mjs');
  const {IndexedChunkBackend}=await import('/js/gap18-chunks.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:200px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
  const mesh=new T.Mesh(new T.PlaneGeometry(8,8,100,100),new T.MeshStandardMaterial({color:0x488f99}));mesh.name='CacheRoundTrip';view.modelRoot.add(mesh);view.prepareEditableMeshes();view.setSelection(mesh);
  const raw=mesh.geometry.attributes.position.array,baseline=raw.slice(),uv=mesh.geometry.attributes.uv.array.slice(),indices=mesh.geometry.index.array.slice();
  const before=await view.exportEditedGlb({project:true});
  const report=await translateSelectedPaged(view,[0.5,0,0],{chunkVertices:1024,cacheBytes:24576});
  const expected=baseline.slice();for(let i=0;i<expected.length;i+=3)expected[i]+=0.5;
  assert(report.vertices===10201&&report.chunks===10&&report.peakCacheBytes<=24576,'Chunk budget or count wrong');
  assert(raw.every((v,i)=>Object.is(v,expected[i])),'Translated positions differ');
  assert(mesh.geometry.attributes.uv.array.every((v,i)=>Object.is(v,uv[i]))&&mesh.geometry.index.array.every((v,i)=>v===indices[i]),'Authored UV or index altered');
  const after=await view.exportEditedGlb({project:true});assert(after.length!==before.length||!before.every((v,i)=>v===after[i]),'Real export must change');
  assert(view.stepHistory('undo')==='sculpt'&&raw.every((v,i)=>Object.is(v,baseline[i])),'Undo did not restore original geometry');
  const restored=await view.exportEditedGlb({project:true});assert(before.length===restored.length&&before.every((v,i)=>v===restored[i]),'Undo GLB not byte exact');
  assert(view.stepHistory('redo')==='sculpt'&&raw.every((v,i)=>Object.is(v,expected[i])),'Redo did not restore edited geometry');
  const redone=await view.exportEditedGlb({project:true});assert(redone.length===after.length&&after.every((v,i)=>v===redone[i]),'Redo GLB not byte exact');
  const ctl=new AbortController();await translateSelectedPaged(view,[0.1,0,0],{chunkVertices:256,signal:ctl.signal,onProgress:()=>ctl.abort()}).then(()=>{throw Error('Aborted edit returned');},e=>assert(e.name==='AbortError','Abort not propagated'));
  assert(raw.every((v,i)=>Object.is(v,expected[i]))&&view.sculptUndoHistory.length===1,'Cancellation modified authored state');
  const backend=new IndexedChunkBackend(),db=await backend.ready;
  const count=await new Promise((resolve,reject)=>{const req=db.transaction('manifest').objectStore('manifest').count();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
  const chunkCount=await new Promise((resolve,reject)=>{const req=db.transaction('chunks').objectStore('chunks').count();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
  await backend.close();assert(count===0&&chunkCount===0,'Temporary IDB objects not cleaned');
  view.dispose();container.remove();return {...report,sourceBytes:before.length,manifestCount:count,chunkCount};
 }''')
 print(result);assert not errors,errors
 b.close()
server.shutdown()
