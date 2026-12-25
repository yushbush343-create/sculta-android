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
    def add(name):
        page.tap('#add-'+name+'-modifier',timeout=4000)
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
    original=export('scultaproject')
    add('subdivision')
    add('subdivision')
    add('subdivision')
    page.tap('#apply-modifiers')
    page.select_option('#workspace','sculpt')
    page.tap('[data-view=front]')
    page.tap('#sculpt-mode-toggle')
    page.fill('#sculpt-radius','0.65')
    canvas=page.locator('#viewport-canvas')
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(400)
    box=canvas.bounding_box()
    page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2)
    page.tap('#sculpt-mode-toggle')
    page.select_option('#workspace','uv')
    page.tap('#uv-capture')
    print(page.inner_text('#uv-source'),flush=True)
    restore(original)
    page.select_option('#workspace','uv')
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    def act(name):
        page.tap('[data-uv='+name+']')
    act('unwrap')
    page.wait_for_selector('#uv-channel:enabled')
    act('density')
    assert 'Pixels per local unit' in page.inner_text('#uv-scan')
    act('balance')
    page.select_option('#uv-tile','2')
    page.evaluate('window.snapshot=null')
    act('tile')
    assert page.evaluate('()=>!!window.snapshot')
    from PIL import Image
    import io
    tile=Image.open(io.BytesIO(base64.b64decode(page.evaluate("window.snapshot"))))
    assert tile.size==(128,128)
    page.select_option('#uv-tile','all')
    act('add')
    page.select_option('#uv-blend','multiply')
    page.tap('#uv-nodes summary')
    page.tap('#uv-append')
    page.locator('#uv-chain select').last.select_option('invert')
    page.tap('[aria-label="Move up node 3"]')
    page.fill('#uv-name','Stone')
    page.tap('#uv-store')
    page.tap('[aria-label="Delete node 1"]')
    page.tap('#uv-load')
    assert page.locator('#uv-chain select').count()==3
    page.locator('#uv-chain select').last.select_option('mix')
    page.select_option('[aria-label="Mix input 3"]','0')
    act('generate')
    def image():
        return page.evaluate("()=>document.querySelector('#uv-map').toDataURL()")
    stone=image()
    act('undo')
    assert image()!=stone
    act('redo')
    page.select_option('#uv-layer','1')
    assert image()==stone
    assert page.input_value('#uv-blend')=='multiply'
    page.tap('#uv-nodes summary')
    page.tap('#uv-baker summary')
    page.check('#uv-supersample')
    results={}
    for name,channel in [('normal','normalMap'),('ao','aoMap'),('curvature','roughnessMap')]:
        page.select_option('#uv-channel',channel)
        page.select_option('#uv-output',name)
        act('add')
        before=image()
        if name=='ao':
            page.evaluate("()=>{document.querySelector('[data-uv=bake]').click();document.querySelector('#uv-stop').click()}")
            page.wait_for_selector('#uv-stop',state='hidden')
            assert image()==before and 'cancelled' in page.inner_text('#uv-progress')
        act('bake')
        page.wait_for_selector('#uv-stop',state='hidden',timeout=60000)
        print(name,page.inner_text('#uv-progress'),page.inner_text('#toast'),flush=True)
        assert 'Baked' in page.inner_text('#uv-progress')
        results[channel]=image()
        act('undo')
        assert image()==before
        act('redo')
        assert image()==results[channel]
    page.tap('#uv-open')
    saved=export('scultaproject')
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.select_option('#uv-layer','1')
    assert image()==stone
    assert page.input_value('#uv-blend')=='multiply'
    assert page.locator('#uv-chain select').count()==4
    assert page.locator('#uv-library option[value=Stone]').count()==1,page.evaluate('localStorage.getItem("sculta.materials.v1")')
    for channel,value in results.items():
        page.select_option('#uv-channel',channel)
        assert image()==value
    page.tap('#uv-open')
    data=glb()
    Path('/tmp/baked29.glb').write_bytes(data)
    n=int.from_bytes(data[12:16],'little')
    doc=json.loads(data[20:20+n])
    mat=doc['materials'][0]
    assert 'TANGENT' in doc['meshes'][0]['primitives'][0]['attributes']
    assert 'normalTexture' in mat and 'occlusionTexture' in mat
    assert 'metallicRoughnessTexture' in mat['pbrMetallicRoughness']
    from PIL import Image
    import io
    image_ref=doc['textures'][mat['normalTexture']['index']]['source']
    view=doc['bufferViews'][doc['images'][image_ref]['bufferView']]
    start=28+n+view.get('byteOffset',0)
    normals=Image.open(io.BytesIO(data[start:start+view['byteLength']]))
    assert len(normals.getcolors(65536))>10
    assert doc['accessors'][doc['meshes'][0]['primitives'][0]['indices']]['count']==36
    assert 'scultaPaint' not in str(doc) and not errors
    print('PASS bake, procedural nodes, library and GLB')
