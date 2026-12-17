"""Exercise the original-character workflow in a phone-sized Chromium viewport."""
import base64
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
