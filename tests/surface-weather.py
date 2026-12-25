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
        ready()
    def apply():
        ready()
        page.tap('#sg-apply')
        page.wait_for_selector('#sg-dialog',state='detached')
    base=image()
    def weather():
        edit()
        page.tap('#sg-library')
        page.select_option('#sg-shelf','@weather',timeout=3000)
        page.tap('#sg-load')
    weather()
    page.tap('#sg-close')
    assert image()==base
    weather()
    ready()
    page.select_option('#sg-selection','dust')
    page.fill('[data-param=amount]','1')
    page.press('[data-param=amount]','Enter')
    page.select_option('#sg-channel','all')
    ready()
    page.screenshot(path=folder/'weather-editor.png')
    preview=page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    apply()
    painted=image()
    assert painted!=base
    (folder/'weather-map.png').write_bytes(base64.b64decode(painted.split(',')[1]))
    page.tap('[data-uv=undo]')
    assert image()==base
    page.tap('[data-uv=redo]')
    assert image()==painted
    page.tap('#uv-open')
    snapshot=export('scultaproject')
    (folder/'weather.scultaproject').write_bytes(base64.b64decode(snapshot))
    (folder/'weather.glb').write_bytes(glb())
    restore(snapshot)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    assert image()==painted
    edit()
    assert page.eval_on_selector('#sg-preview','c=>c.toDataURL()')==preview
    page.select_option('#sg-selection','dust')
    assert float(page.input_value('[data-param=amount]'))==1
    page.tap('#sg-close')
    page.tap('#uv-open')
    page.select_option('#workspace','model')
    page.tap('[data-view=front]')
    page.wait_for_timeout(500)
    page.locator('#viewport-canvas').screenshot(path=folder/'weather-viewport.png')
    assert not errors
    print('PASS material fields, cancellation, replay, project round trip and GLB')
    b.close()
s.shutdown()
