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
    page.tap('#facial summary')
    def act(op):
        page.tap('[data-face='+op+']')
        print(op,page.inner_text('#face-status'),page.inner_text('#toast'))
    page.select_option('#face-preset','custom')
    page.fill('#face-name','Smile')
    act('add')
    page.fill('#face-strength','150')
    act('edit')
    act('zero')
    act('key')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','2')
    page.fill('#face-weight','100')
    act('key')
    page.fill('#rig-rotate-z','30')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','1')
    assert page.input_value('#face-weight')=='50'
    act('copy')
    page.fill('#face-title','Repeat')
    act('paste')
    assert page.input_value('#face-clip')=='1'
    page.select_option('#face-blend','step')
    assert page.input_value('#face-weight')=='0'
    page.tap('#animation-play')
    page.wait_for_timeout(300)
    page.tap('#animation-stop')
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
    page.select_option('#export-format','fbx')
    assert 'Static FBX cannot' in page.inner_text('#export-report')
    page.select_option('#export-format','roblox')
    assert 'Studio expects one animation' in page.inner_text('#export-report')
    page.select_option('#studio-clip','Repeat')
    single=base64.b64decode(export('roblox'))
    doc=json.loads(single[20:20+struct.unpack_from('<I',single,12)[0]])
    assert [a['name'] for a in doc['animations']]==['Repeat']
    encoded=export('scultaproject')
    page.tap('#reset-button')
    page.evaluate("async bytes=>await window.onNativeImport('test.scultaproject','',bytes)",encoded)
    scene.last.tap()
    print('opened',page.inner_text('#toast'))
    assert page.locator('#face-clip option').count()==2
    page.select_option('#face-clip','0')
    page.fill('#animation-time','1')
    assert page.input_value('#face-weight')=='50'
    for raw in [glb,base64.b64decode(export('glb'))]:
        doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
        assert len(doc['animations'])==2
        assert doc['meshes'][0]['extras']['targetNames']==['Smile']
        for clip in doc['animations']:
            assert {'rotation','weights'}<={c['target']['path'] for c in clip['channels']}
    assert not errors
    print('PASS')
