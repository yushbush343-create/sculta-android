"""Exercise smooth refinement on a copy without mutating the rigged body."""
import base64
import json
import struct
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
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
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.on('dialog', lambda d: d.accept())
        page.tap('#original-create')
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES')
        page.tap('#original-character summary')
        page.select_option('#workspace','sculpt')
        page.tap('#cage-rest-copy')
        rest = page.locator('.scene-item').filter(has_text='Body-rest-copy')
        expect(rest).to_have_count(1)
        rest.tap()
        page.tap('#sculpt-mode-toggle')
        page.select_option('#level-method','smooth')
        # Skin under clothes is left out, so the dressed body is below the base's 9,920 triangles.
        base = int(re.sub(r'\D','',page.inner_text('#level-stats')))
        assert 3000 < base < 9920, base
        page.evaluate("""async () => {
          const {ScultaViewport}=await import('/js/viewport.mjs');
          const orig=ScultaViewport.prototype.showSculptLevel;
          ScultaViewport.prototype.showSculptLevel=function(...args){
            window.levelView=this;
            return orig.apply(this,args);
          };
        }""")
        for level in ('1',):
            page.tap('#level-add')
            expect(page.locator('#level-select')).to_have_value(level)
            print(level,page.inner_text('#level-stats'),flush=True)
        expect(page.locator('#level-add')).to_be_disabled()
        page.tap('#sculpt-undo')
        expect(page.locator('#level-select')).to_have_value('0')
        page.tap('#sculpt-redo')
        expect(page.locator('#level-select')).to_have_value('1')
        page.tap('#sculpt-mode-toggle')
        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")

        def export(fmt):
            page.evaluate('window.saved=null')
            page.select_option('#export-format',fmt)
            page.tap('#export-button')
            for _ in range(120):
                if data := page.evaluate('window.saved'):
                    return data
                page.wait_for_timeout(150)
            raise AssertionError(page.inner_text('#toast'))

        project = export('scultaproject')
        page.evaluate("async bytes => window.onNativeImport('Levels.scultaproject','',bytes)",project)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        rest.tap()
        page.tap('#sculpt-mode-toggle')
        expect(page.locator('#level-select')).to_have_value('1')
        for level in ('0','1'):
            page.select_option('#level-select',level)
            expect(page.locator('#level-stats')).to_contain_text(f'{base*4**int(level):,}')
            if directory:=os.getenv('SCULTA_LEVEL_PICS'):
                stats=page.evaluate("""async () => {
                  const {levelsFor}=await import('/js/multires.mjs');
                  const {Vector3}=await import('/vendor/three/build/three.module.js');
                  const view=window.levelView,mesh=view.selectedObject;
                  const center=mesh.localToWorld(new Vector3(0,1.625,0));
                  view.controls.target.copy(center);
                  view.camera.position.copy(center).add(new Vector3(0,0,.5));
                  view.controls.update();
                  const arrays=new Set();
                  for(const entry of levelsFor.get(mesh).levels){
                    const g=entry.geometry;
                    for(const attr of [...Object.values(g.attributes),g.index]) arrays.add(attr.array.buffer);
                    for(const value of [...Object.values(entry),...Object.values(entry.smooth??{})]){
                      if(ArrayBuffer.isView(value))arrays.add(value.buffer);
                    }
                  }
                  return [...arrays].reduce((n,b)=>n+b.byteLength,0);
                }""")
                print('Retained array bytes',stats,flush=True)
                page.locator('#viewport').screenshot(path=str(Path(directory)/('level'+level+'.png')))
        page.tap('#sculpt-mode-toggle')
        data = base64.b64decode(export('glb'))
        size = struct.unpack_from('<I',data,12)[0]
        doc = json.loads(data[20:20+size])
        for name,count in [('Body',base),('Body-rest-copy',4*base)]:
            node = next(n for n in doc['nodes'] if n.get('name')==name)
            primitive = doc['meshes'][node['mesh']]['primitives'][0]
            assert doc['accessors'][primitive['indices']]['count']==count*3
            assert 'TEXCOORD_0' in primitive['attributes'] and 'baseColorTexture' in doc['materials'][primitive['material']]['pbrMetallicRoughness']
            assert ('skin' in node)==(name=='Body')
        assert any(a['name']=='wave' for a in doc['animations'])
        if path:=os.environ.get('SCULTA_REFINED_GLB'):
            Path(path).write_bytes(data)
        assert not errors,errors
        print('PASS smooth rest copy, undo/redo, project reopen, original skin and animated GLB')
finally:
    server.shutdown()
