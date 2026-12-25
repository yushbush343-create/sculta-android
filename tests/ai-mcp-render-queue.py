"""Actual MCP editor/phone-review, atomic batch undo/redo, real project and node graph. No remote worker or physical Android claimed."""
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
 page.select_option('#mcp-access','review')
 old=call('ai_render_summary')
 a={'action':'add','mode':'still','width':64,'height':48,'samples':2,'bounces':2}
 p=call('ai_render_queue_plan',a);assert len(p['after'])==len(p['before'])+1
 call('ai_render_queue_apply',{**a,'token':p['token']},'reject',False)
 call('ai_render_queue_apply',{**a,'token':p['token']},'approve')
 now=call('ai_render_summary');assert now['settings']==old['settings'] and len(now['queue'])==len(old['queue'])+1
 assert now['queue'][-1]['settings']['width']==64 and now['queue'][-1]['status']=='queued'
 call('ai_render_queue_apply',{**a,'token':p['token']},'approve',False)
 job=now['queue'][-1]['id']
 remove={'action':'remove','jobId':job};q=call('ai_render_queue_plan',remove)
 call('ai_render_queue_apply',{**remove,'token':q['token']},'approve')
 final=call('ai_render_summary');assert final['settings']==old['settings'] and final['queue']==old['queue'], [old,final]
 graph={'version':1,'nodes':[{'id':'beauty','type':'pass','params':{'pass':'beauty'}},{'id':'grade','type':'grade','inputs':{'image':'beauty'},'params':{'exposure':1}}],'output':'grade'}
 a={'graph':json.dumps(graph)};p=call('ai_compositor_plan',a);assert p['afterNodes']==2
 call('ai_compositor_apply',{**a,'token':p['token']},'reject',False)
 call('ai_compositor_apply',{**a,'token':p['token']},'approve')
 assert call('ai_render_summary')['compositorNodes']==2
 call('ai_compositor_apply',{**a,'token':p['token']},'approve',False)
 page.locator('#production-render').evaluate("e=>e.open=true");panel=page.locator('#production-render-root')
 panel.get_by_text('Compositor graph',exact=True).evaluate("e=>e.parentElement.open=true")
 panel.get_by_text('Undo graph',exact=True).evaluate("e=>e.click()")
 assert call('ai_render_summary')['compositorNodes']==1
 panel.get_by_text('Redo graph',exact=True).evaluate("e=>e.click()")
 assert call('ai_render_summary')['compositorNodes']==2
 assert not errors,errors
 print('PASS native reviewed render queue and compositor graph undo/redo');b.close()
server.shutdown()
