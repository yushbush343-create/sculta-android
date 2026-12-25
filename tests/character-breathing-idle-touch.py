"""Verify the breathing idle selected in the original-character editor."""
import base64
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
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
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width':390,'height':844})
        page.set_default_timeout(14000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(e.message))
        page.on('dialog',lambda d:d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace','animate')
        page.tap('#original-character summary')
        page.tap('#original-rig-preview > summary')
        page.select_option('#original-motion','breathing-idle')
        page.tap('#original-create')
        expect(page.locator('.scene-item').filter(has_text='Body').first).to_be_visible()
        expect(page.locator('#imported-clip option').filter(has_text='breathing idle')).to_have_count(1)
        page.tap('#animation-play')
        expect(page.locator('#animation-status')).to_have_text('PLAYING')
        page.tap('#animation-stop')
        page.evaluate("window.NativeBridge={saveExport:(name,kind,bytes)=>{window.saved=bytes;}}")
        def export(kind):
            page.evaluate('window.saved=null')
            page.select_option('#export-format',kind)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.saved')
            return page.evaluate('window.saved')
        project=export('scultaproject')
        page.evaluate("bytes=>onNativeImport('Breathing-Idle.scultaproject','',bytes)",project)
        expect(page.locator('#imported-clip option').filter(has_text='breathing idle')).to_have_count(1)
        glb=base64.b64decode(export('glb'))
        fbx=base64.b64decode(export('binaryfbx'))
        document=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
        clip=next(animation for animation in document['animations'] if animation['name']=='breathing idle')
        assert len(document['skins'][0]['joints'])==76
        bones={document['nodes'][ch['target']['node']]['extras']['scultaBoneId'] for ch in clip['channels']}
        assert bones=={'chest','neck','head'},bones
        assert clip['channels'] and b'breathing idle' in fbx
        if path:=os.environ.get('SCULTA_IDLE_GLB'):Path(path).write_bytes(glb)
        if path:=os.environ.get('SCULTA_IDLE_FBX'):Path(path).write_bytes(fbx)
        assert not errors,errors
        print('PASS selected breathing idle plays, reopens, and exports with only three upper-body bones keyed')
        browser.close()
finally:
    server.shutdown()
