"""BVH import, clip cleanup and graph authoring through the mobile interface."""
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
        page.tap('#clip-graph [data-box=clean] summary')
        page.select_option('[data-clean=root]',index=1)
        page.tap('[data-do=clean]')
        expect(status).to_contain_text('Created')
        page.tap('[data-node=b]')
        page.select_option('[data-field=clip]','1')
        page.tap('[data-node=m]')
        def weight(n):
            page.fill('[data-field=weight]',str(n))
            page.locator('[data-field=weight]').blur()
        weight(.25)
        page.tap('[data-do=undo]')
        expect(page.locator('[data-field=weight]')).to_have_value('0.5')
        page.tap('[data-do=redo]')
        expect(page.locator('[data-field=weight]')).to_have_value('0.25')
        page.select_option('[data-field=type]','machine')
        expect(status).to_contain_text('channels')
        page.fill('[data-field=stop]','0.01')
        page.locator('[data-field=stop]').blur()
        expect(status).to_contain_text('Return time')
        page.tap('[data-do=undo]')
        page.tap('[data-do=undo]')
        expect(page.locator('[data-field=weight]')).to_have_value('0.25')
        page.tap('[data-do=bake]')
        expect(status).to_contain_text('Baked')
        expect(page.locator('#imported-clip')).to_contain_text('Sequence: Mix')
        page.locator("#clip-graph summary").first.evaluate("n=>n.scrollIntoView()")
        page.screenshot(path='/tmp/g6-editor.png')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        def export(fmt):
            page.evaluate('window.bytes=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.bytes')
            return page.evaluate('window.bytes')
        saved = export('scultaproject')
        Path('/tmp/hinge.scultaproject').write_bytes(base64.b64decode(saved))
        page.evaluate("b=>window.onNativeImport('Hinge.scultaproject','',b)", saved)

        if page.locator('#clip-graph').evaluate('n=>n.open'): page.tap('#clip-graph > summary')
        page.tap('#clip-graph > summary')
        page.locator('.graph-scroll').scroll_into_view_if_needed()
        page.tap('[data-node=m]')
        expect(page.locator('[data-field=weight]')).to_have_value('0.25')
        raw=base64.b64decode(export('glb'))
        Path('/tmp/g6-hinge.glb').write_bytes(raw)
        size=struct.unpack_from('<I',raw,12)[0]
        doc=json.loads(raw[20:20+size])
        assert len(doc['animations'])==3
        for anim, xmax in zip(doc['animations'],[3,1,2.5]):
            target=next(c for c in anim['channels'] if c['target']['path']=='translation'
                        and doc['nodes'][c['target']['node']]['name']=='Base')
            output=anim['samplers'][target['sampler']]['output']
            assert abs(doc['accessors'][output]['max'][0]-xmax)<1e-6
        assert not errors,errors
        print('PASS', [a['name'] for a in doc['animations']])
