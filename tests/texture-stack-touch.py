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
    def act(name):page.tap('[data-uv='+name+']')
    def center():
        page.locator('#uv-map').evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        r=page.locator('#uv-map').bounding_box()
        page.touchscreen.tap(r['x']+r['width']/2,r['y']+r['height']/2)
    def pixel():
        return page.eval_on_selector('#uv-map','c=>[...c.getContext("2d").getImageData(128,128,1,1).data]')
    original=image()
    act('add')
    center()
    red=image()
    assert original!=red
    page.tap('#uv-stack summary',timeout=3500)
    page.fill('#uv-name-layer','Ink')
    page.press('#uv-name-layer','Tab')
    act('copy-layer')
    assert page.locator('#uv-layer option').count()==3
    act('group')
    page.fill('#uv-groupOpacity','50')
    rgb=pixel()
    assert abs(rgb[1]-155)<=2,rgb
    page.uncheck('#uv-groupVisible')
    assert image()==original
    act('undo')
    assert pixel()==rgb
    page.fill('#uv-groupOpacity','100')
    act('remove-layer')
    assert image()==red
    act('undo')
    assert page.locator('#uv-layer option').count()==3
    act('ungroup')
    act('lower')
    act('raise')
    act('remove-layer')
    assert page.locator('#uv-layer option').count()==2
    page.select_option('#uv-layer','1')
    page.select_option('#uv-tool','mask-hide')
    center()
    assert pixel()==[255,255,255,255]
    act('undo')
    assert image()==red
    act('redo')
    assert pixel()==[255,255,255,255]
    masked_paint=image()
    page.tap('#uv-open')
    snapshot=export('scultaproject')
    restore(snapshot)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.select_option('#uv-layer','1')
    assert image()==masked_paint
    act('clear-mask')
    page.select_option('#uv-tool','paint')
    assert image()==red
    page.fill('#uv-saturation','0')
    gray=pixel()
    assert gray[0]==gray[1]==gray[2]
    page.select_option('#uv-generator','noise')
    filtered=image()
    page.check('#uv-invert')
    masked=image()
    stack=page.locator('#uv-stack')
    assert stack.evaluate('d=>d.scrollWidth<=d.clientWidth')
    page.wait_for_function('()=>!document.querySelector("#toast.visible")')
    stack.screenshot(path=folder/'layers.png')
    assert masked!=filtered and masked!=red
    page.tap('#uv-open')
    saved=export('scultaproject')
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.select_option('#uv-layer','1')
    assert page.input_value('#uv-name-layer')=='Ink'
    assert image()==masked
    page.select_option('#uv-generator','none')
    page.fill('#uv-saturation','100')
    assert image()==red
    assert not errors
    print('PASS grouping, isolated opacity, reordering, deletion, mask history, filters, exact project reopen')
    b.close()
s.shutdown()
