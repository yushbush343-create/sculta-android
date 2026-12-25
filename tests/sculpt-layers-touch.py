"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import os
import struct
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json,base64
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','ball = sphere(2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.locator('.scene-item').last.tap()
    page.select_option('#workspace','sculpt')
    page.tap('#sculpt-mode-toggle')
    page.tap('#layer-add',timeout=3000)
    page.select_option('#sculpt-brush','rotate')
    page.select_option('#sculpt-alpha','stamp')
    page.tap('#stamp-map')
    pixels="()=>document.querySelector('#stamp-map').getContext('2d').getImageData(0,0,32,32).data.some(Boolean)"
    assert page.evaluate(pixels)
    page.select_option('#sculpt-pressure','smooth')
    page.tap('#brush-save')
    page.tap('#stamp-clear')
    page.select_option('#sculpt-pressure','linear')
    page.tap('#brush-load')
    assert page.input_value('#sculpt-pressure')=='smooth' and page.evaluate(pixels)
    page.tap('#stamp-clear')
    assert not page.evaluate(pixels)
    pad=page.locator('#stamp-map')
    pad.evaluate('e=>e.scrollIntoView({block:"center"})')
    box=pad.bounding_box()
    page.mouse.move(box['x']+75,box['y']+75)
    page.mouse.down()
    assert page.evaluate(pixels)
    pad.dispatch_event('pointercancel',{'pointerId':1})
    page.mouse.up()
    assert not page.evaluate(pixels), 'cancelled stamp must restore the pad'
    page.select_option('#sculpt-alpha','soft')
    page.select_option('#sculpt-pressure','firm')
    page.fill('#sculpt-spacing','0.25')
    def dab():
        c=page.locator('#viewport-canvas')
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(350)
        box=c.bounding_box()
        page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2)
    def project():
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.data')
        return page.evaluate('window.data')
    def payload(encoded):
        doc=json.loads(base64.b64decode(encoded))
        raw=base64.b64decode(doc['sceneSnapshot']['data'])
        split=20+int.from_bytes(raw[12:16],'little')
        scene=json.loads(raw[20:split])
        return doc,scene,raw[split:]
    def extract_layers(scene):
        return next(n['extras']['scultaLayers'] for n in scene['nodes'] if 'scultaLayers' in n.get('extras',{}))
    def unpack_layers(saved):
        version=saved.pop('version',None)
        if version in (2,3):
            def floats(value):
                raw=base64.b64decode(value)
                return list(struct.unpack('<'+'f'*(len(raw)//4),raw))
            saved['base']=floats(saved['base'])
            for item in saved['items']:
                delta=item['delta']
                if version==3 and isinstance(delta,dict):
                    values=[0.0]*len(saved['base'])
                    last=-1
                    for slot,value in struct.iter_unpack('<If',base64.b64decode(delta['sparse'],validate=True)):
                        assert last<slot<len(values)
                        values[slot]=value
                        last=slot
                    item['delta']=values
                else:
                    item['delta']=floats(delta)
                assert len(item['delta'])==len(saved['base'])
        return saved
    def layers(encoded):
        return unpack_layers(extract_layers(payload(encoded)[1]))
    def legacy_project(encoded):
        doc,scene,tail=payload(encoded)
        unpack_layers(extract_layers(scene))
        header=json.dumps(scene,separators=(',',':')).encode()
        header+=b' '*((-len(header))%4)
        raw=struct.pack('<IIIII',0x46546C67,2,20+len(header)+len(tail),len(header),0x4E4F534A)+header+tail
        doc['sceneSnapshot']['data']=base64.b64encode(raw).decode()
        return base64.b64encode(json.dumps(doc,separators=(',',':')).encode()).decode()
    page.tap('#sculpt-mask-invert')
    dab()
    assert not any(layers(project())['items'][0]['delta'])
    page.tap('#sculpt-mask-clear')
    dab()
    drawn=layers(project())
    assert any(drawn['items'][0]['delta'])
    page.tap('#undo-button')
    assert not any(layers(project())['items'][0]['delta'])
    page.tap('#redo-button')
    assert layers(project())==drawn
    page.tap('#layer-add')
    page.select_option('#layer-index','0')
    page.fill('#layer-opacity','0.5')
    page.locator('#layer-opacity').dispatch_event('change')
    saved=project()
    assert layers(saved)['items'][0]['opacity']==.5
    page.evaluate('window.data=null')
    page.select_option('#export-format','glb')
    page.tap('#export-button')
    page.wait_for_function('()=>!!window.data')
    glb=base64.b64decode(page.evaluate('window.data'))
    assert b'scultaLayers' not in glb
    import sys
    if len(sys.argv)>1: Path(sys.argv[1]).write_bytes(glb)
    page.tap('#layer-bake')
    assert page.inner_text('#layer-count')=='0 / 8'
    page.tap('#undo-button')
    assert layers(project())==layers(saved)
    page.tap('#redo-button')
    assert page.inner_text('#layer-count')=='0 / 8'
    page.tap('#reset-button')
    page.evaluate("b=>window.onNativeImport('layers.scultaproject','',b)",saved)
    assert layers(project())==layers(saved)
    page.evaluate("b=>window.onNativeImport('legacy-layers.scultaproject','',b)",legacy_project(saved))
    assert layers(project())==layers(saved),'Legacy array snapshots must reopen exactly.'
    page.tap('#sculpt-mode-toggle')
    page.tap('#layer-remove')
    assert len(layers(project())['items'])==1
    assert not errors
    print('PASS masked and unmasked rotation, layer undo, redo, mixing, baking, project and deletion')
