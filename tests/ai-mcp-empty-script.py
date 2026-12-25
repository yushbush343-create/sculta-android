"""MCP edits, build and rollback while the script box is empty; normal project saves still refuse it."""
import functools,http.server,json,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
 page.set_default_timeout(90000);errors=[];page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)));page.on('console',lambda m:print('CONSOLE',m.text[:300],flush=True) if m.type=='error' else None);page.on('dialog',lambda d:d.accept())
 print('Starting browser',flush=True);page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');print('Page loaded',flush=True);page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item');page.select_option('#workspace','all')
 fixture=page.evaluate("""async()=>{
  const T=await import('/vendor/three/build/three.module.js'),{GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const {createProject,packProject}=await import('/js/project-core.mjs'),{bytesToBase64}=await import('/js/core.mjs');
  const scene=new T.Scene();for(let n=0;n<2;n++){const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({color:n?0x2255ff:0xff3300}));mesh.name=n?'BlueBlock':'RedBlock';mesh.position.x=n*2;scene.add(mesh);}
  const glb=new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}));return bytesToBase64(packProject(createProject({name:'Gap14 atomic test',script:'box(1,1,1)'},{id:'gap14-mcp-fixture'}),glb));
 }""")
 page.evaluate("(data)=>window.onNativeImport('gap14-mcp.scultaproject','',data)",fixture)
 page.wait_for_function("()=>document.querySelector('#project-name').value==='Gap14 atomic test'&&document.querySelectorAll('.scene-item').length>=2")
 page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
 def call(name,args=None,review=None,ok=True):
  page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}",[name,args or {}])
  if review:
   page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open")
   assert page.is_visible('#mcp-review'),page.evaluate('window.result')
   page.tap('#mcp-'+review)
  page.wait_for_function('()=>window.result!==null')
  reply=page.evaluate('window.result');print(name,reply['ok'],reply.get('error',''),flush=True);assert reply['ok']==ok,reply
  return reply.get('result')
 def get_meshes():return {x['name']:x for x in call('ai_scene_query')['items'] if x['type']=='Mesh'}
 dialogs=[];page.on('dialog',lambda d:dialogs.append(d.message))
 page.select_option('#mcp-access','always')
 blank=lambda:page.evaluate("()=>{const e=document.querySelector('#code-editor');e.value='';e.dispatchEvent(new Event('input'))}")
 script=lambda:page.evaluate("()=>document.querySelector('#code-editor').value")
 # Scene with an empty script: every edit that failed on the phone, then rollback.
 blank();before=get_meshes();assert len(before)==2
 assert 'empty' in page.evaluate("async()=>{window.result=null;await window.__scultaMcpDispatch('sculta_export',{format:'scultaproject'},'t');return window.result.error}")
 call('set_script',{'script':'box(1,1,1)'});assert script()=='box(1,1,1)'
 call('rollback');assert script()=='' and set(get_meshes())==set(before)
 call('vfx_add_preset',{'id':'candle'});assert script()==''
 target=before['RedBlock']['name'];ids=[x['id'] for x in call('ai_scene_query')['items'] if x['name']==target]
 assert len(ids)==1
 steps=json.dumps([{'id':ids[0],'operation':'move','x':3,'y':0,'z':0}]);call('ai_batch_apply',{'steps':steps,'token':call('ai_batch_plan',{'steps':steps})['token']})
 moved=get_meshes()
 call('build',{'script':'box(4,4,4)'});assert set(get_meshes())!=set(before)
 call('rollback');assert script()=='' and get_meshes()['RedBlock']['position']==moved['RedBlock']['position']
 assert not dialogs,dialogs # no confirm prompt during MCP work
 # Blank project with no scene. The user's own Reset may still warn.
 page.evaluate("document.querySelector('#reset-button').click()");page.wait_for_function("()=>!document.querySelector('.scene-item')")
 call('set_script',{'script':'box(1,1,1)'});assert script()=='box(1,1,1)'
 call('rollback');assert script()==''
 assert not errors,errors
 print('PASS: MCP edits, build and rollback with an empty script.')
 b.close()
