"""Actual Standard remesh dialog/worker binary path, native undo, legacy fallback."""
import base64,functools,http.server,json,os,shutil,struct,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox','--disable-dev-shm-usage'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.add_init_script('window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b,completeMcpRequest:(id,data)=>window.reply=JSON.parse(data)}')
 page.set_default_timeout(10000)
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');print('Editor initialized',flush=True)
 # Import a closed indexed fixture whose normalization is exactly binary.
 def fixture(depth):
  positions=[(-1,-.5,-depth/2),(1,-.5,-depth/2),(1,.5,-depth/2),(-1,.5,-depth/2),(-1,-.5,depth/2),(1,-.5,depth/2),(1,.5,depth/2),(-1,.5,depth/2)]
  triangles=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,2,3,7,2,7,6,0,4,7,0,7,3,1,2,6,1,6,5]
  data=struct.pack('<24f36H',*(a for v in positions for a in v),*triangles)
  doc=dict(asset=dict(version='2.0'),buffers=[dict(byteLength=len(data))],bufferViews=[dict(buffer=0,byteLength=96,target=34962),dict(buffer=0,byteOffset=96,byteLength=72,target=34963)],accessors=[dict(bufferView=0,componentType=5126,count=8,type='VEC3',min=[-1,-.5,-depth/2],max=[1,.5,depth/2]),dict(bufferView=1,componentType=5123,count=36,type='SCALAR')],meshes=[dict(primitives=[dict(attributes=dict(POSITION=0),indices=1)])],nodes=[dict(name='Board',mesh=0)],scenes=[dict(nodes=[0])],scene=0)
  j=json.dumps(doc).encode();j+=b' '*(-len(j)%4)
  raw=struct.pack('<IIIII',0x46546c67,2,28+len(j)+len(data),len(j),0x4e4f534a)+j+struct.pack('<II',len(data),0x004e4942)+data
  page.evaluate("([name,data])=>window.onNativeImport(name,'model/gltf-binary',data)",[f'Board{depth}.glb',base64.b64encode(raw).decode()])
  page.wait_for_function(f"()=>document.querySelector('#code-editor').value.includes('Board{depth}.glb')")
  page.wait_for_selector('#run-button:enabled')
  if not any('Board' in n for n in page.locator('.scene-item').all_inner_texts()):
   page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
  print('Imported',depth,page.locator('.scene-item').all_inner_texts(),flush=True)
 fixture(4)
 page.locator('.scene-item').filter(has_text='Board').last.tap()
 page.select_option('#workspace','sculpt')
 def glb():
  page.evaluate("()=>{window.reply=null;window.__scultaMcpDispatch('sculta_export',{format:'glb'},'qa-export')}")
  page.wait_for_function('()=>window.reply!==null');reply=page.evaluate('window.reply');assert reply['ok'],reply
  return reply['result']['data']
 original=glb();print('Original GLB exported',flush=True)
 page.locator('#remesh-open').tap();print('Remesh dialog opened',flush=True)
 page.uncheck('#remesh-detail') # snapped points are all exact floats, which would hide the OBJ route
 page.select_option('#remesh-density','16');page.tap('#remesh-preview')
 try:page.wait_for_function("()=>document.querySelector('#remesh-result').textContent.includes('GLB input')")
 except Exception:print('Preview status:',page.locator('#remesh-result').inner_text(),flush=True);raise
 print(page.locator('#remesh-result').inner_text(),flush=True)
 page.tap('#remesh-apply');page.wait_for_selector('#remesh-dialog[open]',state='detached',timeout=30000)
 edited=glb();assert edited!=original
 page.tap('#undo-button');assert glb()==original
 page.tap('#redo-button');assert glb()==edited
 # Non-dyadic normalized axis dimensions take legacy text route.
 fixture(3)
 page.locator('.scene-item').filter(has_text='Board').last.tap();page.locator('#remesh-open').tap()
 page.select_option('#remesh-density','16');page.tap('#remesh-preview')
 page.wait_for_function("()=>document.querySelector('#remesh-result').textContent.includes('OBJ input')",timeout=60000)
 print(page.locator('#remesh-result').inner_text(),flush=True)
 page.tap('#remesh-cancel');page.wait_for_selector('#remesh-dialog[open]',state='detached')
 assert not errors,errors
 print("PASS actual Standard remesh GLB worker/legacy OBJ fallback, native apply and exact GLB undo/redo, cancellation, zero page errors",flush=True)
 b.close()
server.shutdown()
