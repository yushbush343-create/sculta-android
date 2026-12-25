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
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.evaluate("document.querySelector('#toast').hidden=true")  # the message sits over the model and would show in the picture checks
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    scene=page.locator('.scene-item')
    print('initial',scene.all_inner_texts())
    page.evaluate('window.NativeBridge={saveExport:(name,mime,bytes)=>{window.snapshot=bytes}}')
    import base64
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    scene.last.tap()
    page.tap('[data-view=front]')
    import json,struct
    page.select_option('#rig-kind','human')
    page.tap('#rig-auto')
    print(page.inner_text('#toast'))
    page.tap('#character summary')
    def act(name):
        page.tap('[data-joint='+name+']')
        print(name,page.inner_text('#joint-info'),page.inner_text('#toast'))
    page.select_option('#rig-bone','elbow.L')
    page.fill('#joint-limit','35')
    page.fill('#joint-name','Left elbow')
    act('edit')
    page.fill('#joint-name','Finger')
    page.fill('#joint-x','0.1')
    act('add')
    assert page.locator('#rig-bone option').count()==19
    page.fill('#joint-radius','150')
    act('paint')
    canvas=page.locator('#viewport-canvas')
    def screen():
        page.wait_for_timeout(250)
        return canvas.screenshot()
    before=screen()
    canvas.tap()
    painted=screen()
    assert before!=painted
    print(page.inner_text('#joint-info'))
    act('undo')
    assert screen()==before
    act('redo')
    assert screen()==painted
    act('mirror')
    act('paint')
    act('inspect')
    page.fill('#rig-rotate-z','80')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    def export(fmt):
        page.select_option('#export-format',fmt)
        page.evaluate('window.snapshot=null')
        page.tap('#export-button')
        for _ in range(100):
            if page.evaluate('!!window.snapshot'):
                return page.evaluate('window.snapshot')
            page.wait_for_timeout(100)
        raise AssertionError(page.inner_text('#toast'))
    glb=base64.b64decode(export('glb'))
    encoded=export('scultaproject')
    # Valid project metadata can still refer to a different scene.
    broken=json.loads(base64.b64decode(encoded))
    broken['name']='Wrong skeleton'
    broken['rigs'][0]['meshObjectId']='missing-mesh'
    damaged=base64.b64encode(json.dumps(broken).encode()).decode()
    original=page.input_value('#project-name')
    page.evaluate("data=>window.onNativeImport('bad.scultaproject','',data)",damaged)
    assert page.input_value('#project-name')==original, page.inner_text('#toast')
    assert page.locator('#rig-bone option').count()==19
    assert 'rig' in page.inner_text('#toast').lower()
    page.tap('#reset-button')
    page.evaluate("async bytes=>await window.onNativeImport('test.scultaproject','',bytes)",encoded)
    scene.last.tap()
    print('restored',page.inner_text('#toast'),page.inner_text('#rigging-status'))
    assert page.locator('#rig-bone option').count()==19
    page.select_option('#rig-bone','elbow.L')
    assert page.input_value('#joint-limit')=='35'
    restored=base64.b64decode(export('glb'))
    def attrs(blob):
        length=struct.unpack_from('<I',blob,12)[0]
        doc=json.loads(blob[20:20+length])
        prim=doc['meshes'][0]['primitives'][0]
        def data(i):
            acc=doc['accessors'][i]
            buf=doc['bufferViews'][acc['bufferView']]
            offset=28+length+buf.get('byteOffset',0)
            return blob[offset:offset+buf['byteLength']]
        return [data(prim['attributes'][k]) for k in ['JOINTS_0','WEIGHTS_0']]+[data(doc['skins'][0]['inverseBindMatrices'])]
    assert attrs(restored)==attrs(glb)
    act('unbind')
    act('unbind')
    page.wait_for_selector('#rig-auto:enabled')
    assert page.is_enabled('#rig-auto')
    page.select_option('#rig-kind','quad')
    page.tap('#rig-auto')
    assert page.locator('#rig-bone option').count()==20
    assert not errors
    print('PASS')
