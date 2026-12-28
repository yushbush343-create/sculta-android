"""User-driven same-origin collaboration on two actual editor tabs, metadata only."""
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
 # Host edits metadata, remote receives only on explicit pull.
 a.bring_to_front();a.locator('#gap16-rows input[type=checkbox]').first.tap();a.fill('#gap16-value','host tag');a.tap('#gap16-tags');a.tap('#gap16-sync-push')
 expect(a.locator('#gap16-sync-status')).to_contain_text('Synchronized')
 c.bring_to_front();c.tap('#gap16-sync-pull');expect(c.locator('#gap16-sync-status')).to_contain_text('Synchronized');c.fill('#gap16-search','host tag');expect(c.locator('#gap16-status')).to_contain_text('1 results')
 # Guest edits a different field and syncs back; host pulls actual metadata.
 c.locator('#gap16-rows input[type=checkbox]').first.tap();c.fill('#gap16-value','Guest name');c.tap('#gap16-rename');c.tap('#gap16-sync-push');expect(c.locator('#gap16-sync-status')).to_contain_text('Synchronized')
 a.bring_to_front();a.tap('#gap16-sync-pull');expect(a.locator('#gap16-sync-status')).to_contain_text('Synchronized');a.fill('#gap16-search','Guest name');expect(a.locator('#gap16-status')).to_contain_text('1 results')
 # Two existing local states independently mutate the same field before pushing.
 a.fill('#gap16-value','Host conflict');a.tap('#gap16-rename');c.bring_to_front();c.fill('#gap16-value','Guest conflict');c.tap('#gap16-rename')
 a.bring_to_front();a.tap('#gap16-sync-push');expect(a.locator('#gap16-sync-status')).to_contain_text('Synchronized')
 c.bring_to_front();c.tap('#gap16-sync-push');expect(c.locator('#gap16-sync-status')).to_contain_text('Conflict')
 c.fill('#gap16-search','Guest conflict');expect(c.locator('#gap16-status')).to_contain_text('1 results')
 assert not err,err
 print('two actual editor mobile-sized tabs: stable project identity, explicit same-origin host/join, live metadata push/pull, conflict retains local edit')
 b.close()
server.shutdown()
