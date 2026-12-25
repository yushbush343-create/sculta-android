"""A panel's Undo must not throw away keys made after its bake (motion capture and procedural share the bone tracks)."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
assets = root / 'app/src/main/assets'
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(180000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.wait_for_selector('#run-button:enabled')
        page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
          ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
        bvh = base64.b64encode((root / 'tests/fixtures/gap6-walk.bvh').read_bytes()).decode()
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
        studio.locator('[data-m=scale]').fill('0.01')
        studio.locator('[data-m=scale]').blur()
        expect(status).not_to_contain_text('centimetres')
        # A hand key: the same track with one more key, as the rig editor stores it.
        hand = """()=>{const s=[...window.testView.riggedMeshes.values()][0],t=s.tracks.get('head')??{objectId:'head',keyframes:[]};
          const pose=s.rig.bones.find(b=>b.id==='head').restTransform;
          s.tracks.set('head',{...t,keyframes:[...t.keyframes.filter(k=>k.time<9),{time:9,transform:structuredClone(pose)}]});}"""
        kept = "()=>!![...window.testView.riggedMeshes.values()][0].tracks.get('head')?.keyframes.some(k=>k.time===9)"
        studio.locator('[data-m=apply]').tap()
        expect(status).to_contain_text('Applied to the character')
        page.evaluate(hand)
        studio.locator('[data-m=undo]').tap()
        expect(status).to_contain_text('Keys changed since')
        assert page.evaluate(kept), 'motion capture undo discarded a later key'

        page.tap('#procedural-panel > summary')
        note = page.locator('#procedural-panel output')
        page.tap('#procedural-panel [data-do=bake]')
        expect(note).to_contain_text('Baked')
        page.evaluate(hand)
        page.tap('#procedural-panel [data-do=undo]')
        expect(note).to_contain_text('Keys changed since')
        assert page.evaluate(kept), 'procedural undo discarded a later key'
        # An untouched bake still undoes, back to the keys that included the hand key.
        page.tap('#procedural-panel [data-do=bake]')
        expect(note).to_contain_text('Baked')
        assert not page.evaluate(kept)
        page.tap('#procedural-panel [data-do=undo]')
        expect(note).to_contain_text('Restored')
        assert page.evaluate(kept)
        assert not errors, errors
        browser.close()
        print('PASS')
    server.shutdown()
