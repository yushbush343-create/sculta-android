"""Real local IndexedDB asset library save through reviewed addon, no overwrite."""
import base64, functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(30000);errors=[]
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.goto('http://127.0.0.1:%d/index.html?workspace=all'%server.server_port);page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('#gap19-panel')
    page.locator('.scene-item').last.tap();page.select_option('#workspace','model')
    if not page.locator('#library').evaluate('e=>e.open'):page.locator('#library summary').first.tap()
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    def details(name,credit='Test Artist CC0'):
        page.fill('#asset-name',name);page.fill('#asset-category','Testing props');page.fill('#asset-credit',credit)
    def rows():
        return page.evaluate("""async()=>{const req=indexedDB.open('sculta-library',1);const db=await new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});try{
          const tx=db.transaction(['catalogue','models'],'readonly'),a=tx.objectStore('catalogue').getAll(),b=tx.objectStore('models').getAll();
          return await new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve(a.result.map((m,i)=>({name:m.name,kind:m.kind,credit:m.credit,category:m.category,size:m.size,bytes:b.result[i].byteLength,magic:[...new Uint8Array(b.result[i],0,4)]})));tx.onerror=()=>reject(tx.error);});
        }finally{db.close();}}""")
    details('Saved example mesh');page.select_option('#gap19-examples','sculta.example.savemesh');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission');assert rows()==[]
    page.locator('#gap19-review input').check();page.tap('#gap19-install')
    page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('Test Artist CC0');assert rows()==[]
    page.tap('#gap19-cancel');assert rows()==[]
    page.tap('#gap19-preview');details('Saved example mesh','Changed attribution');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('context changed');assert rows()==[]
    details('Saved example mesh');page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('Saved local asset Saved example mesh')
    original=rows();assert len(original)==1 and original[0]['kind']=='mesh' and original[0]['credit']=='Test Artist CC0' and original[0]['size']==original[0]['bytes'] and original[0]['magic']==[103,108,84,70],original
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('already used');assert rows()==original
    # A fresh explicit material operation writes a second valid entry.
    details('Saved example material');page.select_option('#gap19-examples','sculta.example.savematerial');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('Saved local asset Saved example material')
    all_rows=rows();assert len(all_rows)==2 and {r['kind'] for r in all_rows}=={'mesh','material'} and all(r['magic']==[103,108,84,70] for r in all_rows),all_rows
    # Genuine native library insertion exercises the addon-written mesh bytes.
    page.select_option('#asset-list','Saved example mesh');count=page.locator('.scene-item').count();page.tap('#asset-use');page.wait_for_function("n=>document.querySelectorAll('.scene-item').length>n",arg=count)
    page.tap('#undo-button');assert page.locator('.scene-item').count()==count
    page.reload();page.wait_for_selector('.scene-item');assert rows()==all_rows
    assert not errors,errors
    print('PASS actual Chromium addon asset-save consent, pure preview, changed attribution refusal, real IndexedDB GLB asset bytes, duplicate add-only refusal, material entry, native Library insertion/undo and reload.',all_rows)
    browser.close()
server.shutdown()
