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
    page.fill('#code-editor','block = box(3,2,1)')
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
    def action(name):
        page.tap('[data-uv='+name+']',timeout=3000)
    def info():
        return page.inner_text('#uv-info')
    page.tap('details:has(#uv-angle) > summary')
    action('sharp')
    assert '12 seams' in info(),info()
    action('clear-seams')
    assert '0 seams' in info()
    action('sharp')
    action('unwrap')
    action('correct')
    page.wait_for_function("()=>!!document.querySelector('#uv-scan').textContent",timeout=4000)
    result=page.inner_text('#uv-scan')
    assert '1.00×' in result and '0 overlaps' in result and '2.0 px' in result,result
    page.select_option('#uv-tool','seam')
    page.locator('#uv-map').screenshot(path=folder/'uv-layout.png')
    before=image()
    page.tap('#uv-open')
    saved=export('scultaproject')
    (folder/'uv.scultaproject').write_bytes(base64.b64decode(saved))
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.select_option('#uv-tool','seam')
    assert '12 seams' in info() and ' / 6 ' in info(),info()
    if not page.is_visible('#uv-angle'): page.tap('details:has(#uv-angle) > summary')
    action('quality')
    assert page.inner_text('#uv-scan')==result and image()==before
    page.tap('#uv-open')
    (folder/'uv.glb').write_bytes(glb())
    assert not errors,errors
    print('Verified seam lifecycle, layout and project reopen',result)
