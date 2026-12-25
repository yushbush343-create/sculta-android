"""The interactive importer must not replace a scene with a lossy skin."""
import base64
import json
import os
import struct
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread
from playwright.sync_api import expect, sync_playwright

def extra_skin_set(blob):
    header=struct.unpack_from('<5I',blob)
    assert header[:2]==(0x46546C67,2)
    end=20+header[3]
    doc=json.loads(blob[20:end])
    skin=next(p['attributes'] for m in doc['meshes'] for p in m['primitives'] if 'JOINTS_0' in p['attributes'])
    skin['JOINTS_1']=skin['JOINTS_0']
    skin['WEIGHTS_1']=skin['WEIGHTS_0']
    text=json.dumps(doc,separators=(',',':')).encode()
    text+=b' '*(-len(text)%4)
    return struct.pack('<5I',*header[:2],20+len(text)+len(blob)-end,len(text),header[4])+text+blob[end:]

assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=assets))
Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
            args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=browser.new_page(is_mobile=True,has_touch=True,viewport={'width':390,'height':844})
        page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(120000)
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace','animate')
        page.tap('#original-character summary')
        page.tap('#original-create')
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES',timeout=120000)
        page.tap('#original-character summary')
        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")
        page.select_option('#export-format','glb')
        page.tap('#export-button')
        for _ in range(1200):
            if page.evaluate('()=>!!window.saved'): break
            page.wait_for_timeout(100)
        assert page.evaluate('()=>!!window.saved'), 'GLB export did not complete'
        data=extra_skin_set(base64.b64decode(page.evaluate('window.saved')))
        before=page.locator('.scene-item').all_text_contents()
        before_script=page.input_value('#code-editor')
        page.evaluate("async x=>window.onNativeImport('multi-skin.glb','',x)",base64.b64encode(data).decode())
        # Preflight now rejects before storing a lossy file or altering the script.
        assert page.input_value('#code-editor')==before_script
        expect(page.locator('#toast')).to_contain_text('more than four joint weights')
        assert page.locator('.scene-item').all_text_contents()==before
        print('PASS secondary skin set reports the limit and preserves the open character')
finally:
    server.shutdown()
