"""Actual saved project pin version restores missing external cache in a single isolated browser."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
 page.set_default_timeout(15000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item');print('Editor ready',flush=True)
 fixture=page.evaluate("""async()=>{
  const T=await import('/vendor/three/build/three.module.js'),{GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const {createProject,packProject}=await import('/js/project-core.mjs'),{bytesToBase64}=await import('/js/core.mjs');
  async function build(source){
   const scene=new T.Scene(),group=new T.Group(),nested=new T.Group();group.name='Props';nested.name='Nested';
   const mk=(name,color,delta)=>{const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({color}));mesh.name=name;if(source)mesh.geometry.translate(delta,0,0);return mesh;};
   const door=mk('Door',source?0xff0000:0x00ff00,.25),hinge=mk('Hinge',source?0xff0000:0x2255ff,.5);
   group.position.x=source?0:4;hinge.position.y=source?0:2;scene.add(group);group.add(door,nested);nested.add(hinge);
   const id=source?'source':'target';scene.traverse(o=>{if(o!==scene)o.userData.scultaSceneManagement={version:1,id:id+'-'+o.name,tags:[],links:[]};});
   const glb=new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}));
   return bytesToBase64(packProject(createProject({name:id,script:'box(1,1,1)'},{id:id+'-project'}),glb));
  }
  return {source:await build(true),target:await build(false)};
 }""")
 page.evaluate("(data)=>window.onNativeImport('host.scultaproject','',data)",fixture['target'])
 page.select_option('#workspace','all');page.locator('.scene-item').filter(has_text='Props').first.tap()
 if not page.locator('#gap16-panel').evaluate('(e)=>e.open'):page.locator('#gap16-panel > summary').tap()
 page.locator('#gap16-external-project > summary').tap()
 page.evaluate("(data)=>window.onNativeExternalProjectImport('source.scultaproject',data)",fixture['source'])
 expect(page.locator('#gap16-external-status')).to_contain_text('2 compatible source mesh(es)')
 page.select_option('#gap16-external-object','group:source-Props')
 page.tap('#gap16-external-group');expect(page.locator('#gap16-external-status')).to_contain_text('External group linked · 2 meshes');print('Pinned group linked',flush=True)
 def snapshot():
  page.evaluate("window.saved=null;window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
  page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>!!window.saved')
  return page.evaluate("""async()=>{const {unpackProject}=await import('/js/project-core.mjs'),{base64ToBytes}=await import('/js/core.mjs'),{verifyBytes}=await import('/js/preflight.mjs');const p=unpackProject(base64ToBytes(window.saved)),doc=verifyBytes(p.bytes??base64ToBytes(p.project.sceneSnapshot.data),'glb');return doc.nodes.map(n=>({name:n.name,translation:n.translation??[0,0,0],pin:n.extras?.scultaSceneManagement?.linkedProject?.objectId??null}));}""")
 changed=snapshot()
 by={row['name']:row for row in changed};assert by['Props']['translation'][0]==4 and by['Hinge']['translation'][1]==2 and by['Door']['pin']=='source-Door' and by['Hinge']['pin']=='source-Hinge',changed
 page.locator('.scene-item').filter(has_text='Door').first.tap()
 page.tap('#gap16-external-check');expect(page.locator('#gap16-external-status')).to_contain_text('available')
 # The version archive stores all exact external pin bytes, deduped across two children.
 page.fill('#gap16-description','Portable external version');page.tap('#gap16-version-save')
 expect(page.locator('#gap16-version-status')).to_contain_text('1 verified local versions');print('Version committed',flush=True)
 page.tap('#gap16-external-remove');expect(page.locator('#gap16-external-status')).to_contain_text('Cached source removed')
 page.tap('#gap16-external-check');expect(page.locator('#gap16-external-status')).to_contain_text('missing');print('Missing pin confirmed',flush=True)
 assert snapshot()==changed
 # Restore via actual panel, not an injected source cache edit.
 page.tap('#gap16-version-restore');expect(page.locator('#toast')).to_contain_text('Verified version restored');print('Version restored',flush=True)
 page.evaluate("()=>{const el=document.querySelector('#workspace');el.value='all';el.dispatchEvent(new Event('change'));}")
 if not page.locator('#gap16-panel').evaluate('(e)=>e.open'):page.locator('#gap16-panel > summary').tap()
 if not page.locator('#gap16-external-project').evaluate('(e)=>e.open'):page.locator('#gap16-external-project > summary').tap()
 page.locator('.scene-item').filter(has_text='Door').first.tap()
 page.tap('#gap16-external-check');expect(page.locator('#gap16-external-status')).to_contain_text('available')
 page.tap('#gap16-external-reload');expect(page.locator('#gap16-external-status')).to_contain_text('compatible source mesh')
 assert snapshot()==changed
 assert not errors,errors
 print('PASS: actual version archive restored exact external source cache after removal; both group source pins and local overrides retained')
 b.close()
server.shutdown()
