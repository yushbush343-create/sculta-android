"""G6.09: drag Bezier handles on native keys and cubic spline tangents on an imported track, with real touch."""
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


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'), args=[
            '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(30000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        cdp = page.context.new_cdp_session(page)

        def drag(canvas, start, end):
            canvas.scroll_into_view_if_needed()
            r = canvas.bounding_box()
            point = lambda q: {'x': r['x'] + q[0] * r['width'], 'y': r['y'] + (1 - q[1]) * r['height']}
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [point(start)]})
            for i in (1, 2, 3, 4):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [
                    point([a + (b - a) * i / 4 for a, b in zip(start, end)])]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

        def close(locator, wanted):
            actual = [float(v) for v in locator.input_value().split()]
            assert len(actual) == len(wanted) and all(abs(a - b) <= .03 for a, b in zip(actual, wanted)), (actual, wanted)

        nla, keys = page.locator('#nla-panel'), page.locator('#nla-keys')
        status = nla.locator(':scope > div > p[role=status]')
        def undo():
            page.wait_for_timeout(1000)  # a tap right after a touch drag is swallowed by the fling
            nla.get_by_role('button', name='Undo timeline', exact=True).tap()

        def open_keys():
            for panel, summary in ((nla, '#nla-panel > summary'), (keys, '#nla-keys > summary')):
                if not panel.evaluate('el => el.open'):
                    page.tap(summary)

        # Native keyframes: add two keys, then drag both Bezier handles.
        page.select_option('#workspace', 'animate')
        page.locator('.scene-item').first.tap()
        page.tap('#animation-keyframe')
        page.fill('#animation-time', '1')
        page.tap('#animation-keyframe')
        expect(page.locator('#animation-keyframe-count')).to_contain_text('2 KEYFRAMES')
        open_keys()
        keys.get_by_role('button', name='Select all tracks').tap()
        bezier = keys.locator('canvas[aria-label^="Bézier handles"]')
        ease = keys.locator('[name=ease]')
        close(ease, [.42, 0, .58, 1])
        drag(bezier, (.42, .02), (.1, .7))
        expect(status).to_contain_text('Bézier handles applied')
        close(ease, [.1, .7, .58, 1])
        drag(bezier, (.58, .98), (.9, .3))
        close(ease, [.1, .7, .9, .3])
        undo()
        close(ease, [.1, .7, .58, 1])
        undo()
        close(ease, [.42, 0, .58, 1])

        # An imported glTF CUBICSPLINE track: drag incoming and outgoing tangents at the middle key.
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
        page.evaluate("b=>window.onNativeImport('Cubic-motion.glb','',b)", glb)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('Cubic motion')
        page.select_option('#workspace', 'animate')
        open_keys()
        keys.locator('[name=from]').fill('1')
        keys.locator('[name=from]').blur()
        keys.get_by_role('button', name='Select all tracks').tap()
        tangent = keys.locator('canvas[aria-label^="Cubic tangents"]')
        slopes = keys.locator('[name=slopes]')
        close(slopes, [0, 0])
        drag(tangent, (.8, .5), (.8, .85))
        expect(status).to_contain_text('Cubic tangents applied')
        close(slopes, [0, 1])
        drag(tangent, (.2, .5), (.2, .15))
        close(slopes, [1, 1])
        undo()
        close(slopes, [0, 1])
        nla.get_by_role('button', name='Redo timeline', exact=True).tap()
        close(slopes, [1, 1])

        # The exported GLB stays CUBICSPLINE and holds the dragged slopes at key 1, component X.
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        page.select_option('#export-format', 'glb')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes', timeout=60000)
        raw = base64.b64decode(page.evaluate('window.bytes'))
        size = struct.unpack_from('<I', raw, 12)[0]
        doc = json.loads(raw[20:20 + size])
        sampler = doc['animations'][0]['samplers'][0]
        assert sampler['interpolation'] == 'CUBICSPLINE', sampler
        accessor = doc['accessors'][sampler['output']]
        view = doc['bufferViews'][accessor['bufferView']]
        data = struct.unpack_from('<27f', raw, 28 + size + view.get('byteOffset', 0) + accessor.get('byteOffset', 0))
        found = {i: round(v, 2) for i, v in enumerate(data) if v}
        assert found == {9: 1.0, 15: 1.0}, found
        assert not errors, errors
        print('PASS: Bezier handle drag, cubic tangent drag, undo, redo and CUBICSPLINE GLB export')
        browser.close()
finally:
    server.shutdown()
