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
 preset=call('vfx_presets')['presets'][0]['id']
 call('vfx_add_preset',{'id':preset},'approve')
 page.locator('#vfx > summary').tap()
 page.wait_for_selector('#vfx-root button')
 play=page.locator('#vfx-transport').get_by_role('button',name='Pause',exact=True)
 if play.count():play.click()
 original=call('vfx_get')['effect'];e=original['emitters'][0]
 args={'id':e['id'],'rate':17,'enabled':not e['enabled']}
 p=call('ai_vfx_emitter_plan',args);assert p['after']['spawn']['rate']==17
 call('ai_vfx_emitter_apply',{**args,'token':p['token']},'reject',False)
 r=call('ai_vfx_emitter_apply',{**args,'token':p['token']},'approve');assert r['changed']
 after=call('vfx_get')['effect'];assert after['emitters'][0]['spawn']['rate']==17
 assert after['emitters'][1:]==original['emitters'][1:]
 call('ai_vfx_emitter_apply',{**args,'token':p['token']},'approve',False)
 page.locator('#vfx-root').get_by_role('button',name='Undo',exact=True).click()
 assert call('vfx_get')['effect']==original
 page.locator('#vfx-root').get_by_role('button',name='Redo',exact=True).click()
 assert call('vfx_get')['effect']==after
 for t,val in [(0,'7'),(.25,'11')]:
  a={'id':e['id'],'path':'spawn.rate','action':'add','time':t,'value':val}
  plan=call('ai_vfx_key_plan',a)
  call('ai_vfx_key_apply',{**a,'token':plan['token']},'approve')
 authored=call('vfx_get')['effect']
 keytrack=next(t for t in authored['timeline']['tracks'] if t['emitter']==e['id'] and t['path']=='spawn.rate')
 assert [k['value'] for k in keytrack['keys']]==[7,11]
 a={'id':e['id'],'path':'spawn.rate','action':'delete','time':0}
 plan=call('ai_vfx_key_plan',a);assert plan['afterKeys']==1
 call('ai_vfx_key_apply',{**a,'token':plan['token']},'reject',False)
 call('ai_vfx_key_apply',{**a,'token':plan['token']},'approve')
 call('ai_vfx_key_apply',{**a,'token':plan['token']},'approve',False)
 page.locator('#vfx-root').get_by_role('button',name='Undo',exact=True).click()
 assert call('vfx_get')['effect']==authored
 page.locator('#vfx-root').get_by_role('button',name='Redo',exact=True).click()
 assert len(next(t for t in call('vfx_get')['effect']['timeline']['tracks'] if t['id']==keytrack['id'])['keys'])==1
 assert not errors,errors
 print('PASS reviewed VFX emitter mutation and timeline keys with native document undo/redo');b.close()
server.shutdown()
