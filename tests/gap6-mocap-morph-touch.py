"""G6.18: a rigged character with a face shape, mocap applied, exported as GLB and binary FBX by the editor's own Export button.

Vertex positions of the live editor are compared with the exported GLB reloaded by three.js and, with
`python3 tests/gap6-mocap-morph-touch.py BLENDER_PYTHON`, with Blender (a Python that has bpy, or a
`blender` binary). Limits fixed before the first run: 1e-5 units (three.js), 1e-4 units (Blender; FBX between its keys 1e-3).
"""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets'
out = Path(mkdtemp(prefix='mocap-morph-'))


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def hooked(route):
    # Test-only handle on the live viewport.
    body = (assets / 'js/app.mjs').read_text() + '\nwindow.__viewport = () => viewport;\n'
    route.fulfill(body=body, content_type='text/javascript')


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(30000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.route('**/js/app.mjs', hooked)
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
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

        page.tap('#facial summary')
        page.select_option('#face-preset', 'custom')
        page.fill('#face-name', 'Smile')
        page.tap('[data-face=add]')
        page.fill('#face-strength', '150')
        page.tap('[data-face=edit]')
        page.tap('[data-face=zero]')
        page.tap('[data-face=key]')
        page.select_option('#workspace', 'animate')
        page.fill('#animation-time', '2')
        page.locator('#animation-time').dispatch_event('input')
        page.select_option('#workspace', 'rig')
        page.fill('#face-weight', '100')
        page.tap('[data-face=key]')

        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)",
                      base64.b64encode((root / 'tests/fixtures/gap6-walk.bvh').read_bytes()).decode())
        studio = page.locator('#motion-studio')
        status = studio.locator('[data-m=status]')
        expect(status).to_contain_text('2 s at 30 fps')
        studio.locator('[data-m=scale]').fill('0.01')
        studio.locator('[data-m=scale]').blur()
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Applied to the character')

        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        page.select_option('#export-format', 'glb')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        glb = page.evaluate('window.bytes')
        page.evaluate("window.bytes=null")
        page.select_option('#export-format', 'binaryfbx')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        fbx = page.evaluate('window.bytes')
        times = [0, 0.5, 31 / 60, 1.3, 2]
        # With `expected`, the file is compared with those points instead of the open scene's.
        compare = '''async ([b, times, expected]) => {
          const T = await import('./vendor/three/build/three.module.js');
          const { GLTFLoader } = await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js');
          const points = object => {
            object.updateMatrixWorld(true);
            const list = [];
            object.traverse(o => {
              if (!o.isSkinnedMesh) return;
              o.skeleton.update();
              for (let i = 0; i < o.geometry.attributes.position.count; i++)
                list.push(o.getVertexPosition(i, new T.Vector3()).applyMatrix4(o.matrixWorld).toArray());
            });
            return list;
          };
          const view = window.__viewport(), live = expected ?? [], weights = [];
          let body;
          view.modelRoot.traverse(o => { if (o.isSkinnedMesh) body = o; });
          if (!expected) for (const t of times) {
            view.seekAnimation(t);
            live.push(points(view.modelRoot));
            weights.push(body.morphTargetInfluences[0]);
          }
          const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer, '');
          const mixer = new T.AnimationMixer(gltf.scene), action = mixer.clipAction(gltf.animations[0]);
          action.setLoop(T.LoopOnce, 1).play().clampWhenFinished = true;
          let worst = 0;
          times.forEach((t, k) => {
            mixer.setTime(t);
            const loaded = points(gltf.scene);
            if (loaded.length < live[k].length) throw Error('vertices lost');
            // The export may split vertices, so compare as point sets both ways.
            for (const [from, to] of [[live[k], loaded], [loaded, live[k]]]) {
              const grid = new Map(), cell = p => p.map(v => Math.round(v / 0.01));
              for (const p of to) { const key = cell(p).join(); (grid.get(key) ?? grid.set(key, []).get(key)).push(p); }
              for (const p of from) {
                const [x, y, z] = cell(p);
                let best = Infinity;
                for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let m = -1; m <= 1; m++)
                  for (const q of grid.get([x + i, y + j, z + m].join()) ?? []) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
                worst = Math.max(worst, best);
              }
            }
          });
          const span = (a, c) => Math.max(...a.map((p, i) => Math.hypot(...p.map((v, k) => v - c[i][k]))));
          const g = body.geometry.morphAttributes.position[0];
          const shape = Math.max(...Array.from({ length: g.count }, (_, i) => Math.hypot(g.getX(i), g.getY(i), g.getZ(i))));
          return { worst, live, weights, shape, moved: span(live[0], live[1]), vertices: live[0].length,
            clips: gltf.animations.map(a => a.name), duration: gltf.animations[0].duration };
        }'''
        result = page.evaluate(compare, [glb, times, None])
        assert not errors, errors
        assert result['shape'] > 0.001 and result['moved'] > 0.05, (result['shape'], result['moved'])
        assert abs(result['weights'][0]) < 1e-6 and abs(result['weights'][-1] - 1) < 1e-6, result['weights']
        assert result['worst'] <= 1e-5, result['worst']
        (out / 'editor.glb').write_bytes(base64.b64decode(glb))
        (out / 'editor.fbx').write_bytes(base64.b64decode(fbx))
        (out / 'editor.json').write_text(json.dumps({'times': times, 'points': result['live']}))
        print('three.js reload PASS', {k: result[k] for k in ('worst', 'vertices', 'shape', 'moved', 'weights', 'clips', 'duration')})

        def export(fmt):
            page.evaluate('window.bytes=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.bytes')
            return page.evaluate('window.bytes')

        def check(label, data, limit):
            other = page.evaluate(compare, [data, times, result['live']])
            assert other['worst'] <= limit and abs(other['duration'] - 2) <= 1e-5, (label, other['worst'], other['duration'])
            print(label, 'PASS', other['worst'], other['duration'])

        def opened(name, data):
            page.evaluate('window.__old = window.__viewport().modelRoot')
            page.evaluate("([n, b]) => window.onNativeImport(n, '', b)", [name, data])
            if name.endswith('.glb'):
                page.tap('#run-button')
            page.wait_for_function('() => window.__viewport().modelRoot && window.__viewport().modelRoot !== window.__old')
            expect(page.locator('#run-button')).to_be_enabled()

        # Sculta project: save, reopen, export again.
        project = export('scultaproject')
        opened('walk.scultaproject', project)
        check('project reopen', export('glb'), 1e-6)
        # Through the external file: open the exported GLB in the editor, then write both formats again.
        opened('again.glb', glb)
        check('GLB opened and exported as GLB', export('glb'), 1e-5)
        again = out / 'again'
        again.mkdir()
        (again / 'editor.glb').write_bytes(base64.b64decode(export('glb')))
        (again / 'editor.fbx').write_bytes(base64.b64decode(export('binaryfbx')))
        (again / 'editor.json').write_text(json.dumps({'times': times, 'points': result['live']}))
        assert not errors, errors

if len(sys.argv) > 1:
    tool, script = sys.argv[1], str(root / 'tests/gap6-mocap-morph-blender.py')
    command = [tool, '-b', '--python-exit-code', '1', '-P', script, '--'] if Path(tool).name == 'blender' else [tool, '-I', script, '--']
    for folder in (out, out / 'again'):
        subprocess.run(command + [str(folder)], check=True)
else:
    print('Blender comparison not run; files in', out)
