"""User-driven live presence in two actual local editor tabs."""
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
 ctx=b.new_context(viewport={'width':390,'height':844},has_touch=True)
 a,c=ctx.new_page(),ctx.new_page();err=[]
 for page in (a,c):
  page.set_default_timeout(60000);page.on('pageerror',lambda e:err.append(str(e)));page.on('dialog',lambda d:d.accept())
  page.bring_to_front();page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
  page.bring_to_front();page.select_option('#workspace','all')
  if not page.locator('#gap16-panel').evaluate('(el)=>el.open'):page.locator('#gap16-panel > summary').tap()
  expect(page.locator('#gap16-rows input[type=checkbox]').first).to_be_visible()
 # Save an exact starting project with stable IDs on host and open it in the second editor.
 a.bring_to_front();a.evaluate("window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
 a.select_option('#export-format','scultaproject');a.tap('#export-button');a.wait_for_function('()=>!!window.saved')
 payload=a.evaluate('window.saved');c.bring_to_front()
 c.evaluate("(data)=>window.onNativeImport('host.scultaproject','',data)",payload)
 if not c.locator('#gap16-panel').evaluate('(el)=>el.open'):c.locator('#gap16-panel > summary').tap()
 for page in (a,c):
  page.bring_to_front()
  print('panel state',page.locator('#gap16-local-sync').count(),page.locator('#gap16-panel').evaluate('(el)=>el.open'),page.locator('#workspace').input_value(),flush=True)
  page.locator('#gap16-local-sync summary').tap()
 a.bring_to_front();a.tap('#gap16-sync-host');expect(a.locator('#gap16-sync-status')).to_contain_text('Hosting')
 a.select_option('#gap16-sync-role','editor');a.tap('#gap16-sync-invite')
 invite=a.input_value('#gap16-sync-invitation');assert invite.startswith('{')
 c.bring_to_front();c.fill('#gap16-sync-invitation',invite);c.tap('#gap16-sync-join');expect(c.locator('#gap16-sync-status')).to_contain_text('Connected')
 # Explicitly select a scene object and publish presence, then inspect it from the second tab.
 a.bring_to_front();a.locator('.scene-item').last.tap();a.tap('#gap16-presence-share',timeout=5000)
 expect(a.locator('#gap16-presence-status')).to_contain_text('1 active')
 c.bring_to_front();c.tap('#gap16-presence-share');expect(c.locator('#gap16-presence-status')).to_contain_text('2 active')
 a.bring_to_front();a.tap('#gap16-presence-refresh');expect(a.locator('#gap16-presence-status')).to_contain_text('2 active')
 c.bring_to_front();c.tap('#gap16-presence-clear');expect(c.locator('#gap16-presence-status')).to_contain_text('1 active')
 a.bring_to_front();a.tap('#gap16-presence-refresh');expect(a.locator('#gap16-presence-status')).to_contain_text('1 active')
 assert not err,err
 print('two actual mobile-sized editor tabs: opt-in selection presence share, refresh and removal')
 b.close()
server.shutdown()
