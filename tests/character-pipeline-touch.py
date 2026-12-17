"""Exercise the original-character workflow in a phone-sized Chromium viewport."""
import base64
import json
import struct
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(16000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.select_option('#original-body', 'athletic')
        page.fill('#original-height', '1.8')
        page.tap('#original-proportions summary')
        shoulder = page.locator('[data-body-proportion="shoulders"]')
        arms = page.locator('[data-body-proportion="arms"]')
        expect(shoulder).to_have_value('112')
        shoulder.fill('120')
        page.tap('#original-reset')
        expect(shoulder).to_have_value('112')
        shoulder.fill('120')
        arms.fill('92')
        expect(shoulder.locator('xpath=following-sibling::output')).to_have_text('120%')
        confirmations = []

        def confirm(dialog):
            confirmations.append(dialog.message)
            if len(confirmations) == 1:
                dialog.dismiss()
            else:
                dialog.accept()

        page.on('dialog', confirm)
        page.tap('#original-create')
        page.wait_for_selector('#original-create:enabled')
        assert len(confirmations) == 1
        assert not any('OriginalCharacter' in item for item in page.locator('.scene-item').all_inner_texts())
        page.tap('#original-create')
        expect(page.locator('#imported-clip')).to_contain_text('wave', timeout=16000)
        assert len(confirmations) == 2
        assert page.locator('#animation-play').is_enabled()
        page.tap('#animation-play')
        expect(page.locator('#animation-status')).to_have_text('PLAYING')
        page.tap('#animation-stop')
        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")

        def export(fmt):
            page.evaluate('window.saved=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            for _ in range(100):
                if data := page.evaluate('window.saved'):
                    return data
                page.wait_for_timeout(100)
            raise AssertionError(page.locator('#toast').inner_text())

        glb = base64.b64decode(export('glb'))
        header_size = struct.unpack_from('<I', glb, 12)[0]
        doc = json.loads(glb[20:20 + header_size])
        body_node = next(n for n in doc['nodes'] if n.get('name') == 'Body')
        pos = doc['accessors'][doc['meshes'][body_node['mesh']]['primitives'][0]['attributes']['POSITION']]
        assert abs(pos['max'][1] - 1.8) < .001 and abs(pos['min'][1]) < .001, pos
        expected_width = 2 * (.115 * 1.20 + .44 * .92 + .1) * 1.8
        assert abs(pos['max'][0] - pos['min'][0] - expected_width) < .002, pos
        saved = export('scultaproject')
        page.evaluate("async bytes => window.onNativeImport('Original.scultaproject','',bytes)", saved)
        expect(page.locator('#toast')).to_contain_text('Opened project', timeout=16000)
        assert 'wave' in page.locator('#imported-clip').inner_text()
        fbx = base64.b64decode(export('binaryfbx'))
        assert fbx.startswith(b'Kaydara FBX Binary')
        assert b'wave\0\x01AnimStack' in fbx
        assert b'Skin\0\x01Deformer' in fbx
        assert not errors, errors
        if file := os.environ.get('SCULTA_TEST_FBX'):
            Path(file).write_bytes(fbx)
        print('PASS: touch creation, cancel, playback, project reopen and animated FBX export')
        browser.close()
finally:
    server.shutdown()
