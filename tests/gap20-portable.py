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
    browser.close()
