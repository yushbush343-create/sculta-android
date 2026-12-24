"""Actual editor local version archive via reviewed SDK; no external network."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
print('Server ready',flush=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    print('Chromium launched',flush=True)
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(30000);errors=[]
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.goto('http://127.0.0.1:%d/index.html'%server.server_port,wait_until='domcontentloaded')
    print('DOM loaded',flush=True)
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('#gap19-panel')
    page.select_option('#workspace','model')
    if not page.locator('#gap16-panel').evaluate('e=>e.open'):page.locator('#gap16-panel summary').first.tap()
    expect(page.locator('#gap16-version-status')).to_contain_text('verified local versions')
    page.fill('#gap16-description','Reviewed snapshot')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    def count():
        return page.evaluate("""async()=>{const {openVersionStore}=await import('./js/gap16-storage.mjs');const s=await openVersionStore();try{return (await s.list()).length;}finally{s.close()}}""")
    old=count();page.select_option('#gap19-examples','sculta.example.saveversion');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission');assert count()==old
    page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('Reviewed snapshot');assert count()==old
    page.fill('#gap16-description','Changed after preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('context changed');assert count()==old
    page.fill('#gap16-description','Reviewed snapshot');page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('Saved local project version')
    assert count()==old+1
    version=page.locator('#gap16-versions').input_value()
    report=page.evaluate("""async(id)=>{const {openVersionStore}=await import('./js/gap16-storage.mjs');const s=await openVersionStore();try{const v=await s.read(id);return {id:v.entry.id,description:v.entry.description,projectId:v.projectId,bytes:v.projectBytes.length};}finally{s.close()}}""",version)
    assert report['description']=='Reviewed snapshot' and report['bytes']>100,report
    page.reload();page.wait_for_selector('#run-button:enabled');assert count()==old+1
    assert not errors,errors
    print('PASS real editor addon version consent, pure preview, stale note rejected, checksum-verified project version persisted after reload, no page errors.',report,flush=True)
    browser.close()
server.shutdown()
