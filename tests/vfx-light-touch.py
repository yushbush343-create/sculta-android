"""A candle flame on a wax body: the camera keeps the whole candle in view and the flame lights the wax."""
import base64,functools,http.server,io,json,os,shutil,sys,threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(60000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
 data=page.evaluate("""async()=>{
  const T=await import('/vendor/three/build/three.module.js'),{GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const {createProject,packProject}=await import('/js/project-core.mjs'),{bytesToBase64}=await import('/js/core.mjs');
  const scene=new T.Scene(),wax=new T.Mesh(new T.CylinderGeometry(.04,.04,.12,32),new T.MeshStandardMaterial({color:0x808080,roughness:.7}));wax.name='Wax';wax.position.y=.06;scene.add(wax);
  return bytesToBase64(packProject(createProject({name:'Candle test',script:'cylinder 1 1'},{id:'candle-light'}),new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}))));}""")
 page.evaluate("d=>window.onNativeImport('candle.scultaproject','',d)",data)
 page.wait_for_function("()=>document.querySelector('#project-name').value==='Candle test'")
 page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}');page.select_option('#mcp-access','always')
 def call(name,args={}):
  page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}",[name,args]);page.wait_for_function('()=>window.result!==null')
  reply=page.evaluate('window.result');assert reply['ok'],reply;return reply['result']
 def shot(name):
  raw=base64.b64decode(call('render')['data'])
  if len(sys.argv)>1:Path(sys.argv[1],name+'.png').write_bytes(raw)
  return Image.open(io.BytesIO(raw)).convert('RGB')
 warm=lambda im:sum(1 for x in range(im.width) for y in range(im.height) for r,g,b in [im.getpixel((x,y))] if r>b+25 and r>60)
 page.evaluate("()=>{const d=document.querySelector('#vfx');d.open=true;d.scrollIntoView()}")
 effect=page.evaluate("async lit=>{const {getPreset}=await import('/js/vfx-presets.mjs'),e=getPreset('candle');for(const x of e.emitters){x.transform.position[1]+=.125;if(!lit)x.render.emissive=0}return JSON.stringify(e)}",False)
 lit=page.evaluate("async()=>{const {getPreset}=await import('/js/vfx-presets.mjs'),e=getPreset('candle');for(const x of e.emitters)x.transform.position[1]+=.125;return JSON.stringify(e)}")
 before=shot('0-model')
 call('vfx_set',{'effect':effect});page.wait_for_timeout(2500);dark=shot('1-no-glow')
 call('vfx_set',{'effect':lit});page.wait_for_timeout(2500);glow=shot('2-glow')
 print('warm pixels',warm(before),warm(dark),warm(glow),glow.size)
 # The wax is far taller than the flame; its base must stay inside the picture.
 w,h=glow.size;floor=glow.getpixel((2,2));edge=[glow.getpixel((x,h-2)) for x in range(0,w,4)]
 assert max(max(abs(a-c) for a,c in zip(px,floor)) for px in edge)<60,'candle runs off the bottom'
 assert warm(glow)>warm(dark)+800,'flame does not light the wax'
 page.evaluate("()=>{document.querySelector('#vfx').open=false}");page.wait_for_timeout(500);closed=shot('3-closed')
 assert warm(closed)<=warm(before)+50,'light stays after the panel closes'
 assert not errors,errors;print('PASS candle framing and flame light')
 b.close()
