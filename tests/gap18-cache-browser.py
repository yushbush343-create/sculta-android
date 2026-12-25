"""Actual selected authored static mesh -> IndexedDB -> reopened bounded stream."""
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
 # User control on actual application scene, not mock.
 page.locator('.scene-item').last.tap()
 page.locator('#performance').evaluate('(node)=>node.open=true')
 page.locator('#perf-geometry-cache').tap()
 page.wait_for_function("()=>document.querySelector('#perf-geometry-cache-report').textContent.includes('Temporary cache removed; original unchanged.')",timeout=30000)
 print(page.locator('#perf-geometry-cache-report').text_content())
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {ScultaViewport}=await import('/js/viewport.mjs');
  const {cacheSelectedGeometry}=await import('/js/gap18-selected-cache.mjs');
  const {IndexedChunkBackend}=await import('/js/gap18-chunks.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:200px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
  const mesh=new T.Mesh(new T.PlaneGeometry(8,8,100,100),new T.MeshStandardMaterial({color:0x488f99}));mesh.name='CacheRoundTrip';view.modelRoot.add(mesh);view.prepareEditableMeshes();view.setSelection(mesh);
  const before=await view.exportEditedGlb({project:true});
  const report=await cacheSelectedGeometry(view,{chunkVertices:1024,cacheBytes:24576});
  assert(report.vertices===10201&&report.chunks===10&&report.peakCacheBytes<=24576,'Chunk budget or count wrong');
  const after=await view.exportEditedGlb({project:true});assert(before.length===after.length&&before.every((v,i)=>v===after[i]),'Source GLB altered');
  const ctl=new AbortController();await cacheSelectedGeometry(view,{chunkVertices:256,signal:ctl.signal,onProgress:()=>ctl.abort()}).then(()=>{throw Error('Aborted cache returned');},e=>assert(e.name==='AbortError','Abort not propagated'));
  const backend=new IndexedChunkBackend(),db=await backend.ready;
  const count=await new Promise((resolve,reject)=>{const req=db.transaction('manifest').objectStore('manifest').count();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
  await backend.close();assert(count===0,'Temporary IDB manifests not cleaned');
  view.dispose();container.remove();return {...report,sourceBytes:before.length,manifestCount:count};
 }''')
 print(result);assert not errors,errors
 b.close()
server.shutdown()
