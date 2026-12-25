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
 before=get_meshes();assert set(before)=={'RedBlock','BlueBlock'},before
 ids=[before['RedBlock']['id'],before['BlueBlock']['id']]
 steps=json.dumps([{'id':ids[0],'operation':'move','x':2,'y':1,'z':0},{'id':ids[1],'operation':'scale','x':2,'y':2,'z':2}])
 plan=call('ai_batch_plan',{'steps':steps});assert plan['steps']==2 and get_meshes()==before
 args={'steps':steps,'token':plan['token']}
 call('ai_batch_apply',args,ok=False)
 page.select_option('#mcp-access','review');call('ai_batch_apply',args,'reject',False);assert get_meshes()==before
 call('ai_batch_apply',args,'approve');after=get_meshes();assert after['RedBlock']['position'][0]==before['RedBlock']['position'][0]+2 and after['BlueBlock']['scale']==[2,2,2]
 # A single native undo / redo restores both objects; selection-independent.
 page.tap('#undo-button');assert get_meshes()==before
 page.tap('#redo-button');assert get_meshes()==after
 call('ai_batch_apply',args,'approve',False);assert get_meshes()==after
 # Existing rendered export sees both changes, not a private automation state.
 export=call('export',{'format':'glb'});import base64
 raw=base64.b64decode(export['data']);doc=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')]);nodes={x.get('name'):x for x in doc['nodes'] if 'mesh'in x};assert nodes['RedBlock']['translation'][0]==after['RedBlock']['position'][0] and nodes['BlueBlock']['scale']==[2,2,2],nodes
 call('ai_editor_capability');call('ai_asset_query',{'limit':5});call('ai_asset_usage');call('ai_media_summary');call('render');call('ai_animation_summary')
 material=call('ai_object_inspect',{'id':ids[0]});assert material['materials'][0]['color']=='#ff3300' and material['geometry']['triangles']==12,material
 metadata=json.dumps([{'id':ids[0],'changes':{'name':'RedStone','collection':'Props','tags':['stone']}},{'id':ids[1],'changes':{'name':'BlueSteel','visible':False}}]);mplan=call('ai_metadata_plan',{'updates':metadata});assert get_meshes()==after
 call('ai_metadata_apply',{'updates':metadata,'token':mplan['token']},'approve');observed=get_meshes();assert observed['RedStone']['collection']=='Props' and observed['BlueSteel']['visible']==False and observed['RedStone'].get('tags')==['stone'],observed
 page.tap('#undo-button');assert get_meshes()==after
 page.tap('#redo-button');assert get_meshes()==observed
 page.tap('#undo-button');assert get_meshes()==after
 graph={'version':1,'seed':5,'nodes':[{'id':'b','type':'box','x':0,'y':0,'params':{'width':2,'height':4,'depth':6}}],'edges':[],'output':['b','geometry']}
 call('ai_procedural_load',{'graph':json.dumps(graph)},'approve');result=call('procedural_metrics',{'quality':'draft'});assert result['triangles']==12 and result['bounds']=={'min':[-1,-2,-3],'max':[1,2,3]},result
 assert call('procedural_get_graph')['graph']['nodes'][0]['params']['width']==2
 # Round-trip actual project through native save/reopen transport.
 saved=call('export',{'format':'scultaproject'})['data'];old_root=call('ai_scene_query')['root'];project_graph=page.evaluate("async(data)=>{const {unpackProject}=await import('/js/project-core.mjs');const {base64ToBytes}=await import('/js/core.mjs');return unpackProject(base64ToBytes(data)).project.proceduralGraph;}",saved);assert project_graph['nodes'][0]['params']['width']==2,project_graph
 page.evaluate("async(data)=>await window.onNativeImport('gap14-mcp-procedural.scultaproject','',data)",saved)
 page.wait_for_function("()=>document.querySelector('#run-button').disabled===false")
 assert call('ai_scene_query')['root']!=old_root
 restored=call('procedural_get_graph')['graph'];assert restored['nodes'][0]['params']['width']==2,restored
 assert call('procedural_metrics',{'quality':'draft'})['triangles']==12
 # Add real procedural mesh without replacing existing two objects, then normal undo/redo.
 before_bake=get_meshes();draft=call('ai_procedural_bake_plan');assert draft['triangles']==12 and get_meshes()==before_bake
 result=call('ai_procedural_bake_apply',{'token':draft['token']},'approve');baked=get_meshes();assert len(baked)==len(before_bake)+1 and result['triangles']==12,baked
 page.tap('#undo-button');assert get_meshes()==before_bake
 page.tap('#redo-button');assert get_meshes()==baked
 # Always allow edits with no dialog, survives a reconnect and ends when the connection stops.
 page.select_option('#mcp-access','always');always=call('ai_scene_query')['items'];target=[x for x in always if x['type']=='Mesh'][0]['id']
 def move():
  s=json.dumps([{'id':target,'operation':'move','x':1,'y':0,'z':0}]);return {'steps':s,'token':call('ai_batch_plan',{'steps':s})['token']}
 state=lambda name:page.evaluate("s=>window.onMcpStatus({state:s})",name)
 was=get_meshes();call('ai_batch_apply',move());assert get_meshes()!=was and not page.is_visible('#mcp-review')
 state('reconnecting');assert page.input_value('#mcp-access')=='always';call('ai_batch_apply',move())
 state('stopped');assert page.input_value('#mcp-access')=='read';call('ai_batch_apply',move(),ok=False)
 assert not errors,errors
 out=os.getenv('AI_MCP_QA_SCREENSHOT');
 if out:page.screenshot(path=out)
 print('PASS: actual mobile-size MCP, reviews, two-mesh grouped undo/redo, stale rejection, GLB, asset/media queries, PNG, procedural graph and metrics.')
 b.close()
server.shutdown()
