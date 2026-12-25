"""Actual Chromium mobile-sized regression for collision/atomic import, project recovery
and rigged/material GLB round trip. Generate fixture with gap1519-blender-fixture.py.
SCULTA_OUT=folder python tests/gap1519-import-touch.py source.glb
"""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, sys, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'
data=base64.b64encode(Path(sys.argv[1]).read_bytes()).decode('ascii')
out=Path(os.environ.get('SCULTA_OUT','/tmp/gap1519-qa'))
out.mkdir(exist_ok=True,parents=True)

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(90000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda dialog:dialog.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b},completeMcpRequest:(id,result)=>window.reply=JSON.parse(result)}")
    page.goto(url)
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    # Import must publish only after writing persistent bytes.
    def imp(name,payload=data):
        page.evaluate("([name,bytes])=>window.onNativeImport(name,'model/gltf-binary',bytes)",[name,payload])
    def keys():
        return page.evaluate("""()=>new Promise((resolve,reject)=>{
          const req=indexedDB.open('sculta-mobile-assets',2);req.onerror=reject;
          req.onsuccess=()=>{const db=req.result,tx=db.transaction('meshes'),get=tx.objectStore('meshes').getAllKeys();
            get.onsuccess=()=>resolve(get.result);get.onerror=reject;tx.oncomplete=()=>db.close();};
        })""")
    imp('Bench.glb')
    assert 'Bench.glb' in page.input_value('#code-editor'),page.inner_text('#toast')
    assert keys()==['Bench.glb']
    imp('bench.glb')
    code=page.input_value('#code-editor')
    assert 'Bench.glb' not in code and 'bench.glb' not in code,code
    before=keys()
    assert len(before)==2 and 'Bench.glb' in before,before
    print('PASS two case-insensitive colliding imports kept distinct:',before)

    # Simulate IDB quota/write failure deterministically, no real storage exhaustion.
    page.evaluate("""()=>{window.originalPut=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(...args){if(this.name==='meshes') throw new DOMException('Test quota reached','QuotaExceededError');return window.originalPut.apply(this,args)};}""")
    imp('quota.glb')
    assert 'quota' in page.inner_text('#toast').lower()
    assert keys()==before and page.input_value('#code-editor')==code
    page.evaluate("()=>{IDBObjectStore.prototype.add=window.originalPut}")
    print('PASS write rejection leaves durable keys and editor unchanged')
    imp('bad.glb','AAAA')
    assert keys()==before and page.input_value('#code-editor')==code
    print('PASS malformed bytes do not publish asset')
    # Deliberately overlap imports; only a single transaction is admitted.
    result=page.evaluate("""async bytes=>{await Promise.all([
       window.onNativeImport('Race.glb','model/gltf-binary',bytes),
       window.onNativeImport('Racing.glb','model/gltf-binary',bytes)]);return document.querySelector('#code-editor').value;}""",data)
    assert len(keys())==3 and ('Race.glb' in result)!=('Racing.glb' in result),keys()
    print('PASS concurrent import guarded')

    def build():
        page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
        assert 'error' not in page.locator('#toast').get_attribute('class'),page.inner_text('#toast')
    def export(fmt):
        page.evaluate('window.lastExport=null')
        page.select_option('#export-format',fmt);page.tap('#export-button')
        for _ in range(600):
            if page.evaluate('!!window.lastExport'):break
            if 'error' in page.locator('#toast').get_attribute('class'):break
            page.wait_for_timeout(100)
        assert page.evaluate('!!window.lastExport'),page.inner_text('#toast')
        return page.evaluate('window.lastExport.data')
    def inspect():
        return page.evaluate("""async()=>{window.reply=null;await window.__scultaMcpDispatch('sculta_inspect',{},'test');return window.reply}""")
    # Reopening requires real persistent asset and Build, not reusing parsed scene.
    page.reload()
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    assert 'Race.glb' in page.input_value('#code-editor') or 'Racing.glb' in page.input_value('#code-editor')
    assert page.locator('.scene-item').count()>=2
    print('PASS persisted GLB restored after reload')
    page.select_option('#workspace','model')
    prop=page.locator('.scene-item').filter(has_text='Bench_prop')
    if not prop.count():prop=page.locator('.scene-item').filter(has_text='Bench prop')
    assert prop.count(),page.locator('.scene-item').all_inner_texts()
    prop.last.tap()
    page.select_option('#transform-operation','move');page.fill('#transform-x','0.25')
    page.tap('#apply-transform')
    moved=export('glb')
    (out/'edited.glb').write_bytes(base64.b64decode(moved))
    page.tap('#undo-button')
    (out/'undo.glb').write_bytes(base64.b64decode(export('glb')))
    page.tap('#redo-button')
    (out/'redo.glb').write_bytes(base64.b64decode(export('glb')))
    project=export('scultaproject');(out/'saved.scultaproject').write_bytes(base64.b64decode(project))
    count=page.locator('.scene-item').count()
    page.tap('#reset-button')
    imp('restored.scultaproject',project)
    assert page.locator('.scene-item').count()==count
    reopened=export('glb')
    (out/'reopened.glb').write_bytes(base64.b64decode(reopened))
    # Real scene semantics via independent Three GLB loader; Blender separately verifies it.
    samples=page.evaluate("""async files=>{
        const T=await import('/vendor/three/build/three.module.js');
        const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
        const report=[];
        for(const encoded of files){
          const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer,'');
          gltf.scene.updateMatrixWorld(true);
          const prop=gltf.scene.getObjectByName('Bench_prop')??gltf.scene.getObjectByName('Benchprop')??gltf.scene.getObjectByName('Bench prop');
          let skinned=0,bones=0,materials=new Set();
          gltf.scene.traverse(o=>{if(o.isSkinnedMesh){skinned++;bones=Math.max(bones,o.skeleton.bones.length);}if(o.isMesh)for(const m of [o.material].flat())materials.add(m.name);});
          report.push({x:prop?.getWorldPosition(new T.Vector3()).x,skinned,bones,materials:[...materials].sort(),clips:gltf.animations.length});
        }
        return report;
    }""",[base64.b64encode((out/name).read_bytes()).decode() for name in ['edited.glb','undo.glb','redo.glb','reopened.glb']])
    print('Round trip samples:',samples)
    assert all(s['skinned']>=1 and s['bones']==2 and s['clips']>=1 and {'Ochre','Teal'}<=set(s['materials']) for s in samples),samples
    assert abs((samples[0]['x']-samples[1]['x'])-.25)<1e-4,samples
    assert abs(samples[0]['x']-samples[2]['x'])<1e-4 and abs(samples[0]['x']-samples[3]['x'])<1e-4,samples
    page.locator('#viewport').scroll_into_view_if_needed()
    page.wait_for_timeout(3500)
    page.screenshot(path=str(out/'roundtrip.png'))
    assert not errors,errors
    print('PASS rigged multi-material scene edited, undone/redone, saved/reopened/exported')
    browser.close()
server.shutdown()
