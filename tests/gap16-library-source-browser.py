"""Actual local asset library mesh source pinned and packaged without changing scene geometry."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(15000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
 page.select_option('#workspace','all');page.locator('.scene-item').last.tap()
 page.locator('#library > summary').tap();page.fill('#asset-name','Reusable fixture');page.fill('#asset-credit','Test attribution');page.tap('#asset-save-mesh')
 expect(page.locator('#asset-status')).to_contain_text('Reusable fixture saved')
 page.locator('#gap16-panel > summary').tap();page.locator('#gap16-rows input[type=checkbox]').first.tap()
 page.tap('#gap16-library-refresh');expect(page.locator('#gap16-library-source')).to_contain_text('Reusable fixture')
 page.select_option('#gap16-library-source','Reusable fixture');page.tap('#gap16-library-link');expect(page.locator('#gap16-source-status')).to_contain_text('Exact library source pinned')
 page.evaluate("window.NativeBridge={saveExport:(n,m,d)=>window.bundle=d}")
 page.tap('#gap16-bundle-export');page.wait_for_function('()=>!!window.bundle')
 result=page.evaluate("""async()=>{const {readProjectBundle,sha256}=await import('/js/gap16-storage.mjs');const {base64ToBytes}=await import('/js/core.mjs');const {readLibraryMeshSource}=await import('/js/library.mjs');const {verifyBytes}=await import('/js/preflight.mjs');const src=await readLibraryMeshSource('Reusable fixture'),bundle=await readProjectBundle(base64ToBytes(window.bundle)),doc=verifyBytes(src.bytes,'glb');return {sourceHash:await sha256(src.bytes),asset:bundle.assets[0]?.sha256,labels:bundle.assets[0]?.labels,credit:doc.nodes.find(n=>n.extras?.scultaAsset)?.extras.scultaAsset.credit};}""")
 assert result['sourceHash']==result['asset'] and result['labels']==['library-'+result['sourceHash']+'.glb'] and result['credit']=='Test attribution',result
 assert not errors,errors
 print('PASS actual asset library source pinned by exact checksum, portable bundle source and attribution preserved')
 b.close()
server.shutdown()
