"""Generate a procedural multi-object GLB, import through live Sculta UI,
observe render-only optimizations, edit one object, and verify original fidelity.
No production scene or hardware-performance claims.
"""
from pathlib import Path
import functools, http.server, os, shutil, threading, json
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(120000);errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    fixture=page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');
      const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
      const {bytesToBase64}=await import('/js/core.mjs');
      const root=new T.Group();root.name='Procedural Plaza';
      const tileGeometry=new T.BoxGeometry(.65,.15,.65),tileMaterial=new T.MeshStandardMaterial({color:0x7a9f62});
      for(let i=0;i<120;i++){const mesh=new T.Mesh(tileGeometry,tileMaterial);mesh.name='Tile_'+i;mesh.position.set(i%12-5.5,.1,Math.floor(i/12)-4.5);root.add(mesh);}
      const terrain=new T.Mesh(new T.PlaneGeometry(12,10,100,100),new T.MeshStandardMaterial({color:0x787f8c,side:T.DoubleSide}));terrain.name='Dense_Plaza';terrain.rotation.x=-Math.PI/2;root.add(terrain);
      return bytesToBase64(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true})));
    }""")
    page.evaluate("b=>window.onNativeImport('Plaza.glb','model/gltf-binary',b)",fixture)
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    assert 'error' not in page.locator('#toast').get_attribute('class'),page.inner_text('#toast')
    print('Imported procedural plaza')
    page.select_option('#workspace','all')
    if not page.locator('#performance').is_visible(): page.select_option('#workspace','model')
    page.locator('#performance summary').tap()
    page.select_option('#perf-name','battery')
    # Clear the main outliner selection, if any; LOD selection exclusion is intentional.
    for _ in range(240):
        report=page.inner_text('#perf-report')
        if 'Preview LODs' in report and 'Instance preview' in report:break
        page.wait_for_timeout(100)
    report=page.inner_text('#perf-report');print('Live performance diagnostics:',report)
    assert 'Preview LODs' in report or 'Instance preview' in report,report
    def export():
        page.evaluate('window.lastExport=null');page.select_option('#export-format','glb');page.tap('#export-button')
        for _ in range(900):
            if page.evaluate('!!window.lastExport'):break
            if 'error' in page.locator('#toast').get_attribute('class'):break
            page.wait_for_timeout(100)
        assert page.evaluate('!!window.lastExport'),page.inner_text('#toast')
        return page.evaluate('window.lastExport.data')
    def inspect(data):
        return page.evaluate("""async raw=>{const T=await import('/vendor/three/build/three.module.js');
          const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
          const parsed=await new GLTFLoader().parseAsync(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)).buffer,'');
          const rows=[];parsed.scene.updateMatrixWorld(true);
          parsed.scene.traverse(o=>{if(o.isMesh)rows.push({name:o.name,triangles:(o.geometry.index?.count??o.geometry.attributes.position.count)/3,x:o.getWorldPosition(new T.Vector3()).x});});return rows;
        }""",data)
    before=inspect(export());assert len(before)==121,before
    assert sum(x['triangles'] for x in before)==21440, before
    page.select_option('#workspace','model')
    # Select through the paginated management hierarchy, not a hidden offscreen row.
    page.locator('#gap16-panel > summary').tap();page.fill('#gap16-search','Tile_0')
    row=page.locator('#gap16-rows button',has_text='Tile_0').first
    row.tap()
    page.select_option('#transform-operation','move');page.fill('#transform-x','0.25');page.tap('#apply-transform')
    after=inspect(export());assert len(after)==121
    b={x['name']:x for x in before};a={x['name']:x for x in after}
    assert all(a[k]['triangles']==v['triangles'] for k,v in b.items())
    changed=[k for k,v in b.items() if abs(a[k]['x']-v['x'])>1e-6]
    assert len(changed)==1 and abs(a[changed[0]]['x']-b[changed[0]]['x']-.25)<1e-5,changed
    print('PASS full export fidelity after preview and isolated move:',len(after),'objects,',sum(x['triangles'] for x in after),'triangles, changed',changed)
    assert not errors,errors
    browser.close()
server.shutdown()
