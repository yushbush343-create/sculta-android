"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.select_option('#workspace','model')
    page.tap('#landscape summary')
    page.fill('#land-seed','101')
    page.fill('#land-credit','Test artist CC0')
    page.tap('#land-map')
    page.fill('#land-name','Grove')
    page.tap('#land-save')
    page.fill('#land-seed','5')
    page.tap('#land-open')
    assert page.input_value('#land-seed')=='101'
    page.once('dialog',lambda d:d.accept())
    page.tap('#land-create')
    page.wait_for_function("()=>document.querySelector('#land-status').textContent.includes('created')")
    saved=export('scultaproject')
    Path('/tmp/Grove80.scultaproject').write_bytes(base64.b64decode(saved))
    page.fill('#land-seed','3')
    page.evaluate("b=>window.onNativeImport('land.scultaproject','',b)",saved)
    page.wait_for_selector('#run-button:enabled')
    page.tap('#land-read')
    assert page.input_value('#land-seed')=='101'
    assert page.input_value('#land-credit')=='Test artist CC0'
    for width in [320,390,768]:
        page.set_viewport_size({'width':width,'height':840})
        assert page.evaluate("()=>{const p=document.querySelector('#landscape');return p.scrollWidth<=p.clientWidth+1}")
    assert not errors
    page.evaluate("document.documentElement.style.fontSize='200%'")
    page.set_viewport_size({'width':320,'height':840})
    assert page.evaluate("()=>{const p=document.querySelector('#landscape');return p.scrollWidth<=p.clientWidth+1}")
    assert page.evaluate("()=>[...document.querySelectorAll('#landscape button')].every(b=>b.getBoundingClientRect().height>=48)")
    page.evaluate("document.documentElement.style.fontSize=''")
    page.evaluate("""async()=>{
        const c=document.createElement('canvas');c.width=c.height=64;
        const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,64,64);
        ctx.fillStyle='black';ctx.fillRect(16,4,32,56);
        await window.onNativeReferenceImport('terrain.png','image/png',c.toDataURL().split(',')[1]);
    }""")
    page.tap('#land-reference')
    assert 'reference' in page.input_value('#land-graph')
    page.tap('#land-undo')
    assert 'reference' not in page.input_value('#land-graph')
    assert not errors
    print('PASS')
