"""Real editor native MCP, bounded production CPU and raster images, seek permission."""
import base64,functools,http.server,os,shutil,struct,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox']);page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(90000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item');page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
 def call(name,args=None,review=None,ok=True):
  page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}",[name,args or {}]);
  if review:
   page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open");assert page.is_visible('#mcp-review'),page.evaluate('window.result');page.tap('#mcp-'+review)
  page.wait_for_function('()=>window.result!==null');reply=page.evaluate('window.result');print(name,reply['ok'],reply.get('error',''),flush=True);assert reply['ok']==ok,reply;return reply.get('result')
 s=call('ai_render_summary');before=call('ai_scene_query');call('ai_animation_seek',{'time':2},ok=False)
 page.select_option('#mcp-access','review');call('ai_animation_seek',{'time':2},'reject',False);assert call('ai_animation_summary')['currentTime']==0
 call('ai_animation_seek',{'time':2},'approve');assert call('ai_animation_summary')['currentTime']==2
 assert call('ai_scene_query')==before
 for mode in ['cpu','raster']:
  image=call('ai_render_still',{'backend':mode,'width':64,'height':48,'samples':2,'bounces':2});data=base64.b64decode(image['data']);assert data[:8]==b'\x89PNG\r\n\x1a\n';assert struct.unpack('>II',data[16:24])==(64,48);assert len(data)>200 and image['width']==64;print(mode,image['metadata']['backend'],len(data),flush=True)
  if os.environ.get('AI_MCP_RENDER_DIR'):Path(os.environ['AI_MCP_RENDER_DIR'],mode+'.png').write_bytes(data)
 assert call('ai_render_summary')==s
 assert call('ai_scene_query')==before
 assert not errors,errors
 print('PASS actual reviewed seek + real CPU and raster PNG without authored settings mutation');b.close()
server.shutdown()
