"""Edit a real glTF CUBICSPLINE track with touch, then check its exported bytes."""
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
        glb = page.evaluate('''async () => {
          await (await import('./js/human.mjs')).loadHuman();
          const { animateCharacter, createCharacter, rigCharacter } = await import('./js/character-workflow.mjs');
          const { buildCharacterExport } = await import('./js/character-workflow-export.mjs');
          const { VectorKeyframeTrack, AnimationClip } = await import('./vendor/three/build/three.module.js');
          const { GLTFExporter } = await import('./vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const { root } = buildCharacterExport(animateCharacter(rigCharacter(createCharacter({ name:'Motion study' }))));
          const track = new VectorKeyframeTrack(root.uuid+'.position', [0, 1, 2], new Float32Array(27));
          track.createInterpolant = function(){};
          track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline = true;
          const clip = new AnimationClip('Cubic motion', 2, [track]);
          const bytes = new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]}));
          let binary = '';
          for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
          return btoa(binary);
        }''')
        page.once('dialog', lambda dialog: dialog.accept())
        page.evaluate("b=>window.onNativeImport('Cubic-motion.glb','',b)", glb)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('Cubic motion')
        page.select_option('#workspace', 'animate')
        page.tap('#motion-panel > summary')
        status = page.locator('#motion-status')
        expect(page.locator('#motion-cubic-fields')).to_be_visible()
        page.select_option('#motion-key', '1')
        page.fill('#motion-tangent-in', '-2')
        page.fill('#motion-tangent-out', '4')
        page.tap('[data-motion=tangents]')
        expect(status).to_contain_text('Cubic tangents updated')
        expect(page.locator('#motion-range')).to_contain_text('0.000 to 0.593')
        page.tap('[data-motion=undo]')
        expect(page.locator('#motion-range')).to_contain_text('0.000 to 0.000')
        page.select_option('#motion-key', '1')
        page.fill('#motion-tangent-in', '-2')
        page.fill('#motion-tangent-out', '4')
        # Check that invalid values leave the existing spline untouched.
        page.fill('#motion-tangent-out', '1e50')
        page.tap('[data-motion=tangents]')
        expect(status).to_contain_text('Enter finite')
        page.fill('#motion-tangent-out', '4')
        page.tap('[data-motion=tangents]')
        expect(status).to_contain_text('Key time and value are unchanged')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        def export(fmt):
            page.evaluate('window.bytes=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.bytes')
            return page.evaluate('window.bytes')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Cubic-motion.scultaproject','',b)", saved)
        expect(page.locator('#imported-clip')).to_contain_text('Cubic motion')
        page.select_option('#motion-key', '1')
        expect(page.locator('#motion-tangent-in')).to_have_value('-2')
        expect(page.locator('#motion-tangent-out')).to_have_value('4')
        raw = base64.b64decode(export('glb'))
        size = struct.unpack_from('<I',raw,12)[0]
        doc = json.loads(raw[20:20+size])
        sampler = doc['animations'][0]['samplers'][0]
        assert sampler['interpolation'] == 'CUBICSPLINE'
        accessor = doc['accessors'][sampler['output']]
        view = doc['bufferViews'][accessor['bufferView']]
        data = struct.unpack_from('<27f',raw,28+size+view.get('byteOffset',0)+accessor.get('byteOffset',0))
        assert {i:v for i,v in enumerate(data) if v} == {9:-2,15:4}
        if screenshot := os.getenv('SCULTA_CURVE_SCREENSHOT'):
            expect(page.locator('#toast')).to_have_class('toast', timeout=6000)
            page.select_option('#motion-key','1')
            page.locator('#motion-curve').scroll_into_view_if_needed()
            page.evaluate('''() => {
              const curve=document.querySelector('#motion-curve');
              curve.scrollIntoView({block:'start'});
              window.scrollBy(0,-249);
            }''')
            page.screenshot(path=screenshot)
        assert not errors, errors
        print('PASS: editor, invalid slope, undo, reopen, and exact cubic GLB data')
