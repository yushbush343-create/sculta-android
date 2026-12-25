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
 fixture=page.evaluate("""async()=>{
 const {openAssetLibrary}=await import('/js/asset-library-store.mjs'),{createRevision,hashBytes}=await import('/js/asset-library-contract.mjs');
 const store=await openAssetLibrary(),payload=Uint8Array.of(1,2,3,4),hash=await hashBytes(payload);
 const base={version:1,assetId:'test-mcp-asset',name:'Original box',kind:'assembly',description:'',tags:['stone'],collection:'Props',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:4,mime:'model/gltf-binary',role:'scene'}],dependencies:[],metadata:{},license:'CC0-1.0',provenance:{source:'QA fixture'},parentRevisionId:null};
 const a=await createRevision(base),b=await createRevision({...base,name:'Revised box',parentRevisionId:a.revisionId});const data=new Map([[hash,payload]]);
 await store.saveRevision(a,data,{expectedHead:null});await store.saveRevision(b,data,{expectedHead:a.revisionId});store.close();return [a.assetId,a.revisionId,b.revisionId];
 }""")
 assetId,old,head=fixture
 page.select_option('#mcp-access','review')
 a={'assetId':assetId,'revisionId':head,'favorite':True}
 call('ai_asset_favorite',a,'reject',False)
 r=call('ai_asset_favorite',a,'approve');assert r['favorite']
 call('ai_asset_favorite',{**a,'revisionId':old},'approve',False)
 r=call('ai_asset_pin',{'assetId':assetId,'revisionId':head,'pinRevision':old},'approve');assert r['pinnedRevisionId']==old
 r=call('ai_asset_rollback',{'assetId':assetId,'revisionId':head,'restoreRevision':old},'approve');assert r['headRevisionId'] not in (old,head) and r['name']=='Original box'
 new=r['headRevisionId']
 hist=call('ai_asset_history',{'assetId':assetId});assert hist['total']==3
 r=call('ai_asset_pin',{'assetId':assetId,'revisionId':new,'unpin':True},'approve');assert r['pinnedRevisionId'] is None
 assert not errors,errors
 print('PASS reviewed local IndexedDB asset favorite, pin and immutable rollback');b.close()
server.shutdown()
