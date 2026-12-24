"""WebGL large static scene with explicit viewport paging, nearest budget and export fidelity."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.goto(f'http://127.0.0.1:{server.server_port}/licenses/');errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {ScultaViewport}=await import('/js/viewport.mjs');const assert=(x,m)=>{if(!x)throw Error(m);};
  const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:300px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});cancelAnimationFrame(view.frameId);view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
  // 400 static tiles with distinct materials, to avoid crediting existing
  // instancing for paging improvements; 400 × 192 = 76,800 source triangles.
  const g=new T.BoxGeometry(.8,.8,.8,4,4,4);const sourceCount=g.index.count/3;
  for(let i=0;i<400;i++){const m=new T.Mesh(g,new T.MeshStandardMaterial({color:new T.Color().setHSL(i/400,.3,.5)}));m.name='PageTile'+i;m.position.set((i%20)-9.5,0,Math.floor(i/20)-9.5);view.modelRoot.add(m);}
  view.setSelection(view.modelRoot.children[399]);view.studio.update({mode:'material',ground:false,shadows:false});view.camera.position.set(0,18,19);view.camera.lookAt(0,0,0);view.renderer.setSize(300,300,false);view.camera.updateMatrixWorld(true);
  const selected=view.selectedObject,source=await view.exportEditedGlb({project:true});view.studio.render();const full={...view.renderer.info.render};
  assert(sourceCount===192,'fixture triangle count '+sourceCount); // 6 sides × 2 × 4²
  await view.previewPages.prepare(view.modelRoot);assert(view.previewPages.stats().pages>10,'async pages not built');
  const fullStart=performance.now();for(let i=0;i<3;i++)view.studio.render();const fullElapsedMs=(performance.now()-fullStart)/3;
  const baseline=performance.now();let paged;for(let i=0;i<3;i++)view.previewPages.render(view.modelRoot,view.camera,selected,{triangles:12000},()=>{assert(selected.visible,'selection hidden');view.studio.render();paged={...view.renderer.info.render};});const elapsedMs=(performance.now()-baseline)/3,firstStats=view.previewPages.stats();
  assert(paged.calls<full.calls*.25&&paged.triangles<full.triangles*.3,'paging did not reduce actual drawn scene '+JSON.stringify({full,paged}));
  assert(firstStats.triangles<=12000&&firstStats.protectedTriangles===192,'preview budget incorrect '+JSON.stringify(firstStats));
  assert(view.modelRoot.children.every(m=>m.visible),'authored visibility leaked');
  // Move camera across scene; ensure active page changes rather than static
  // blind clipping, then compare full GLB bytes with the original.
  view.camera.position.set(18,15,0);view.camera.lookAt(0,0,0);view.camera.updateMatrixWorld(true);
  view.previewPages.render(view.modelRoot,view.camera,selected,{triangles:12000},()=>view.studio.render());const movedStats=view.previewPages.stats();
  assert(movedStats.activatedPages+movedStats.deloadedPages>0,'page residency did not change on navigation');
  const after=await view.exportEditedGlb({project:true});assert(source.length===after.length&&source.every((v,i)=>v===after[i]),'full source export changed');
  view.dispose();container.remove();return {full,paged,firstStats,movedStats,sourceBytes:source.length,sourceTriangles:400*sourceCount,fullElapsedMs,elapsedMs};
 }''');assert not errors,errors;print(result);b.close()
server.shutdown()
