"""Actual mobile editor project/export/reopen retention of inert source metadata."""
import base64,json,os,sys,struct,shutil
from pathlib import Path
from functools import partial
from threading import Thread
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
source=Path(sys.argv[1]).read_bytes()
def records(blob):
    doc=json.loads(blob[20:20+struct.unpack_from('<I',blob,12)[0]])
    return {n['extras']['scultaSourceId']:(n['extras']['scultaSourceReference'],n['extras'].get('scultaOpaqueSource')) for n in doc['nodes'] if n.get('extras',{}).get('scultaSourceId')}
expected=records(source)
assert len(expected)>=5
assert any(json.loads(r[1])['schema']=='sculta-opaque-source/1' and any(m['type']=='SUBSURF' and m['settings']['levels']==1 for m in json.loads(r[1])['modifiers']) for r in expected.values() if r[1])
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(assets)))
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(90000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("b=>window.onNativeImport('Opaque.glb','model/gltf-binary',b)",base64.b64encode(source).decode())
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    assert any('Companion' in x for x in page.locator('.scene-item').all_text_contents())
    def export(fmt):
        page.evaluate('window.lastExport=null'); page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport')
        return base64.b64decode(page.evaluate('window.lastExport.data'))
    exported=records(export('glb'))
    assert exported==expected,(len(expected),len(exported),expected.keys()-exported.keys())
    project=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('Opaque.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode())
    after=records(export('glb'))
    assert after==expected,(len(expected),len(after),expected.keys()-after.keys())
    assert not errors,errors
    print('PASS actual project export/reopen preserved source-reference and opaque modifier payloads exactly; nodes',len(after))
    browser.close()
server.shutdown()
