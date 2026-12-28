"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import os, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    def start():
        page = browser.new_page(viewport={'width':390,'height':844}, has_touch=True)
        page.set_default_timeout(90000)
        page.on('dialog', lambda d:d.accept())
        # Serve only bundled application files, including lazy modules, from disk.
        def local(route):
            from urllib.parse import urlparse
            u = urlparse(route.request.url)
            file = (assets / u.path.lstrip('/')).resolve()
            if u.hostname == 'localhost' and file.is_relative_to(assets) and file.is_file():
                route.fulfill(path=file)
            else:
                route.abort()
        page.route('**/*', local)
        page.goto('http://localhost/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        return page
    page=start()
    identity=page.evaluate("""async()=>{
      const {openProductionMediaStore}=await import('./js/production-media-store.mjs');
      const db=await openProductionMediaStore();
      const canvas=document.createElement('canvas');canvas.width=canvas.height=2;
      const blob=await new Promise(r=>canvas.toBlob(r));
      const hash=await db.put(new Uint8Array(await blob.arrayBuffer()),'image/png');db.close();
      __gap14.context.aiMediaHost().setSequence({version:1,assets:[{id:'still',hash,kind:'image',duration:720000}],tracks:[]});
      window.NativeBridge={saveExport:(name,mime,data)=>window.saved={name,data}};
      return hash;
    }""")
    page.locator('#preflight > summary').tap()
    page.locator('#quality > summary').tap()
    page.locator('#quality summary',has_text='Delivery and recovery').tap()
    page.locator('#q-portable').tap()
    page.wait_for_function("()=>window.saved || !document.querySelector('#q-portable').disabled")
    saved=page.evaluate('window.saved')
    assert saved, page.locator('#q-output').inner_text()
    page.context.close()
    page=start()
    probe="""async hash=>{
      const {openProductionMediaStore}=await import('./js/production-media-store.mjs');
      const store=await openProductionMediaStore();
      const row=await store.get(hash);store.close();
      return row && [row.mime,row.size];
    }"""
    assert page.evaluate(probe,identity) is None
    page.evaluate("s=>window.onNativeImport(s.name,'',s.data)",saved)
    page.wait_for_function("()=>__gap14.context.aiMediaHost().getSequence().assets.length===1")
    row=page.evaluate(probe,identity)
    assert row and row[0]=='image/png' and row[1]>0
    assert page.evaluate("()=>__gap14.context.aiMediaHost().getSequence().assets[0].hash")==identity
    print('PASS fresh storage, local assets only',row)
    page.context.close()

    # An imported mesh resource travels too, so the script still builds on a clean installation.
    import base64
    cube='''v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n'''
    names="()=>new Promise((ok,no)=>{const r=indexedDB.open('sculta-mobile-assets');r.onerror=()=>no(r.error);r.onsuccess=()=>{const q=r.result.transaction('meshes').objectStore('meshes').getAllKeys();q.onsuccess=()=>{r.result.close();ok(q.result)}}})"
    forget="()=>new Promise((ok,no)=>{const r=indexedDB.open('sculta-mobile-assets');r.onsuccess=()=>{const t=r.result.transaction('meshes','readwrite');t.objectStore('meshes').clear();t.oncomplete=()=>{r.result.close();ok()};t.onerror=()=>no(t.error)}})"
    page=start()
    page.evaluate("d=>window.onNativeImport('cube.obj','',d)",base64.b64encode(cube.encode()).decode())
    page.wait_for_function("()=>document.querySelector('#code-editor').value.includes('cube')")
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    def panel(page):
        page.evaluate("()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.saved={name,data}};for(let e=document.querySelector('#q-depends');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    def tap(page,name):
        page.locator('#q-'+name).tap(); page.wait_for_function("n=>!document.querySelector('#q-'+n).disabled",arg=name); return page.locator('#q-output').inner_text()
    panel(page); report=tap(page,'depends'); print(report); assert 'cube.obj' in report and 'available' in report and 'BLOCKED' not in report
    box=page.locator('#q-depends').bounding_box(); assert box['height']>=44 and box['x']+box['width']<=390, box
    page.evaluate('()=>{window.saved=null}'); tap(page,'portable'); page.wait_for_function('()=>window.saved'); saved=page.evaluate('window.saved')
    assert base64.b64decode(saved['data'])[:5]==b'SCPM2'
    page.evaluate(forget); report=tap(page,'depends'); assert 'BLOCKED' in report and 'missing' in report, report
    page.evaluate('()=>{window.saved=null}'); report=tap(page,'portable'); assert 'Missing source cube.obj' in report and page.evaluate('window.saved') is None, report
    page.context.close(); page=start(); assert page.evaluate(names)==[]
    page.evaluate("s=>window.onNativeImport(s.name,'',s.data)",saved)
    page.wait_for_function("()=>document.querySelector('#code-editor').value.includes('cube')")
    assert page.evaluate(names)==['cube.obj']
    page.wait_for_selector('#run-button:enabled'); page.evaluate("()=>document.querySelector('#run-button').click()"); page.wait_for_timeout(1500); page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    panel(page); report=tap(page,'depends'); assert 'BLOCKED' not in report and 'available' in report, report
    print('PASS mesh resource recovered on clean storage')
    browser.close()
