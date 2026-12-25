"""Real IndexedDB startup must never retrieve all mesh bytes in one request."""
from pathlib import Path
import base64, functools, http.server, os, shutil, sys, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
data=base64.b64encode(Path(sys.argv[1]).read_bytes()).decode()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
    page.on('dialog',lambda d:d.accept());errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    for name in ['One.glb','Two.glb','Three.glb']:
        page.evaluate('([name,data])=>window.onNativeImport(name,"model/gltf-binary",data)',[name,data])
    # A bulk retrieval of all stored bytes defeats bounded startup reads.
    page.add_init_script('''window.bulkMeshReads=0;window.meshReads=0;
    const all=IDBObjectStore.prototype.getAll,get=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.getAll=function(...args){if(this.name==='meshes')window.bulkMeshReads++;return all.apply(this,args)};
    IDBObjectStore.prototype.get=function(...args){if(this.name==='meshes')window.meshReads++;return get.apply(this,args)};''')
    page.reload();page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    result=page.evaluate('({bulk:window.bulkMeshReads,individual:window.meshReads})');print(result)
    assert result['bulk']==0,'Startup loaded all mesh bytes at once'
    assert result['individual']>=3,'Expected individual storage reads and successful build'
    assert 'BUILD SUCCESS' in page.locator('#preview-state').inner_text()
    assert not errors,errors
    browser.close()
server.shutdown()
