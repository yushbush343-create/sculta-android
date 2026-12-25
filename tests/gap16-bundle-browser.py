"""Real mobile-sized browser: native callbacks, embedded source recovery and same-name collision refusal."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(45000);errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
 page.evaluate("window.NativeBridge={saveExport:(name,mime,data)=>{window.out={name,data,mime}}}")
 # Export actual viewport GLB and import it as a named source through the ordinary callback.
 page.select_option('#export-format','glb');page.tap('#export-button');page.wait_for_function('()=>window.out?.name.endsWith(".glb")')
 page.evaluate("()=>{window.original=window.out.data;return window.onNativeImport('linked-fixture.glb','application/octet-stream',window.original)}")
 page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 page.locator('#gap16-panel > summary').tap();expect(page.locator('#gap16-rows input[type=checkbox]').first).to_be_visible()
 page.locator('#gap16-rows input[type=checkbox]').first.tap();page.tap('#gap16-source-refresh')
 expect(page.locator('#gap16-source')).to_contain_text('linked-fixture.glb')
 page.select_option('#gap16-source','linked-fixture.glb');page.tap('#gap16-source-link');expect(page.locator('#gap16-source-status')).to_contain_text('SHA-256')
 page.tap('#gap16-source-check');expect(page.locator('#gap16-source-status')).to_contain_text('available')
 page.tap('#gap16-bundle-export');page.wait_for_function('()=>window.out?.name.endsWith(".scultabundle")')
 bundle=page.evaluate('window.out.data')
 info=page.evaluate('''async ()=>{const {readProjectBundle}=await import('./js/gap16-storage.mjs');const {base64ToBytes}=await import('./js/core.mjs');const parsed=await readProjectBundle(base64ToBytes(window.out.data));return parsed.assets.map(a=>[a.labels,a.sha256,a.bytes.length]);}''')
 assert len(info)==1 and info[0][0]==['linked-fixture.glb'],info
 # Simulate missing local source by removing only test-created resource in this profile.
 page.evaluate("""async ()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('sculta-mobile-assets',2);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});await new Promise((r,j)=>{const tx=db.transaction('meshes','readwrite');tx.objectStore('meshes').delete('linked-fixture.glb');tx.oncomplete=r;tx.onabort=()=>j(tx.error)});db.close();}""")
 page.tap('#gap16-source-check');expect(page.locator('#gap16-source-status')).to_contain_text('missing')
 page.evaluate("(data)=>window.onNativeImport('fixture.scultabundle','application/octet-stream',data)",bundle)
 expect(page.locator('#toast')).to_contain_text('Project bundle restored')
 if not page.locator('#gap16-panel').evaluate('(el)=>el.open'):page.locator('#gap16-panel > summary').tap()
 page.tap('#gap16-source-check');expect(page.locator('#gap16-source-status')).to_contain_text('available')
 check=page.evaluate("""async ()=>{const {openSourceStore,sha256}=await import('./js/gap16-storage.mjs');const db=await openSourceStore(),bytes=await db.get('linked-fixture.glb');db.close();return [await sha256(bytes),bytes.length]}""")
 assert check==info[0][1:],(check,info)
 # Source recovered is usable in the actual script/build.
 page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 expect(page.locator('#preview-state')).to_contain_text('BUILD SUCCESS')
 page.evaluate("""async ()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('sculta-mobile-assets',2);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});await new Promise((r,j)=>{const tx=db.transaction('meshes','readwrite');tx.objectStore('meshes').put(new Uint8Array([8,9,10]).buffer,'linked-fixture.glb');tx.oncomplete=r;tx.onabort=()=>j(tx.error)});db.close();}""")
 before=page.locator('#project-name').input_value();page.evaluate("(data)=>window.onNativeImport('fixture.scultabundle','application/octet-stream',data)",bundle)
 expect(page.locator('#toast')).to_contain_text('Local resource conflict')
 assert page.locator('#project-name').input_value()==before
 assert page.evaluate("""async ()=>{const {openSourceStore}=await import('./js/gap16-storage.mjs');const db=await openSourceStore(),value=await db.get('linked-fixture.glb');db.close();return Array.from(value)}""")==[8,9,10]
 assert not errors,errors
 print('actual native import/export callbacks: source link, SHA-256 verified bundle, missing resource recovered, actual rebuild, conflicting resource kept')
 b.close()
server.shutdown()
