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
    page.tap('#uv-brush summary')
    for field,value in [('roughnessMap',61),('metalnessMap',184),('aoMap',131)]:
        page.check('[data-link-paint='+field+']',timeout=3500)
        page.fill('#uv-link-'+field,str(value))
    page.check('[data-link-paint=normalMap]')
    page.check('[data-link-paint=emissiveMap]')
    center()
    painted=image()
    assert painted!=original
    def colors():
        result={}
        for name in ['map','roughnessMap','metalnessMap','normalMap','aoMap','emissiveMap']:
            page.select_option('#uv-channel',name)
            result[name]=pixel()
        return result
    expected=colors()
    assert expected['roughnessMap']==[61]*3+[255],expected
    assert expected['metalnessMap']==[184]*3+[255]
    assert expected['aoMap']==[131]*3+[255]
    assert expected['normalMap']==[128,192,238,255]
    assert expected['emissiveMap']==[255,141,55,255]
    act('undo')
    assert page.input_value('#uv-channel')=='map'
    assert image()==original
    act('redo')
    assert colors()==expected
    page.tap('#uv-open')
    saved=export('scultaproject')
    data=glb()
    doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
    m=doc['materials'][0]
    assert all(k in m for k in ['normalTexture','occlusionTexture','emissiveTexture'])
    assert 'metallicRoughnessTexture' in m['pbrMetallicRoughness']
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    assert colors()==expected
    assert not errors,errors
    print('PASS 6-channel linked paint, single undo/redo, GLB and exact project reopen',expected)
    b.close()
s.shutdown()
