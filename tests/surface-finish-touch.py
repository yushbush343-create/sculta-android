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
    page.set_default_timeout(40000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64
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
    folder=folder/'finish'
    folder.mkdir(exist_ok=True)
    previous=image()
    names=['table','tread','cast','honey','absBlack','saddle']
    def channel(name):
        page.select_option('#uv-channel',name)
        return image()
    for i,name in enumerate(names):
        edit()
        page.tap('#sg-library')
        page.select_option('#sg-shelf','@'+name)
        page.tap('#sg-load')
        ready()
        assert page.input_value('#sg-channel')=='all'
        assert 'pigment' in page.inner_text('#sg-inspect')
        assert page.eval_on_selector('#sg-dialog','d=>d.scrollWidth<=d.clientWidth+1')
        if i in (0,1,2,5):
            page.tap('#sg-light')
            page.wait_for_selector('#sg-lit canvas')
            page.check('#sg-on-mesh')
            page.fill('#sg-turn','-27')
            page.locator('#sg-lit').screenshot(path=folder/(name+'-preview.png'))
            page.tap('#sg-light-close')
        apply()
        changed=image()
        assert changed!=previous
        page.tap('[data-uv=undo]')
        assert image()==previous
        page.tap('[data-uv=redo]')
        assert image()==changed
        previous=changed
        for key in ['normalMap','roughnessMap','aoMap','metalnessMap','map']:
            src=base64.b64decode(channel(key).split(',')[1])
            (folder/(name+'-'+key+'.png')).write_bytes(src)
        page.tap('#uv-open')
        (folder/(name+'.glb')).write_bytes(glb())
        if i==len(names)-1:
            saved=export('scultaproject')
            (folder/'saddle.scultaproject').write_bytes(base64.b64decode(saved))
            restore(saved)
            page.locator('.scene-item').last.tap()
        page.tap('#uv-open')
        page.wait_for_selector('#uv-channel:enabled')
        assert image()==changed
        print('Verified',name,'all five channels, undo, redo, GLB and paint reopen',flush=True)
    edit()
    assert 'pigment' in page.inner_text('#sg-inspect')
    assert page.input_value('#sg-selection')=='field'
    page.tap('#sg-close')
    assert not errors,errors
    print('PASS six responsive presets and exact leather project round trip')
