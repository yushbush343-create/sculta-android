"""Verify fitted face animation survives a touch project round trip and animated GLB / FBX export."""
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
        page.tap('#original-appearance > summary')
        tints = os.getenv('SCULTA_SKIN_TINTS')
        if tints:
            page.tap('#original-region-tints summary')
            for key, value in [('lip','#00ffff'),('palm','#ff00ff'),('sole','#ffff00')]:
                field = page.locator('#original-'+key+'-tint')
                field.fill(value)
                field.dispatch_event('change')
            page.tap('#original-region-tints summary')
        controls = [('Eye spacing','-100'),('Eye size','100'),('Nose length','100'),
                    ('Nose width','-100'),('Cheek fullness','100')]
        legacy = os.getenv('SCULTA_LEGACY_PROJECT')
        jaw_fit = os.getenv('SCULTA_JAW_FIT')
        if jaw_fit:
            controls = [('Jaw width','60'),('Brow height','100')]
        elif legacy or os.getenv('SCULTA_LEGACY_LIPS'):
            controls.append(('Chin length','100'))
        elif os.getenv('SCULTA_CONNECTED_LIPS'):
            controls = []
        for label, value in controls:
            page.locator('#original-face-controls label').filter(has_text=label).locator('input').fill(value)
        page.tap('#original-appearance > summary')
        page.on("dialog", lambda dialog: dialog.accept())
        atlas = os.getenv('SCULTA_SKIN_GLB')
        if atlas:
            page.locator('#original-atlas').check()
        page.tap('#original-create')
        if jaw_fit:
            expect(page.locator('#toast')).to_contain_text('Vertical facial movement limited')
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES', timeout=12000)
        page.tap('#original-character summary')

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

        if legacy:
            page.evaluate("async bytes => window.onNativeImport('Legacy.scultaproject','',bytes)",
                          base64.b64encode(Path(legacy).read_bytes()).decode())
            expect(page.locator('#toast')).to_contain_text('Opened project')
        page.tap('#facial > summary')
        page.tap('#acting > summary')
        expect(page.locator('#acting-status')).to_contain_text('Landmarks available')
        await_view = '''async () => {
          const {ScultaViewport}=await import('/js/viewport.mjs');
          const original=ScultaViewport.prototype.applyAnimationPose;
          ScultaViewport.prototype.applyAnimationPose=function(time) {
            window.testView=this;
            return original.call(this,time);
          };
        }'''
        page.evaluate(await_view)
        page.fill('#animation-time','0.1')
        page.fill('#animation-time','0')
        page.tap('#acting-focus')
        page.tap('#acting-pick')
        canvas=page.locator('#viewport-canvas')
        canvas.scroll_into_view_if_needed()
        points=page.evaluate('''async () => {
          const {Vector3}=await import('/vendor/three/build/three.module.js');
          const {selectedObject:body,camera,canvas}=window.testView;
          camera.updateMatrixWorld(true);
          return ['left','right','mouth'].map(key=>{
            const p=body.localToWorld(new Vector3(...body.userData.scultaLandmarks[key])).project(camera);
            const r=canvas.getBoundingClientRect();
            return {x:(1+p.x)*r.width/2,y:(1-p.y)*r.height/2};
          });
        }''')
        for point,hint in zip(points,['screen-right eye','mouth center','Three landmarks set']):
            canvas.tap(position=point)
            expect(page.locator('#acting-status')).to_contain_text(hint)
        page.tap('#acting-fit')
        expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
        page.fill('#animation-time', '0')
        page.tap('[data-face=key]')
        page.fill('#animation-time', '0.5')
        page.fill('#acting-weight-0', '100')
        page.fill('#acting-weight-5', '60')
        page.tap('[data-face=key]')
        expect(page.locator('#face-status')).to_contain_text('2 facial keys')
        face_project = export('scultaproject')
        page.evaluate("async bytes => window.onNativeImport('Expressions.scultaproject','',bytes)", face_project)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        if tints:
            for panel in ('original-character','original-appearance','original-region-tints'):
                if not page.locator('#'+panel).evaluate('e=>e.open'):
                    page.tap('#'+panel+' > summary')
            page.fill('#original-lip-tint','#ffffff')
            page.tap('#original-recall')
            expect(page.locator('#original-lip-tint')).to_have_value('#00ffff')
            page.tap('#original-undo')
            expect(page.locator('#original-lip-tint')).to_have_value('#ffffff')
            page.tap('#original-redo')
            expect(page.locator('#original-lip-tint')).to_have_value('#00ffff')
            page.tap('#original-character summary')
        glb = base64.b64decode(export('glb'))
        header_size = struct.unpack_from('<I', glb, 12)[0]
        doc = json.loads(glb[20:20 + header_size])
        expression = next(a for a in doc['animations'] if a['name'] == 'Expression')
        weights = {doc['nodes'][c['target']['node']]['name'] for c in expression['channels'] if c['target']['path'] == 'weights'}
        assert {'Body', 'Sclera', 'Iris', 'Pupil', 'Cornea', 'Mouth', 'Teeth'} <= weights, weights
        body = next(n for n in doc['nodes'] if n.get('name') == 'Body')
        if atlas:
            primitive = doc['meshes'][body['mesh']]['primitives'][0]
            attrs = primitive['attributes']
            count = doc['accessors'][attrs['POSITION']]['count']
            for key in ('TEXCOORD_0', 'WEIGHTS_0', 'JOINTS_0'):
                assert doc['accessors'][attrs[key]]['count'] == count
            for target in primitive['targets']:
                assert doc['accessors'][target['POSITION']]['count'] == count
            assert page.evaluate('''() => {
                const g=window.testView.modelRoot.getObjectByName('Body').geometry;
                return g.attributes.uv ? Infinity : g.attributes.position.count;
            }''') < count
            Path(atlas).write_bytes(glb)
        if not legacy:
            assert 'COLOR_0' in doc['meshes'][body['mesh']]['primitives'][0]['attributes']
            assert 'Lips' not in weights
            assert tuple(map(len, body['extras']['scultaLandmarks']['eyeRims'])) == (22, 22)
            names = doc['meshes'][body['mesh']].get('extras', {}).get('targetNames', [])
            # Phase 3 bend shapes: 8 directions x 3 angles per elbow and knee.
            bends = {f'Joint_bend_{j}_{k}_{a}' for j in ('elbow.L', 'elbow.R', 'knee.L', 'knee.R') for k in range(8) for a in (60, 105, 150)}
            assert bends <= set(names), sorted(bends - set(names))[:4]
            primitive = doc['meshes'][body['mesh']]['primitives'][0]
            targets, count = primitive['targets'], doc['accessors'][primitive['attributes']['POSITION']]['count']
            sparse = [doc['accessors'][t['POSITION']].get('sparse') for n, t in zip(names, targets) if n in bends]
            # Each bend shape moves only the skin near one joint, so it is written sparsely.
            assert all(s and s['count'] < count // 3 for s in sparse), [s and s['count'] for s in sparse][:4]
        else:
            assert 'Lips' in weights
        fbx = base64.b64decode(export('binaryfbx'))
        assert fbx.startswith(b'Kaydara FBX Binary')
        assert b'BlendShapeChannel' in fbx and b'd|DeformPercent' in fbx
        if file := os.environ.get('SCULTA_TEST_FACE_FBX'):
            Path(file).write_bytes(fbx)

        if pic := os.getenv('SCULTA_FACE_SCREENSHOT'):
            page.fill('#animation-time', '0.5')
            expect(page.locator('#toast')).to_have_class('toast', timeout=6000)
            page.locator('#viewport').screenshot(path=pic)

        print('PASS: touch face motion survives project reopen, GLB channels and animated binary FBX')
        assert not errors, errors
finally:
    server.shutdown()
