"""Actual same-origin two-tab collaboration: mesh positions, lease guard, and undo."""
import base64, functools, http.server, json, os, shutil, struct, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()

def exported_positions(page):
 page.evaluate("window.saved=null;window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
 page.select_option('#export-format','glb');page.tap('#export-button')
 page.wait_for_function('()=>!!window.saved')
 blob=base64.b64decode(page.evaluate('window.saved'))
 size=struct.unpack_from('<I',blob,12)[0]
 data=json.loads(blob[20:20+size])
 prim=data['meshes'][0]['primitives'][0]
 acc=data['accessors'][prim['attributes']['POSITION']]
 view=data['bufferViews'][acc['bufferView']]
 binstart=20+size+8+view.get('byteOffset',0)+acc.get('byteOffset',0)
 return tuple(struct.unpack_from('<'+'f'*3,blob,binstart+i*view.get('byteStride',12)) for i in range(acc['count']))

with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 ctx=b.new_context(viewport={'width':390,'height':844},has_touch=True)
 a,c=ctx.new_page(),ctx.new_page();err=[]
 for page in (a,c):
  page.set_default_timeout(60000);page.on('pageerror',lambda e:err.append(str(e)));page.on('dialog',lambda d:d.accept())
  page.bring_to_front();page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
 a.bring_to_front();a.tap('#reset-button');a.fill('#code-editor','block = box(2,2,2)');a.tap('#run-button');a.wait_for_selector('#run-button:enabled')
 a.evaluate("window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
 a.select_option('#export-format','scultaproject');a.tap('#export-button');a.wait_for_function('()=>!!window.saved')
 payload=a.evaluate('window.saved')
 c.bring_to_front();c.evaluate("(data)=>window.onNativeImport('host.scultaproject','',data)",payload)
 for page in (a,c):
  page.bring_to_front();page.select_option('#workspace','model');page.locator('.scene-item').last.tap()
  page.locator('#gap16-panel > summary').tap();expect(page.locator('#gap16-rows input[type=checkbox]').first).to_be_visible()
  page.locator('#gap16-local-sync summary').tap()
 a.bring_to_front();a.tap('#gap16-sync-host');expect(a.locator('#gap16-sync-status')).to_contain_text('Hosting')
 a.select_option('#gap16-sync-role','editor');a.tap('#gap16-sync-invite')
 c.bring_to_front();c.fill('#gap16-sync-invitation',a.input_value('#gap16-sync-invitation'));c.tap('#gap16-sync-join');expect(c.locator('#gap16-sync-status')).to_contain_text('Connected')
 c.locator('.scene-item').last.tap();before=exported_positions(c)
 a.bring_to_front();a.locator('.scene-item').last.tap()
 a.tap('[data-view=front]');a.tap('[data-component-mode=face]')
 canvas=a.locator('#viewport-canvas');canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
 a.wait_for_timeout(300);rect=canvas.bounding_box()
 a.touchscreen.tap(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
 a.fill('#transform-z','.2');a.tap('#apply-transform')
 a.tap('[data-component-mode=object]')
 changed=exported_positions(a);assert before!=changed,(before,changed)
 a.tap('#gap16-sync-publish-mesh');expect(a.locator('#gap16-sync-status')).to_contain_text('Mesh positions published')
 c.bring_to_front();c.locator('.scene-item').last.tap()
 c.tap('#gap16-sync-publish-mesh');expect(c.locator('#gap16-sync-status')).to_contain_text('Remote mesh changed')
 c.tap('#gap16-sync-pull-mesh');expect(c.locator('#gap16-sync-status')).to_contain_text('Mesh positions pulled')
 assert exported_positions(c)==changed
 c.tap('#undo-edit-button');assert exported_positions(c)==before
 c.tap('#redo-button');assert exported_positions(c)==changed
 assert not err,err
 print('PASS: actual two mobile editor tabs, face transform, explicit verified publish/pull, stale publisher refused, GLB positions exact, undo/redo')
 b.close()
server.shutdown()
