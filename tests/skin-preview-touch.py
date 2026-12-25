"""Compare actual GPU skin shading, keep PBR export unchanged, and reopen the setting."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
from shutil import which
from threading import Thread

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.on('dialog',lambda dialog:dialog.accept())
        page.set_default_timeout(20000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda msg: errors.append(msg.text) if 'Shader Error' in msg.text or 'VALIDATE_STATUS' in msg.text else None)
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.tap('#original-appearance > summary')
        page.select_option('#original-skin','tan')
        page.tap('#original-hair-panel > summary')
        page.select_option('#original-hair','')
        page.fill('#original-hair-length','6')
        page.fill('#original-hair-curl','75')
        page.once('dialog', lambda dialog: dialog.accept())
        page.tap('#original-create')
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES')
        page.select_option('#workspace', 'render')
        page.tap('[data-view=front]')
        page.tap('#studio > summary')
        page.select_option('#studio-preset','warm')
        page.select_option('#studio-size','512')
        page.fill('#studio-rim','0.7')
        page.fill('#studio-fill','0.25')
        page.evaluate("window.NativeBridge={saveExport:(name,mime,bytes)=>{window.scultaBytes=bytes;}}")
        def saved(action):
            page.evaluate('window.scultaBytes=null')
            action()
            page.wait_for_function('()=>!!window.scultaBytes')
            return base64.b64decode(page.evaluate('window.scultaBytes'))
        def render(strength):
            page.fill('#studio-skin',str(strength))
            return saved(lambda: page.tap('#render-still'))
        def export(fmt):
            page.select_option('#export-format',fmt)
            return saved(lambda: page.tap('#export-button'))
        # Save/reopen with a close three-quarter portrait camera. Both PNGs use it.
        portrait = json.loads(export('scultaproject'))
        portrait['workspace']['target'] = [0, 1.625, 0]
        portrait['workspace']['position'] = [.25, 1.672, .48]
        encoded = base64.b64encode(json.dumps(portrait).encode()).decode()
        page.evaluate("b=>window.onNativeImport('Skin-portrait.scultaproject','',b)", encoded)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        a = render(0)
        plain_glb = export('glb')
        b = render(1)
        tinted_glb = export('glb')

        def base_color(raw):
            size = int.from_bytes(raw[12:16], 'little')
            doc = json.loads(raw[20:20+size])
            assert not any('SCULTA' in attr for mesh in doc['meshes'] for primitive in mesh['primitives']
                           for attr in primitive['attributes']), 'Preview lighting leaked into exported vertices'
            pbr = next(material for material in doc['materials'] if material['name']=='Skin')['pbrMetallicRoughness']
            # The tone lives in the color map; glTF leaves a white factor out.
            picture = doc['bufferViews'][doc['images'][doc['textures'][pbr['baseColorTexture']['index']]['source']]['bufferView']]
            start = 28+size+picture.get('byteOffset',0)
            return pbr.get('baseColorFactor',[1,1,1,1]), raw[start:start+picture['byteLength']]

        assert base_color(plain_glb)==base_color(tinted_glb)
        with Image.open(BytesIO(a)) as ia, Image.open(BytesIO(b)) as ib:
            magnitude = ImageChops.difference(ia.convert('RGB'),ib.convert('RGB')).convert('L')
            assert sum(magnitude.histogram()[3:]) > 200, 'Skin setting did not visibly affect the render'
        data = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Skin-study.scultaproject','',b)",base64.b64encode(data).decode())
        expect(page.locator('#toast')).to_contain_text('Opened project')
        expect(page.locator('#studio-skin')).to_have_value('1')
        c = render(1)
        with Image.open(BytesIO(b)) as before, Image.open(BytesIO(c)) as after:
            drift = ImageChops.difference(before.convert('RGB'),after.convert('RGB')).convert('L')
            assert sum(drift.histogram()[3:]) < 50, 'Reopen changed saved skin shading'
        assert not errors, errors
        if path := os.getenv('SCULTA_SKIN_PREVIEW'):
            layout = browser.new_page(viewport={'width':780,'height':550})
            def pic(data):
                return 'data:image/png;base64,' + base64.b64encode(data).decode()
            layout.set_content(f'''<style>
              *{{box-sizing:border-box}}body{{margin:0;background:#101b20;color:#f2f7f4;font:15px system-ui;padding:24px}}
              h1{{margin:0;font-size:25px;letter-spacing:-.45px}}p{{margin:6px 0 18px;color:#afc3b9}}
              main{{display:flex;gap:14px}}figure{{margin:0;flex:1;overflow:hidden;border:1px solid #365049;border-radius:10px}}
              img{{display:block;width:100%;height:364px;object-fit:contain;background:#291e19}}
              figcaption{{padding:10px 12px;font-weight:650}}small{{display:block;margin-top:13px;color:#afc3b9}}
              </style><h1>Sculta · Thickness-aware skin lighting</h1><p>Same character, camera, and warm studio lights.</p>
              <main><figure><img src="{pic(a)}"><figcaption>0% diffusion</figcaption></figure>
              <figure><img src="{pic(b)}"><figcaption>100% depth preview</figcaption></figure></main>
              <small>Actual Sculta Studio frames · effect depends on measured rest-shape thickness</small>''')
            layout.screenshot(path=path)
        print('PASS: skin diffusion changes real pixels, preserves standard GLB materials, and reopens at the saved setting')
