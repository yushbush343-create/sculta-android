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
    original=export('scultaproject')
    page.tap('#uv-capture')
    assert '12 triangles' in page.inner_text('#uv-source')
    page.tap('#reset-button')
    page.fill('#code-editor','outer = box(3.2,2.2,1.2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.locator('.scene-item').last.tap()
    page.tap('#uv-capture-cage')
    assert '12 cage triangles' in page.inner_text('#uv-cage-status')
    restore(original)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    def act(name):page.tap('[data-uv='+name+']')
    act('unwrap')
    page.wait_for_selector('#uv-channel:enabled')
    page.tap('#uv-baker summary')
    def image():return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    before=image()
    def data():return page.eval_on_selector('#uv-data-preview','i=>i.getAttribute("src")')
    maps={}
    page.select_option('#uv-output','position')
    page.check('#uv-use-cage')
    page.evaluate("()=>{document.querySelector('[data-uv=bake]').click();document.querySelector('#uv-stop').click()}")
    page.wait_for_selector('#uv-stop',state='hidden')
    assert 'cancelled' in page.inner_text('#uv-progress') and not data()
    import time
    for key in ('position','thickness','height','ray-normal'):
        if key=='ray-normal':
            page.select_option('#uv-channel','normalMap')
            page.check('#uv-supersample')
        elif key=='thickness':page.uncheck('#uv-use-cage')
        page.select_option('#uv-output',key)
        start=time.perf_counter()
        act('bake')
        page.wait_for_selector('#uv-stop',state='hidden',timeout=60000)
        status=page.inner_text('#uv-progress')
        print(key,round((time.perf_counter()-start)*1000),'ms',status,flush=True)
        assert 'Baked' in status and ' 0 missed' in status,status
        if key=='ray-normal':
            (folder/'cage-normal.png').write_bytes(base64.b64decode(image().split(',')[1]))
            continue
        assert image()==before
        maps[key]=data()
        act('undo')
        assert not data() and image()==before
        act('redo')
        assert data()==maps[key]
        page.evaluate('window.snapshot=null')
        act('save-field')
        assert page.evaluate('window.snapshot')==maps[key].split(',')[1]
        (folder/(key+'.png')).write_bytes(base64.b64decode(maps[key].split(',')[1]))
    page.tap('#uv-open')
    saved=export('scultaproject')
    (folder/'projection.scultaproject').write_bytes(base64.b64decode(saved))
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    for key in maps:
        page.select_option('#uv-output',key)
        assert data()==maps[key]
    page.tap('#uv-open')
    (folder/'projection.glb').write_bytes(glb())
    assert not errors,errors
    print('Verified custom cage and automatic reach, cancellation, aux map undo/redo, PNG and exact project reopen')
