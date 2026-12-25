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
    page.on('dialog',lambda dialog:dialog.accept())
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
    page.tap('#surface summary')
    page.fill('#patch-steps','16')
    page.once('dialog',lambda d:d.accept())
    page.tap('#patch-create')
    page.wait_for_function("()=>document.querySelector('#patch-status').textContent.includes('Created')")
    page.select_option('#patch-pivot','min')
    page.fill('#patch-value','6')
    page.tap('#patch-apply')
    assert '6 ×' in page.inner_text('#patch-status'),page.inner_text('#patch-status')
    page.tap('#undo-button')
    page.tap('#redo-button')
    page.fill('#project-name','PatchDemo')
    saved=export('scultaproject')
    Path('/tmp/PatchDemo.scultaproject').write_bytes(base64.b64decode(saved))
    page.tap('#patch-reset')
    page.fill('#project-name','Temp')
    page.evaluate("b=>window.onNativeImport('demo.scultaproject','',b)",saved)
    page.wait_for_function("()=>document.querySelector('#project-name').value==='PatchDemo'")
    page.tap('#patch-read')
    assert page.input_value('#patch-steps')=='16'
    page.tap('#patch-insert')
    assert 'inserted' in page.inner_text('#patch-status')
    page.check('#preview-mesh')
    page.tap('[data-mesh-tool=cleanup]')
    assert '512' in page.inner_text('#tool-report'),page.inner_text('#tool-report')
    page.tap('#patch-solve')
    page.tap('#patch-extrude')
    assert 'extruded' in page.inner_text('#patch-status')
    page.fill('#patch-sketch','{}')
    page.tap('#patch-restore')
    assert len(json.loads(page.input_value('#patch-sketch'))['rules'])==8
    assert not errors
    print('PASS')
