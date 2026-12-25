"""Round 2: parameter curves, animation file save/load and channel owners by touch."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
import struct
from threading import Thread
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(16000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')

        data = base64.b64encode((Path(__file__).parent/'fixtures/gap6-hinge.bvh').read_bytes()).decode()
        def respond(d):
            if d.type=='prompt': d.accept(d.default_value)
            else: d.accept()
        page.on('dialog',respond)
        page.evaluate("b=>window.onNativeImport('hinge.bvh','',b)",data)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('BVH')
        page.select_option('#workspace','animate')
        page.tap('#clip-graph > summary')
        page.locator('.graph-scroll').scroll_into_view_if_needed()
        status=page.locator('#clip-graph output')
        expect(status).to_contain_text('channels')
        def set_field(name,value):
            box=page.locator(f'#clip-graph [data-field="{name}"]')
            box.fill(value); box.blur()

        # A parameter that changes over time drives the blend weight.
        page.tap('#clip-graph summary:has-text("Graph parameters")')
        page.locator('[data-field=new-param]').fill('w')
        page.tap('[data-act=add-param]')
        page.tap('[data-node=m]')
        set_field('weight','w')
        expect(status).to_contain_text('channels')
        set_field('curve-w','0:0, 1:1')
        expect(page.locator('[data-field="curve-w"]')).to_have_value('0:0, 1:1')
        expect(status).to_contain_text('channels')
        set_field('curve-w','0:0, 1:2')
        expect(status).to_contain_text('Weight must be between zero and one')
        page.tap('[data-do=undo]')
        expect(status).to_contain_text('channels')
        set_field('curve-w','nonsense')
        expect(status).to_contain_text('Write keys as seconds:value')
        # Animation file: face, object and bone keys, saved, edited, loaded and undone.
        page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}')
        page.tap('#reset-button')
        page.fill('#code-editor','block = box(2,2,2)')
        page.tap('#run-button')
        page.wait_for_selector('#run-button:enabled')
        page.locator('.scene-item').last.tap()
        page.tap('[data-view=front]')
        def face(op): page.tap('[data-face='+op+']')
        page.select_option('#rig-kind','human')
        page.tap('#rig-auto')
        page.tap('#facial summary')
        page.select_option('#face-preset','custom')
        page.fill('#face-name','Smile')
        face('add'); page.fill('#face-strength','150'); face('edit'); face('zero'); face('key')
        page.tap('#rig-keyframe'); page.tap('#animation-keyframe')
        page.fill('#animation-time','2'); page.fill('#face-weight','100'); face('key')
        page.fill('#rig-rotate-z','30'); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe'); page.tap('#animation-keyframe')
        def take():
            page.wait_for_function('()=>!!window.bytes')
            raw=page.evaluate('window.bytes'); page.evaluate('window.bytes=null'); return raw
        def save_file():
            page.tap('[data-file=save]')
            return json.loads(base64.b64decode(take()))
        def at_one():
            page.fill('#animation-time','1'); return page.input_value('#face-weight')
        page.tap('#animation-file > summary')
        first=save_file()
        assert first['format']=='sculta-animation' and first['morphTracks'][0]['morphId']=='Smile',first
        assert first['boneTracks'] and first['animationTracks']
        assert at_one()=='50'
        page.fill('#animation-time','2'); page.fill('#face-weight','0'); face('key')
        assert at_one()=='0'
        file={'name':'a.json','mimeType':'application/json','buffer':json.dumps(first).encode()}
        out=page.locator('#animation-file output')
        page.set_input_files('#animation-file input',file)
        expect(out).to_contain_text('Loaded')
        assert at_one()=='50'
        assert save_file()==first,'round trip changed the document'
        page.tap('[data-file=undo]')
        expect(out).to_contain_text('undone')
        assert at_one()=='0'
        page.set_input_files('#animation-file input',{**file,'buffer':b'{"format":"other"}'})
        expect(out).to_contain_text('Unsupported')
        # Loaded keys persist in the project across a reopen.
        page.set_input_files('#animation-file input',file)
        expect(out).to_contain_text('Loaded')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button')
        project=take()
        page.tap('#reset-button')
        page.evaluate("b=>window.onNativeImport('test.scultaproject','',b)",project)
        expect(page.locator('#face-clip option')).to_have_count(1)
        if not page.locator('#animation-file').evaluate('n=>n.open'): page.tap('#animation-file > summary')
        assert save_file()==first,'reopened project lost keys'

        # Keys that override an imported clip are listed by name.
        page.tap('#reset-button')
        page.evaluate("b=>window.onNativeImport('hinge.bvh','',b)",data)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('BVH')
        page.locator('.scene-item').nth(2).tap()  # the Hinge joint itself, which the clip animates
        page.tap('#animation-keyframe')
        owners=page.locator('#animation-file [data-part=owners]')
        expect(owners).to_contain_text('Imported clip channels overridden by keys')
        expect(owners).to_contain_text('Hinge.quaternion ← object keys')
        owners.scroll_into_view_if_needed()
        page.screenshot(path='/tmp/g6-owners.png')
        assert page.evaluate('document.documentElement.scrollWidth<=390'),'page overflows sideways'
        assert not errors,errors
        print('PASS')
