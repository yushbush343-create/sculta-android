"""Verify preview and corrected humanoid binding on a non-template mesh."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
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
        # Import a Y-up mesh with lowered arms, without any Sculta rig or base metadata.
        bent = os.getenv('SCULTA_BENT_RIG') == '1'
        body = page.evaluate('''async bent => {
          await (await import('./js/human.mjs')).loadHuman();
          const { createCharacter } = await import('./js/character-workflow.mjs');
          const { Mesh, MeshStandardMaterial, BufferGeometry, Float32BufferAttribute } = await import('./vendor/three/build/three.module.js');
          const { GLTFExporter } = await import('./vendor/three/examples/jsm/exporters/GLTFExporter.js');
          let { positions, indices } = createCharacter().meshes[0];
          if(bent){
            positions=[];indices=[];
            function tube(rows,r){
              const begin=positions.length/3,n=24;
              rows.forEach(([x,y,z],j)=>{
                for(let i=0;i<n;i++){
                  const a=i*Math.PI/12,no=begin+j*n;
                  positions.push(x+r*Math.cos(a),y,z+r*Math.sin(a));
                  if(j){const next=(i+1)%n;indices.push(no-n+i,no-n+next,no+i,no+i,no-n+next,no+next);}
                }
              });
            }
            for(const side of [-1,1]){
              tube([.04,.11,.27,.44].map(y=>[side*.1,y,0]),.045);
              for(const [start,end,r] of [[[.124,.818,0],[.288,.654,.04],.018],[[.288,.654,.04],[.37,.454,.208],.016]]){
                const rows=Array.from({length:46},(_,i)=>start.map((p,j)=>(p+(end[j]-p)*i/45)*(j===0?side:1)));
                tube(rows,r);
              }
            }
            tube([.51,.58,.64,.71,.75,.79].map(y=>[0,y,0]),.118);
            tube([.88,.95,1].map(y=>[0,y,0]),.055);
          }else{
            for (let i = 0; i < positions.length; i += 3) {
              const span = Math.max(0, Math.abs(positions[i]) - .21);
              if (positions[i+1] > 1.16) {
                positions[i+1] -= span * .65;
                positions[i] -= Math.sign(positions[i]) * span * .30;
              }
            }
          }
          const geometry = new BufferGeometry();
          geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
          geometry.setIndex(Array.from(indices));
          geometry.computeVertexNormals();
          const mesh = new Mesh(geometry, new MeshStandardMaterial());
          mesh.name = 'ImportedBody';
          const bytes = new Uint8Array(await new GLTFExporter().parseAsync(mesh, {binary: true}));
          return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        }''', bent)
        page.once('dialog', lambda dialog: dialog.accept())
        page.evaluate("b=>window.onNativeImport('arms-down.glb','',b)", body)
        page.tap('#run-button')
        page.select_option('#workspace', 'rig')
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        status = page.locator('#custom-rig-status')
        page.tap('#custom-rig-preview > summary')
        page.select_option('#custom-rig-pose', 'a')
        page.tap('#custom-rig-start')
        expect(status).to_contain_text('Arm positions estimated from the mesh · ready to bind')
        # Both bodies' thighs meet at the center, so the legs stay on the editable template (autorig.test.mjs covers estimated legs).
        expect(status).to_contain_text('Leg stance uses the template')
        expect(page.locator('#rigging-status')).to_have_text('NO RIG')
        page.tap('#custom-rig-cancel')
        expect(status).to_contain_text('No changes')
        page.tap('#custom-rig-start')
        page.select_option('#custom-rig-view', '2')
        if bent:
            page.select_option('#custom-rig-joint','elbow.L')
            bounds = [(0.288,.02),(.654,.02),(.04,.02)]
            values = [float(page.input_value('#custom-rig-'+axis)) for axis in 'xyz']
            assert all(abs(actual-mu)<tolerance for actual,(mu,tolerance) in zip(values,bounds)),values
            if screenshot := os.getenv('SCULTA_BENT_RIG_SCREENSHOT'):
                page.locator('#custom-rig-preview').screenshot(path=screenshot)
        page.select_option('#custom-rig-joint', 'hand.L')
        y = float(page.input_value('#custom-rig-y'))
        page.fill('#custom-rig-y', str(y + 10000))
        page.tap('#custom-rig-apply')
        expect(status).to_contain_text('outside the mesh')
        expect(page.locator('#custom-rig-bind')).to_be_disabled()
        y *= 1.05
        page.fill('#custom-rig-y', str(y))
        page.tap('#custom-rig-apply')
        expect(status).to_contain_text('ready to bind')
        page.tap('#custom-rig-bind')
        expect(status).to_have_text('Corrected skeleton bound.')
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        def export(fmt):
            page.evaluate('window.bytes=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.bytes')
            return page.evaluate('window.bytes')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('custom-rig.scultaproject','',b)", saved)
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')
        glb = base64.b64decode(export('glb'))
        doc = json.loads(glb[20:20+int.from_bytes(glb[12:16], 'little')])
        assert len(doc['skins'][0]['joints']) == 17
        by_name = {node['extras']['scultaBoneId']: node for node in doc['nodes']
                   if 'scultaBoneId' in node.get('extras', {})}
        for side in ('L', 'R'):
            names = ['hips', 'spine', 'chest'] + [part + '.' + side for part in ('shoulder', 'elbow', 'hand')]
            assert abs(sum(by_name[name].get('translation', [0, 0, 0])[1] for name in names) - y) < 1e-6
        assert not errors, errors
        print('PASS imported arms-down silhouette and leg stance fit, invalid correction guard, mirrored bind and exact joint round-trip')
