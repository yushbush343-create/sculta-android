"""Actual native callback with a 320,801-vertex GLB; cancel worker validation,
native-pause abort, then reimport exact bytes without changing current scene until Build.
"""
from pathlib import Path
import functools, http.server, os, shutil, threading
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
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    before=page.input_value('#code-editor')
    original=page.locator('.scene-item').all_inner_texts()
    size=page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');
      const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
      const {bytesToBase64}=await import('/js/core.mjs');
      const mesh=new T.Mesh(new T.PlaneGeometry(8,8,800,400),new T.MeshStandardMaterial());
      mesh.name='Cancellation fixture';
      const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
      window.largeFixture=bytesToBase64(bytes);
      mesh.geometry.dispose();mesh.material.dispose();
      return bytes.byteLength;
    }""")
    assert 1024*1024<size<25*1024*1024,size
    print('Prepared genuine large GLB',size,'bytes')
    def keys():
        return page.evaluate("""async()=>{const {openSourceStore}=await import('./js/gap16-storage.mjs');const s=await openSourceStore();try{return await s.names();}finally{s.close();}}""")
    initial=keys()
    # Native callback runs synchronous base64 decode then async worker. Queue
    # cancel click in the same event turn once the real validation UI appears.
    for kind in ('button','pause'):
        result=page.evaluate("""async kind=>{
          const op=window.onNativeImport('Large.glb','model/gltf-binary',window.largeFixture);
          const cancel=document.querySelector('#gap15-import-cancel');
          if(cancel.hidden)throw Error('Worker validation UI did not appear.');
          if(kind==='button')cancel.click();else window.dispatchEvent(new Event('sculta-native-pause'));
          await op;return document.querySelector('#toast').textContent; }""",kind)
        assert 'cancel' in result.lower(),result
        assert page.input_value('#code-editor')==before
        assert page.locator('.scene-item').all_inner_texts()==original
        assert keys()==initial
        assert page.locator('#gap15-import-cancel').is_hidden()
        assert page.locator('#run-button').is_enabled()
        print('PASS validation cancellation:',kind)
    # The exact same valid worker job succeeds after cancellation; no old stale
    # completion can overwrite this file. Do not Build 640k triangles in this
    # test, which focuses on import publication and recovery.
    page.evaluate("()=>window.onNativeImport('Large.glb','model/gltf-binary',window.largeFixture)")
    assert 'Large.glb' in keys() and 'Large.glb' in page.input_value('#code-editor')
    assert page.locator('.scene-item').all_inner_texts()==original
    assert page.locator('#gap15-import-cancel').is_hidden()
    assert not errors,errors
    print('PASS exact large reimport after both cancellations, source committed once and viewport unchanged')
    browser.close()
server.shutdown()
