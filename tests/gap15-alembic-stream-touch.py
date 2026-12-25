"""Actual app cache panel: source unchanged, seek topology-changing preview, export selected GLB."""
from pathlib import Path
import functools,base64,http.server,json,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
source=Path(sys.argv[-2]);out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script('window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,data}}')
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
    before=page.input_value('#code-editor');items=page.locator('.scene-item').all_text_contents()
    page.evaluate("([name,data])=>window.onNativeImport(name,'application/octet-stream',data)",[source.name,base64.b64encode(source.read_bytes()).decode()])
    page.wait_for_function("()=>document.querySelector('#gap15-cache-status').textContent.includes('Frame 1 ·')")
    assert '32 triangles' in page.inner_text('#gap15-cache-status'),page.inner_text('#gap15-cache-status')
    page.locator('#gap15-cache-panel').scroll_into_view_if_needed();page.screenshot(path=str(out/'cache-before.png'))
    page.evaluate("()=>{const a=document.querySelector('#gap15-cache-seek');a.value='4';a.dispatchEvent(new Event('input'));}")
    page.wait_for_function("()=>document.querySelector('#gap15-cache-status').textContent.includes('Frame 5 ·')")
    assert '128 triangles' in page.inner_text('#gap15-cache-status'),page.inner_text('#gap15-cache-status')
    page.screenshot(path=str(out/'cache-after.png'))
    assert page.input_value('#code-editor')==before and page.locator('.scene-item').all_text_contents()==items
    page.tap('#gap15-cache-save-frame');page.wait_for_function('()=>!!window.lastExport')
    result=page.evaluate('window.lastExport');assert result['name'].endswith('-frame-5.glb');(out/'frame5.glb').write_bytes(base64.b64decode(result['data']))
    page.tap('#gap15-cache-play');page.wait_for_function("()=>!document.querySelector('#gap15-cache-status').textContent.includes('Frame 5 ·')")
    page.evaluate("window.dispatchEvent(new Event('sculta-native-pause'))")
    result=page.inner_text('#gap15-cache-status');page.wait_for_timeout(500);assert page.inner_text('#gap15-cache-status')==result
    page.tap('#gap15-cache-close');assert 'closed' in page.inner_text('#gap15-cache-status').lower();assert page.locator('#gap15-cache-canvas').is_hidden()
    assert page.input_value('#code-editor')==before and page.locator('.scene-item').all_text_contents()==items
    assert not errors,errors;print('PASS real mobile editor cache seek, changing topology, rendered frames, frame GLB export, play/pause/close and unchanged editable scene');b.close()
server.shutdown()
