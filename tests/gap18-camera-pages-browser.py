"""Actual browser UI camera-follow of durable nearest pages, pinned selection and edits."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{server.server_port}/licenses/')
 page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {ScultaViewport}=await import('/js/viewport.mjs');const {FileSceneArchive,IndexedSceneArchiveBackend}=await import('/js/gap18-file-scene.mjs');const {createArchiveController,mountFileScenePanel}=await import('/js/gap18-archive-panel.mjs');
  const container=document.createElement('div'),canvas=document.createElement('canvas'),panel=document.createElement('div');container.style.cssText='width:300px;height:300px';container.append(canvas);document.body.append(container,panel);
  window.testView=new ScultaViewport({container,canvas});cancelAnimationFrame(testView.frameId);const root=new T.Group(),geo=new T.BoxGeometry(.8,.8,.8,4,4,4),mat=new T.MeshStandardMaterial();
  // Three spatial districts, interleaved source order. Each district is 32
  // ordinary meshes; the newly created spatial archive must group neighbors.
  for(let i=0;i<96;i++){const district=i%3,offset=Math.floor(i/3),m=new T.Mesh(geo.clone(),mat);m.name=`District${district}Tile${offset}`;m.position.set(100*district+(offset%8)*2,0,Math.floor(offset/8)*2);root.add(m);}
  testView.installFileScenePage(root,null);
  const archive=new FileSceneArchive(T,new IndexedSceneArchiveBackend());const manifest=await archive.create(root,'Districts',{spatial:true});window.testManifest=manifest;
  const ctl=createArchiveController(testView,archive);await ctl.load(manifest.id,0);
  mountFileScenePanel(testView,{container:panel});document.querySelector('#gap18-file-scene').open=true;
 }''')
 # Activate real panel checkbox; nearest district should load asynchronously.
 page.wait_for_function("()=>document.querySelector('#gap18-file-scenes').options.length===1")
 page.locator('#gap18-file-scene-follow-camera').check()
 page.evaluate('''()=>{const target=testView.controls.target,offset=testView.camera.position.clone().sub(target);target.set(208,0,3);testView.camera.position.copy(target).add(offset);testView.controls.dispatchEvent({type:'change'});}''')
 page.wait_for_function("()=>testView.modelRoot.children.every(o=>o.name.startsWith('District2'))",timeout=30000)
 state=page.evaluate('''()=>({page:testView.fileScenePage.index,count:testView.modelRoot.children.length,target:testView.controls.target.toArray(),topology:testView.topologyByObject.size})''');assert state['count']==32 and state['topology']==32 and all(abs(a-b)<1e-8 for a,b in zip(state['target'],[208,0,3])),state
 # Keep selection resident despite a target pan into another district.
 page.evaluate('''()=>{testView.setSelection(testView.modelRoot.children[0]);testView.controls.target.set(8,0,3);testView.controls.dispatchEvent({type:'change'});}''');page.wait_for_timeout(450)
 assert page.evaluate('()=>testView.modelRoot.children.every(o=>o.name.startsWith("District2"))')
 # Unselected, clean page can stream again.
 page.evaluate('''()=>{testView.setSelection(null);testView.controls.dispatchEvent({type:'change'});}''');page.wait_for_function("()=>testView.modelRoot.children.every(o=>o.name.startsWith('District0'))",timeout=30000)
 second=page.evaluate('''()=>({page:testView.fileScenePage.index,count:testView.modelRoot.children.length,target:testView.controls.target.toArray()})''');assert all(abs(a-b)<1e-8 for a,b in zip(second['target'],[8,0,3]))
 assert not errors,errors;print({'first':state,'second':second,'pages':page.evaluate('testManifest.pages.length'),'status':page.locator('#gap18-file-scene-status').text_content()});b.close()
server.shutdown()
