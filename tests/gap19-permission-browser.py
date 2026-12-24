"""Mobile browser addon permission, synthetic native picker/handoff only.
No external navigation, no network request beyond the loopback editor server.
"""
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
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(10000);expect.set_options(timeout=10000)
    errors=[];external=[];base='http://127.0.0.1:%d/'%server.server_port
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.on('dialog',lambda d:d.accept())
    def route(r):
        if r.request.url.startswith(base):r.continue_()
        else:external.append(r.request.url);r.abort()
    page.route('**/*',route)
    page.goto(base+'index.html',wait_until='domcontentloaded');print('DOM loaded',flush=True)
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.linkCalls=[];window.importCalls=0;window.NativeBridge={openAddonDocumentation:u=>window.linkCalls.push(u),chooseImport:()=>window.importCalls++}")
    page.select_option('#workspace','model');page.wait_for_selector('#gap19-panel',state='attached')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    def review(example):
        page.select_option('#gap19-examples',example);page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    def install():
        page.locator('#gap19-review input').check();page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('saved')
    def calls():
        return page.evaluate('({links:window.linkCalls,files:window.importCalls})')
    empty={'links':[],'files':0}
    print('network review',flush=True);review('sculta.example.documentation')
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission');assert calls()==empty
    install();page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('https://docs.blender.org/manual/en/latest/')
    assert calls()==empty;page.fill('#gap19-origin-confirm','https://wrong.example.org');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('exact reviewed HTTPS origin');assert calls()==empty
    print('network exact consent and no network request',flush=True)
    page.tap('#gap19-preview');page.fill('#gap19-origin-confirm','https://docs.blender.org');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('handoff requested')
    assert calls()=={'links':['https://docs.blender.org/manual/en/latest/'],'files':0}
    page.tap('#gap19-preview');page.locator('#gap19-panel button',has_text='Revoke network.open').tap();assert page.locator('#gap19-run').is_disabled()
    page.tap('#gap19-preview');expect(page.locator('#gap19-status')).to_contain_text('permission denied')
    assert len(calls()['links'])==1
    print('file chooser review',flush=True);review('sculta.example.import')
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission');assert calls()['files']==0
    install();page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('chooser');assert calls()['files']==0
    page.tap('#gap19-cancel');assert calls()['files']==0
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('File chooser requested');assert calls()['files']==1
    page.tap('#gap19-preview');page.locator('#gap19-panel button',has_text='Revoke file.import').tap();page.tap('#gap19-preview');expect(page.locator('#gap19-status')).to_contain_text('permission denied');assert calls()['files']==1
    print('synthetic native import review',flush=True)
    pkg=page.evaluate("""async()=>{const {addonExamples}=await import('./js/gap19-examples.mjs');const {sealAddon}=await import('./js/gap19-sdk.mjs');const text=JSON.stringify(await sealAddon(addonExamples().find(m=>m.id==='sculta.example.lift')));const raw=new TextEncoder().encode(text);return btoa(String.fromCharCode(...raw));}""")
    page.evaluate("b=>window.onNativeImport('approved.scultaaddon','application/json',b)",pkg)
    page.wait_for_selector('#gap19-review:visible');assert page.locator('#gap19-review input:checked').count()==0
    assert not any('Lift' in text for text in page.locator('#gap19-installed option').all_text_contents())
    page.tap('#gap19-reject');assert not page.locator('#gap19-review').is_visible()
    assert not errors,errors;assert not external,external
    print('PASS actual mobile browser permission review, exact origin confirmation, synthetic native handoff, file picker dry run/cancel/revoke, native addon admission review only; no external network and zero page errors.',flush=True)
    browser.close()
server.shutdown()
