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
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json, base64, sys
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    def export(fmt):
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        return page.evaluate('window.snapshot')
    def glb():
        return base64.b64decode(export('glb'))
    def restore(snapshot):
        page.evaluate("b=>window.onNativeImport('stack.scultaproject','',b)",snapshot)
    import os
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    page.select_option('#workspace','uv')
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    def image():
        return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    def ready():
        page.wait_for_selector('#sg-apply:enabled')
    def edit():
        page.tap('#uv-graph',timeout=3000)
    page.set_default_timeout(40000)
    before=image()
    edit()
    page.tap('#sg-library')
    page.select_option('#sg-shelf','@pixelWood')
    page.tap('#sg-load')
    ready()
    page.tap('#sg-library')
    page.tap('#sg-export summary')
    page.select_option('#sg-resolution','8192')
    page.select_option('#sg-export-channel','map')
    page.evaluate('window.snapshot=null')
    page.tap('#sg-export-png')
    page.wait_for_function("()=>document.querySelector('#sg-render-status').textContent.includes('Rendering')")
    page.tap('#sg-cancel-export')
    page.wait_for_function("()=>document.querySelector('#sg-render-status').textContent.includes('cancelled')")
    assert not page.evaluate('window.snapshot')
    page.tap('#sg-export-job')
    page.wait_for_function('()=>!!window.snapshot')
    job=base64.b64decode(page.evaluate('window.snapshot'))
    (folder/'timber.scultasurface').write_bytes(job)
    assert json.loads(job)['size']==8192
    page.evaluate('window.snapshot=null')
    page.select_option('#sg-resolution','2048')
    page.tap('#sg-export-png')
    try:page.wait_for_function('()=>!!window.snapshot')
    except Exception:
        print('Stream failure',page.inner_text('#sg-render-status'))
        raise
    data=base64.b64decode(page.evaluate('window.snapshot'))
    (folder/'timber-2048.png').write_bytes(data)
    import io
    from PIL import Image
    with Image.open(io.BytesIO(data)) as texture:
        assert texture.size==(2048,2048) and 'srgb' in texture.info
        texture.verify()
    status=page.inner_text('#sg-render-status')
    assert '64 tiles' in status,status
    page.screenshot(path=folder/'stream-editor.png')
    page.tap('#sg-dismiss')
    page.tap('#sg-close')
    assert image()==before
    assert not errors,errors
    print('PASS cancelled 8192, saved job, streamed 2048, unchanged paint',status)
