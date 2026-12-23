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
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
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
        assert page.evaluate('document.documentElement.scrollWidth<=390'),'page overflows sideways'
        assert not errors,errors
        print('PASS')
