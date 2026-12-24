"""Actual Standard remesh dialog/worker binary path, native undo, legacy fallback."""
import functools,http.server,os,shutil,threading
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
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html');page.wait_for_selector('#run-button:enabled')
 # Supported exact normalized axis-aligned power-of-two extent.
 page.fill('#code-editor','Board = box(2,1,4)');page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 page.locator('.scene-item').last.tap()
 page.select_option('#workspace','sculpt')
 def glb():
  page.evaluate('window.bytes=null');page.select_option('#export-format','glb');page.tap('#export-button');page.wait_for_function('()=>!!window.bytes');return page.evaluate('window.bytes')
 original=glb()
 page.locator('#remesh-open').tap()
 page.select_option('#remesh-density','16');page.tap('#remesh-preview')
 page.wait_for_function("()=>document.querySelector('#remesh-result').textContent.includes('GLB input')",timeout=60000)
 print(page.locator('#remesh-result').inner_text(),flush=True)
 page.tap('#remesh-apply');page.wait_for_selector('#remesh-dialog[open]',state='detached',timeout=30000)
 edited=glb();assert edited!=original
 page.tap('#undo-button');assert glb()==original
 page.tap('#redo-button');assert glb()==edited
 # Non-dyadic normalized axis dimensions take legacy text route.
 page.fill('#code-editor','Board = box(2,1,3)');page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 page.locator('.scene-item').last.tap();page.locator('#remesh-open').tap()
 page.select_option('#remesh-density','16');page.tap('#remesh-preview')
 page.wait_for_function("()=>document.querySelector('#remesh-result').textContent.includes('OBJ input')",timeout=60000)
 print(page.locator('#remesh-result').inner_text(),flush=True)
 page.tap('#remesh-cancel');page.wait_for_selector('#remesh-dialog[open]',state='detached')
 assert not errors,errors
 b.close()
server.shutdown()
