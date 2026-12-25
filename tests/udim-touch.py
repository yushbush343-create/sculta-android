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
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>(window.fname=n,window.snapshot=b)}')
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
    def act(name):page.tap('[data-uv='+name+']')
    def center(x):
        page.locator('#uv-map').evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        r=page.locator('#uv-map').bounding_box()
        page.touchscreen.tap(r['x']+r['width']*x,r['y']+r['height']/6)
    def pixel():
        return page.eval_on_selector('#uv-map','c=>[...c.getContext("2d").getImageData(128,128,1,1).data]')
    def switch(number):
        page.select_option('#uv-page',str(number))
        act('edit-page')
        page.wait_for_function("n=>document.querySelector('#uv-page-status').textContent.startsWith('Editing '+n)",arg=number,timeout=4500)
    def save_asset(action,filename):
        page.evaluate('window.snapshot=null')
        act(action)
        page.wait_for_function('()=>!!window.snapshot',timeout=6000)
        assert page.evaluate('window.fname')==filename
        (folder/filename).write_bytes(base64.b64decode(page.evaluate('window.snapshot')))
    original=image()
    page.tap('#uv-pages summary')
    page.fill('#uv-page-id','1011')
    act('assign-page')
    try:
        page.wait_for_selector('#uv-page:visible',timeout=6000)
        switch(1011)
        assert image()==original
        act('add')
        page.fill('#uv-color','#c94218')
        page.eval_on_selector('#uv-radius','e=>e.value=38')
        page.eval_on_selector('#uv-hard','e=>e.value=98')
        center(1/6)
        changed=image()
        assert changed!=original
        act('undo')
        assert image()==original
        act('redo')
        assert image()==changed
        save_asset('png','base-color.1011.png')
        switch(1001)
        assert image()==original and page.locator('#uv-layer option').count()==1
        page.fill('#uv-color','#21789b')
        center(.5)
        blue=image()
        assert blue!=changed and blue!=original
        save_asset('png','base-color.1001.png')
        switch(1011)
        assert image()==changed and page.locator('#uv-layer option').count()==2
        page.tap('#uv-open')
        saved=export('scultaproject')
        (folder/'udim.scultaproject').write_bytes(base64.b64decode(saved))
        restore(saved)
        page.locator('.scene-item').last.tap()
        page.tap('#uv-open')
        page.wait_for_selector('#uv-channel:enabled',timeout=7000)
        assert image()==changed and page.locator('#uv-layer option').count()==2
        if not page.is_visible('#uv-page'): page.tap('#uv-pages summary')
        switch(1001)
        assert image()==blue
        save_asset('page-obj','UDIM.obj')
        save_asset('page-split','UDIM-split.glb')
        page.tap('#uv-studio summary')
        save_asset('studio','Sculta-Studio.zip')
        assert '512 px' in page.text_content('#uv-studio-status')
        assert image()==blue
        page.tap('#uv-open')
        page.locator('#uv-open').evaluate("e=>e.scrollIntoView({block:'center'})")
        page.screenshot(path=folder/'udim-editor.png')
        (folder/'UDIM-atlas.glb').write_bytes(glb())
        assert not errors,errors
        print('Verified 1001 + 1011, separate layers, paint history, exact project reopen, tiled OBJ, PNGs, split and atlas GLB')
    except Exception:
        print('Status:',page.locator('.toast').first.text_content(),page.inner_text('#uv-page-status'))
        raise
