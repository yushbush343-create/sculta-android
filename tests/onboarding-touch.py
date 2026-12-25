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
    page.set_default_timeout(24000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.emulate_media(reduced_motion="reduce")
    page.set_viewport_size({"width":360,"height":800})
    page.tap('#guide summary')
    assert page.locator('#guide summary').bounding_box()['height']>=44
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    original=page.input_value('#code-editor')
    for target in ['viewport-canvas','workspace','export-format']:
        page.tap(f'#guide [data-target="{target}"]')
        assert page.evaluate('document.activeElement.id')==target
    assert page.input_value('#code-editor')==original
    for i in range(40):
        page.select_option('#workspace',index=i%8)
        page.tap('#commands')
        page.fill('#command-query','vessel')
        assert page.locator('#command-results button').count()
        page.keyboard.press('Escape')
        assert not page.locator('#command-box').is_visible()
        assert page.evaluate('document.activeElement.id')=='commands'
    for i in range(10):
        page.tap('#run-button')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
    assert page.input_value('#code-editor')==original
    assert not errors, errors
    print('PASS')
