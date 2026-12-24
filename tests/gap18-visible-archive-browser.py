"""Actual editor multi-visible file page context, resident budget, eviction and authored isolation."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{server.server_port}/licenses/')
 page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {ScultaViewport}=await import('/js/viewport.mjs');const {FileSceneArchive,IndexedSceneArchiveBackend}=await import('/js/gap18-file-scene.mjs');const {createArchiveController,mountFileScenePanel}=await import('/js/gap18-archive-panel.mjs');
  const container=document.createElement('div'),canvas=document.createElement('canvas'),panel=document.createElement('div');container.style.cssText='width:300px;height:300px';container.append(canvas);document.body.append(container,panel);window.testView=new ScultaViewport({container,canvas});cancelAnimationFrame(testView.frameId);
  const root=new T.Group(),geo=new T.BoxGeometry(1,1,1,4,4,4),data=new Uint8Array(16*16*4).fill(255),tex=new T.DataTexture(data,16,16,T.RGBAFormat,T.UnsignedByteType);tex.colorSpace=T.SRGBColorSpace;tex.needsUpdate=true;
  // Five equally spaced districts, one indivisible top-level group per page.
  for(let i=0;i<5;i++){const district=new T.Group();district.name='District'+i;district.position.set(i*4,0,0);root.add(district);
   for(let j=0;j<4;j++){const o=new T.Mesh(geo,new T.MeshStandardMaterial({map:tex,color:new T.Color().setHSL(i/5,.6,.5)}));o.name=`District${i}Part${j}`;o.position.set(j%2,j>=2?1.3:0,0);district.add(o);}}
  testView.installFileScenePage(root,null);window.testArchive=new FileSceneArchive(T,new IndexedSceneArchiveBackend(),{pageMeshes:1});window.testManifest=await testArchive.create(root,'Five districts',{spatial:true});window.testController=createArchiveController(testView,testArchive);await testController.load(testManifest.id,1);
  testView.camera.position.set(8,3,22);testView.controls.target.set(8,1,0);testView.controls.update();testView.camera.updateMatrixWorld(true);testView.studio.update({mode:'material',ground:false,shadows:false});testView.renderer.setSize(300,300,false);
  mountFileScenePanel(testView,{container:panel});document.querySelector('#gap18-file-scene').open=true;
 }''')
 page.wait_for_function("()=>document.querySelector('#gap18-file-scenes').options.length===1")
 page.locator('#gap18-file-scene-visible-neighbors').check()
 page.wait_for_function("()=>testView.archiveContext?.stats().pages===3",timeout=30000)
 first=page.evaluate('''()=>{const v=testView,root=v.modelRoot,sceneCount=v.scene.children.length,assert=(x,m)=>{if(!x)throw Error(m);};v.studio.render();const active=v.renderer.info.render.triangles;
  v.renderInteractiveScene();const context=v.renderer.info.render.triangles;assert(context>active*2,'Neighbor pages did not render');assert(v.modelRoot===root&&root.children.length===1&&v.topologyByObject.size===4&&v.scene.children.length===sceneCount,'Preview context leaked into authored model or scene');
  const entry=[...v.archiveContext.entries.values()][0],mesh=entry.root.children[0].children[0],map=mesh.material.map,gl=v.renderer.getContext();window.evictedGPU=v.renderer.properties.get(map).__webglTexture;assert(evictedGPU&&gl.isTexture(evictedGPU),'Context GPU texture not uploaded');
  window.contextPage=[...v.archiveContext.entries.keys()][0];const selected=root.children[0].children[0];v.setSelection(selected);v.applyTransform({operation:'move',values:[.2,0,0]});assert(v.fileScenePage.index===1&&v.hasEdits,'Active page pin lost');return {active,context,contextStats:v.archiveContext.stats(),authoredMeshes:v.topologyByObject.size};}''')
 # Camera pan changes only read-only context. Dirty selected active page remains.
 page.evaluate('''()=>{testView.camera.position.set(16,2,4);testView.controls.target.set(16,1,0);testView.controls.update();testView.camera.updateMatrixWorld(true);testView.controls.dispatchEvent({type:'change'});}''')
 page.wait_for_function("()=>!testView.archiveContext.entries.has(contextPage)",timeout=30000)
 second=page.evaluate('''async()=>{const v=testView,assert=(x,m)=>{if(!x)throw Error(m);};v.renderInteractiveScene();assert(v.fileScenePage.index===1&&v.hasEdits&&v.selectedObject,'Dirty page selection unexpectedly switched');assert(!v.renderer.getContext().isTexture(evictedGPU),'Evicted neighbor GPU texture retained');await v.exportEditedGlb({project:true}).then(()=>{throw Error('Partial archive exported');},e=>assert(/page only/i.test(e.message),'Wrong export guard'));return {contextStats:v.archiveContext.stats(),authoredMeshes:v.topologyByObject.size};}''')
 # Simulate actual WebGL loss/restore when exposed by SwiftShader. The selected
 # authored page remains; context cache clears and lazily reloads.
 can_lose=page.evaluate('''()=>{const gl=testView.renderer.getContext(),ext=gl.getExtension('WEBGL_lose_context');if(!ext)return false;window.lossExt=ext;ext.loseContext();return true;}''')
 if can_lose:
  page.wait_for_function('()=>testView.archiveContext.stats().pages===0&&testView.renderer.getContext().isContextLost()',timeout=15000)
  page.wait_for_timeout(100);page.evaluate('lossExt.restoreContext()');page.wait_for_function('()=>!testView.renderer.getContext().isContextLost()',timeout=15000)
  assert page.evaluate('()=>testView.fileScenePage.index===1&&testView.hasEdits&&testView.topologyByObject.size===4')
 page.locator('#gap18-file-scene-visible-neighbors').uncheck();assert page.evaluate('()=>testView.archiveContext===null')
 result=page.evaluate('''async()=>{const selected=testView.selectedObject,expected=selected.position.toArray(),name=selected.name;const originalGeometry=selected.geometry.attributes.position.array.slice(),originalUV=selected.geometry.attributes.uv.array.slice(),originalIndex=selected.geometry.index.array.slice();const manifest=await testController.commit();await testController.restore(manifest.id);let actual;testView.modelRoot.traverse(o=>{if(o.name===name){actual=o.position.toArray();if(!o.geometry.attributes.position.array.every((v,i)=>Object.is(v,originalGeometry[i]))||!o.geometry.attributes.uv.array.every((v,i)=>Object.is(v,originalUV[i]))||!o.geometry.index.array.every((v,i)=>v===originalIndex[i]))throw Error('Full restoration changed committed geometry');}});if(!actual?.every((v,i)=>Object.is(v,expected[i])))throw Error('Full restoration changed committed transform');const bytes=await testView.exportEditedGlb({project:true});const doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+new DataView(bytes.buffer,bytes.byteOffset).getUint32(12,true))));await testController.remove(manifest.id);return {meshNodes:doc.nodes.filter(n=>n.mesh!==undefined).length,fullGLB:bytes.length};}''');assert result['meshNodes']==20,result
 assert not errors,errors;print({'first':first,'second':second,'full':result,'contextLoss':can_lose});b.close()
server.shutdown()
