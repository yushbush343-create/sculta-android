"""Camera undo after an MCP change, rig bakes under a selected baked clip, and key-edit undo after the clip list moved."""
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

        # 1. Camera Undo must not discard a sequence set over MCP after the panel's last edit.
        page.select_option('#workspace', 'animate')
        page.tap('#cinematic > summary')
        cine, said = page.locator('#cinematic'), page.locator('#cinematic output')
        cine.locator('[data-do=camera]').tap()
        expect(said).to_contain_text('Added')
        page.evaluate("""async()=>{const v=window.testView,{runCinematicTool}=await import('./js/cinematic-tools.mjs');
          await runCinematicTool(v,'sculta_cinematic_set',{sequence:JSON.stringify({...v.cinematic,duration:9})});}""")
        cine.locator('[data-do=undo]').tap()
        expect(said).to_contain_text('changed outside this panel')
        assert page.evaluate('window.testView.cinematic.duration') == 9, 'camera undo discarded the MCP change'
        # A panel edit made after the MCP change still undoes, back to the MCP change.
        cine.locator('[data-do=camera]').tap()
        cine.locator('[data-do=undo]').tap()
        expect(said).to_contain_text('Undone')
        assert page.evaluate('[window.testView.cinematic.duration,window.testView.cinematic.cameras.length]') == [9, 1]

        # 2. A rig bake made while a baked clip is selected must show up.
        add = """async names=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView,id=v.modelRoot.uuid;
          for(const name of names) v.addSequenceClip(new T.AnimationClip('Sequence: '+name,1,
            [new T.VectorKeyframeTrack(id+'.position',[0,1],[0,0,0,0,0,0])]));}"""
        posed = """()=>{const v=window.testView,s=[...v.riggedMeshes.values()][0],seen=()=>[...s.bones.values()].flatMap(b=>b.quaternion.toArray());
          v.seekAnimation(0);const a=seen();v.seekAnimation(.5);return seen().some((n,i)=>Math.abs(n-a[i])>.001);}"""
        page.evaluate(add, ['A'])
        page.tap('#procedural-panel > summary')
        note = page.locator('#procedural-panel output')
        page.tap('#procedural-panel [data-do=bake]')
        expect(note).to_contain_text('Baked')
        assert page.evaluate(posed), 'the bake did not move any bone'
        expect(note).to_contain_text('Sequence: A')
        picker = page.locator('#imported-clip')
        expect(picker.locator('option:checked')).to_contain_text('Authored keys')
        # The choice survives a project reopen.
        page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}')
        page.select_option('#export-format', 'scultaproject')
        page.tap('#export-button')
        project = page.wait_for_function('()=>window.bytes', timeout=120000).json_value()
        page.evaluate("()=>{window.old=window.testView.modelRoot;}")
        page.evaluate("b=>window.onNativeImport('test.scultaproject','',b)", project)
        page.wait_for_function('()=>window.testView.modelRoot!==window.old && window.testView.importedClips.length===1')
        expect(page.locator('#run-button')).to_be_enabled()
        assert page.evaluate(posed), 'reopening selected the baked clip again'
        # The clip can still be chosen.
        page.select_option('#workspace', 'animate')
        page.select_option('#imported-clip', '0')
        assert not page.evaluate(posed)

        # 3. Timeline key-edit undo must follow its clip when the clip list has moved.
        page.evaluate(add, ['B', 'C'])
        page.evaluate("()=>window.testView.selectImportedClip(1)")
        nla, keys = page.locator('#nla-panel'), page.locator('#nla-keys')
        page.tap('#nla-panel > summary')
        page.tap('#nla-keys > summary')
        keys.locator('[name=tracks]').select_option(label=page.evaluate(
            "[...document.querySelectorAll('#nla-keys [name=tracks] option')].find(o=>o.text.startsWith('Sequence: B')).text"))
        keys.locator('[name=offset]').fill('2')
        keys.get_by_role('button', name='Offset values').tap()
        values = "()=>window.testView.importedClips.map(c=>[c.name,c.tracks[0].values[0]])"
        assert page.evaluate(values) == [['Sequence: A', 0], ['Sequence: B', 2], ['Sequence: C', 0]]
        # Removing an earlier clip (as undoing a library apply or a cage transfer does) shifts the indices.
        page.evaluate("()=>{const v=window.testView;v.importedClips=v.importedClips.slice(1);v.selectImportedClip(0);}")
        nla.get_by_role('button', name='Undo timeline', exact=True).tap()
        assert page.evaluate(values) == [['Sequence: B', 0], ['Sequence: C', 0]], page.evaluate(values)
        nla.get_by_role('button', name='Redo timeline', exact=True).tap()
        assert page.evaluate(values) == [['Sequence: B', 2], ['Sequence: C', 0]], page.evaluate(values)
        assert not errors, errors
        browser.close()
        print('PASS')
    server.shutdown()
