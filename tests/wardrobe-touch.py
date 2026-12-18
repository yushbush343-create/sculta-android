"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import expect, sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.tap('#base-studio summary')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    page.tap('#wardrobe summary')
    def act(op):
        page.tap('[data-wear='+op+']')
        print(op,page.inner_text('#wear-status'),flush=True)
    def shot(name):
        c=page.locator('#viewport-canvas')
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(450)
        return c.screenshot(path='/tmp/wear34'+name+'.png')
    def document(blob):
        return json.loads(blob[20:20+int.from_bytes(blob[12:16],'little')])
    act('fit')
    assert 'Hair cards' in page.inner_text('#wear-status')
    expect(page.locator('#wear-contact')).to_contain_text('simplified proxy')
    page.tap('[data-view=front]')
    shot('front')
    page.fill('#wear-wind','90')
    page.select_option('#wear-hair','curves')
    page.select_option('#wear-fabric','leather')
    act('fit')
    page.tap('[data-view=iso]')
    before=shot('rest')
    act('preview')
    assert shot('wind')!=before
    act('preview')
    act('reset')
    page.tap('#rig-auto')
    act('preview')
    expect(page.locator('#wear-contact')).to_contain_text('posed mesh surface',timeout=4000)
    act('reset')
    page.select_option('#rig-bone','head')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','1')
    page.fill('#rig-rotate-y','30')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','0')
    page.tap('#animation-play')
    page.wait_for_timeout(3200)
    page.tap('#animation-stop')
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('cape.scultaproject','',b)",saved)
    scene.last.tap()
    assert page.input_value('#wear-hair')=='curves'
    assert page.input_value('#wear-wind')=='90'
    assert page.input_value('#wear-fabric')=='leather'
    assert scene.count()==1
    page.fill("#animation-time","0.5")
    glb=base64.b64decode(export('glb'))
    Path('/tmp/Wear34.glb').write_bytes(glb)
    doc=document(glb)
    print([m.get('name') for m in doc['nodes']],flush=True)
    assert len(doc['meshes'])==3
    nodes={m.get("name"):m for m in doc["nodes"]}
    import math
    assert abs(nodes["Swept curves"].get("rotation",[0]*4)[1]-math.sin(math.radians(7.5)))<0.001, nodes["Swept curves"]
    assert abs(nodes["Cape"].get("rotation",[0]*4)[1])<0.001
    assert 'componentOverlay' not in str(doc) and 'scultaWardrobe' not in str(doc)
    act('remove')
    assert len(document(base64.b64decode(export('glb')))['meshes'])==1
    assert not errors,errors
    print('PASS outfit fit, playback, rig, reload, export and removal')
