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
    # Render a complete material in one edit. Undo must restore all old
    # pixels and remove the newly created material channels together.
    edit()
    page.tap('#sg-library')
    page.select_option('#sg-shelf','@steel')
    page.tap('#sg-load')
    page.tap('#sg-light')
    page.wait_for_selector('#sg-lit canvas')
    assert page.locator('#sg-lit canvas').bounding_box()['width']<=390
    page.screenshot(path=folder/'lighting.png')
    page.tap('#sg-light-close')
    assert page.locator('#sg-lit canvas').count()==0
    page.select_option('#sg-channel','all')
    apply()
    page.select_option('#uv-channel','map')
    steel=image()
    assert steel!=base
    page.select_option('#uv-channel','metalnessMap')
    metal=image()
    assert metal!=steel
    page.tap('[data-uv=undo]')
    page.select_option('#uv-channel','map')
    assert image()==base
    page.tap('#uv-open')
    empty=glb()
    blank=json.loads(empty[20:20+int.from_bytes(empty[12:16],'little')])['materials'][0]
    assert 'metallicRoughnessTexture' not in blank['pbrMetallicRoughness']
    assert 'normalTexture' not in blank and 'occlusionTexture' not in blank
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.tap('[data-uv=redo]')
    page.select_option('#uv-channel','map')
    assert image()==steel
    page.select_option('#uv-channel','metalnessMap')
    assert image()==metal
    page.tap('#uv-open')
    (folder/'steel.glb').write_bytes(glb())
    (folder/'steel.scultaproject').write_bytes(base64.b64decode(export('scultaproject')))
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.tap('[data-uv=undo]')
    page.select_option('#uv-channel','map')
    assert image()==base
    edit()
    page.screenshot(path=folder/'graph.png')
    assert page.eval_on_selector("#sg-dialog","d=>d.scrollWidth<=d.clientWidth")
    assert page.locator('#sg-world .sg-card').count()>=3
    start=page.locator('[data-node=grain] .sg-handle')
    pos=start.bounding_box()
    cdp=page.context.new_cdp_session(page)
    def touch(kind,x,y):
        points=[] if kind=='touchEnd' else [{'x':x,'y':y}]
        cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
    x,y=pos['x']+20,pos['y']+10
    touch('touchStart',x,y)
    touch('touchMove',x+30,y+20)
    touch('touchEnd',x+30,y+20)
    assert start.bounding_box()['x']>pos['x']+23
    page.wait_for_selector('#sg-undo:enabled')
    page.locator('#sg-undo').press('Enter')
    assert abs(start.bounding_box()['x']-pos['x'])<1,(pos,start.bounding_box(),page.locator('#sg-undo').is_disabled(),page.locator('#sg-redo').is_disabled())
    page.tap('#sg-plus')
    assert start.bounding_box()['width']>pos['width']
    page.tap('#sg-fit')
    start.focus()
    start.press('ArrowDown')
    assert start.bounding_box()['y']>pos['y']+2
    page.tap('#sg-undo')
    page.tap('#sg-send')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=map]')
    assert 'needs color' in page.inner_text('#sg-status')
    assert page.input_value('[data-link=map]')=='tone'
    page.select_option('#sg-kind','value')
    page.tap('#sg-add')
    page.fill('[data-param=value]','0.27')
    page.press('[data-param=value]','Enter')
    key=page.input_value('#sg-selection')
    page.tap('#sg-send')
    assert page.inner_text('#sg-send')=='Cancel link',page.inner_text('#sg-status')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=roughnessMap]')
    assert page.input_value('[data-link=roughnessMap]')==key,(key,page.input_value("[data-link=roughnessMap]"),page.inner_text("#sg-status"),page.inner_text("#sg-send"))
    page.tap('#sg-undo')
    assert page.input_value('[data-link=roughnessMap]')!=key
    page.tap('#sg-redo')
    assert page.input_value('[data-link=roughnessMap]')==key
    page.select_option('[data-link=roughnessMap]','')
    assert not page.input_value('[data-link=roughnessMap]')
    page.tap('#sg-undo')
    page.select_option('#sg-selection','grain')
    page.fill('[data-param=seed]','311')
    page.press('[data-param=seed]','Enter')
    ready()
    expected=page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.tap('#sg-close')
    assert image()==base
    edit()
    page.select_option('#sg-selection','grain')
    page.fill('[data-param=seed]','311')
    page.press('[data-param=seed]','Enter')
    apply()
    result=image()
    assert result!=base
    page.tap('[data-uv=undo]')
    assert image()==base
    page.tap('[data-uv=redo]')
    assert image()==result
    edit()
    page.select_option('#sg-selection','grain')
    assert page.input_value('[data-param=seed]')=='311'
    assert expected==page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.select_option('#sg-channel','normalMap')
    apply()
    assert page.input_value('#uv-channel')=='normalMap'
    normal=image()
    assert normal!=result
    page.tap('#uv-open')
    saved=export('scultaproject')
    (folder/'graph.scultaproject').write_bytes(base64.b64decode(saved))
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    assert image()==result
    edit()
    page.select_option('#sg-selection','grain')
    assert page.input_value('[data-param=seed]')=='311'
    assert expected==page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.tap('#sg-close')
    page.select_option('#uv-channel','normalMap')
    assert image()==normal
    # Store a complete document and a typed custom operation, then open an
    # independent instance. Changing its seed must leave the template intact.
    edit()
    page.select_option('#sg-channel','map')
    ready()
    page.select_option('#sg-selection','tone')
    page.tap('#sg-library')
    page.fill('#sg-name','Walnut')
    page.tap('#sg-save')
    page.fill('#sg-name','Veins')
    page.tap('#sg-group')
    page.select_option('#sg-shelf','Veins')
    page.tap('#sg-load')
    page.fill('[data-param=p0_seed]','88')
    page.press('[data-param=p0_seed]','Enter')
    page.tap('#sg-send')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=map]')
    ready()
    assert expected!=page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.tap('#sg-library')
    page.select_option('#sg-shelf','Walnut')
    page.tap('#sg-load')
    ready()
    assert expected==page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.select_option('#sg-kind','image')
    page.tap('#sg-add')
    page.tap('#sg-send')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=map]')
    ready()
    # Offset the reference with a tint so a feedback loop on reload is detectable.
    source=page.input_value('[data-link=map]')
    page.select_option('#sg-kind','tint')
    page.tap('#sg-add')
    page.select_option('[data-link=color]',source)
    page.tap('#sg-send')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=map]')
    ready()
    first_ref=page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    apply()
    assert result!=image()
    page.tap('#uv-open')
    reference=export('scultaproject')
    restore(reference)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    edit()
    assert first_ref==page.eval_on_selector('#sg-preview','c=>c.toDataURL()')
    page.tap('#sg-library')
    assert page.locator('#sg-shelf option[value=Veins]').count()==1
    page.tap('#sg-dismiss')
    page.tap('#sg-close')
    page.tap('#uv-open')
    data=glb()
    (folder/'graph.glb').write_bytes(data)
    doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
    mat=doc['materials'][0]
    assert 'TANGENT' in doc['meshes'][0]['primitives'][0]['attributes']
    assert 'normalTexture' in mat and 'baseColorTexture' in mat['pbrMetallicRoughness']
    assert 'scultaPaint' not in str(doc) and not errors
    print('PASS graph touch, history, save/reload and GLB',flush=True)
    b.close()
s.shutdown()
