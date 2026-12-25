"""Motion capture on a rigged character: BVH binding, cleanup, round trip, save/reopen and GLB export on touch."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
Path('/tmp/mocapw').mkdir(exist_ok=True)
assets = root / 'app/src/main/assets'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(30000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        bvh = base64.b64encode((root / 'tests/fixtures/gap6-walk.bvh').read_bytes()).decode()
        # Without a rigged character the BVH still opens as a scene, and its clip can be captured as a source.
        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)", bvh)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('BVH')
        page.select_option('#workspace', 'animate')
        page.tap('#motion-studio > summary')
        page.locator('#motion-studio [data-m=capture]').tap()
        expect(page.locator('#motion-studio [data-m=status]')).to_contain_text('2 s at 30 fps')
        body = page.evaluate('''async () => {
          await (await import('./js/human.mjs')).loadHuman();
          const { createCharacter } = await import('./js/character-workflow.mjs');
          const { Mesh, MeshStandardMaterial, BufferGeometry, Float32BufferAttribute } = await import('./vendor/three/build/three.module.js');
          const { GLTFExporter } = await import('./vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const { positions, indices } = createCharacter().meshes[0];
          const geometry = new BufferGeometry();
          geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
          geometry.setIndex(Array.from(indices));
          geometry.computeVertexNormals();
          const mesh = new Mesh(geometry, new MeshStandardMaterial());
          mesh.name = 'ImportedBody';
          const bytes = new Uint8Array(await new GLTFExporter().parseAsync(mesh, {binary: true}));
          return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        }''')
        page.evaluate("b=>window.onNativeImport('body.glb','',b)", body)
        page.tap('#run-button')
        page.select_option('#workspace', 'rig')
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        page.tap('#custom-rig-preview > summary')
        page.tap('#custom-rig-start')
        page.tap('#custom-rig-bind')
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')

        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)", bvh)
        studio = page.locator('#motion-studio')
        status = studio.locator('[data-m=status]')
        expect(status).to_contain_text('2 s at 30 fps')
        expect(page.locator('#workspace')).to_have_value('animate')
        studio.locator('[data-m=scale]').fill('0.01')
        studio.locator('[data-m=scale]').blur()
        expect(status).not_to_contain_text('centimetres')
        studio.get_by_text('Bone map').tap()
        studio.locator('[data-m=map]').tap()
        expect(status).to_contain_text('Matched 17 of 17 bones')
        head = studio.locator('select[data-bone=head]')
        head.select_option('')
        expect(status).to_contain_text('Matched 16 of 17 bones')
        head.select_option('mixamorigHead')
        expect(status).to_contain_text('Matched 17 of 17 bones')
        studio.get_by_text('Cleanup').tap()
        studio.locator('[data-m=find]').tap()
        expect(status).to_contain_text('No dropouts found')
        studio.locator('[data-m=dmax]').fill('1')
        studio.locator('[data-m=fps]').fill('15')
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Resampled to 15 fps')
        studio.locator('[data-m=fps]').fill('0')
        studio.locator('[data-m=dropouts]').check()
        studio.locator('[data-m=feet]').check()
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Applied to the character')
        applied = status.inner_text()
        assert 'contacts' in applied and 'Matched 17 of 17' in applied, applied
        studio.locator('[data-m=check]').tap()
        expect(status).to_contain_text('GLB round trip')
        checked = status.inner_text()

        slider = page.locator('#animation-time')
        expect(slider).to_be_enabled()
        shots = []
        for time in ('0', '0.5'):
            slider.evaluate("(n,v)=>{n.value=v;n.dispatchEvent(new Event('input',{bubbles:true}))}", time)
            page.wait_for_timeout(300)
            shot = page.locator('canvas').first.screenshot()
            Path(f'/tmp/mocapw/pose-{time}.png').write_bytes(shot)
            shots.append(shot)
        assert shots[0] != shots[1], 'the character did not move'

        # Travel path: drag the end point by touch, apply, and see the edit in the result.
        studio.get_by_text('Travel path', exact=True).tap()
        studio.locator('[data-p=show]').tap()
        end = studio.locator('circle[data-point="4"]')
        expect(end).to_be_visible()
        end.scroll_into_view_if_needed()
        box = end.bounding_box()
        x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
        cdp = page.context.new_cdp_session(page)
        touch = lambda kind, *points: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': a, 'y': b} for a, b in points]})
        touch('touchStart', (x, y))
        for step in (1, 2, 3, 4):
            touch('touchMove', (x + 15 * step, y))
        touch('touchEnd')
        offset = float(studio.locator('[data-p=x]').input_value())
        assert offset > 0.05, offset
        expect(studio.locator('[data-p=point]')).to_have_value('4')
        studio.locator('.motion-path').screenshot(path='/tmp/mocapw/path.png')
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Travel path edited')
        line = [l for l in status.inner_text().splitlines() if l.startswith('Travel path edited')][0]
        assert abs(float(line.split('ends ')[1].split(' X')[0]) - offset) < 0.002, (line, offset)
        studio.locator('[data-p=reset]').tap()
        expect(studio.locator('[data-p=x]')).to_have_value('0')
        fbx = base64.b64encode((root / 'tests/fixtures/gap6-walk.fbx').read_bytes()).decode()
        page.evaluate("b=>window.onNativeImport('walk.fbx','',b)", fbx)
        expect(status).to_contain_text('2 s at 30 fps')
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Matched 17 of 17')
        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)", bvh)
        expect(status).to_contain_text('2 s at 30 fps')
        studio.locator('[data-m=scale]').fill('0.01')
        studio.locator('[data-m=scale]').blur()
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Applied to the character')
        studio.locator('[data-m=undo]').tap()
        expect(status).to_contain_text('restored')
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Applied to the character')

        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        def export(fmt):
            page.evaluate('window.bytes=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.bytes')
            return page.evaluate('window.bytes')
        saved = export('scultaproject')
        before = export('glb')
        page.evaluate("b=>window.onNativeImport('walk.scultaproject','',b)", saved)
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')
        after = export('glb')
        # A hand correction made before saving comes back with the project.
        def head_choice():
            page.select_option('#workspace', 'animate')
            if studio.locator('[data-m=map]').is_hidden():
                studio.get_by_text('Bone map').tap()
            studio.locator('[data-m=map]').tap()
            expect(status).to_contain_text('Matched')
            return studio.locator('select[data-bone=head]')
        head_choice().select_option('')
        expect(status).to_contain_text('Matched 16 of 17 bones')
        kept = export('scultaproject')
        studio.locator('[data-m=automap]').tap()
        expect(status).to_contain_text('removed')
        page.evaluate("b=>window.onNativeImport('walk.scultaproject','',b)", kept)
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)", bvh)
        expect(status).to_contain_text('2 s at 30 fps')
        expect(head_choice()).to_have_value('')
        expect(status).to_contain_text('Matched 16 of 17 bones')
        compared = page.evaluate('''async ([a, b]) => {
          const { loadMotion } = await import('./js/motion-import.mjs');
          const { compareMotion, worldOf, poseSampler } = await import('./js/motion-core.mjs');
          const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
          const x = await loadMotion('a.glb', bytes(a), { fps: 30 }), y = await loadMotion('b.glb', bytes(b), { fps: 30 });
          const at = t => [...worldOf(x.rig, poseSampler(x)(t)).positions.values()].at(-1);
          return { ...compareMotion(x, y), duration: x.duration, moved: Math.hypot(...at(0).map((v, k) => v - at(0.5)[k])) };
        }''', [before, after])
        assert abs(compared['duration'] - 2) < 1e-5, compared
        assert compared['bones'] >= 17 and compared['moved'] > 0.01, compared
        assert compared['maxPosition'] <= 1e-5 and compared['maxAngleDeg'] <= 0.05, compared
        studio.scroll_into_view_if_needed()
        page.screenshot(path='/tmp/mocapw/studio.png')
        assert not errors, errors
        print('PASS')
        print(applied)
        print(checked)
        print('project reopen GLB comparison', compared)
