"""Real editor effects settings; no playback or audio generation/import."""
import base64, functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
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
    page.evaluate('window.NativeBridge={saveExport:(name,mime,data)=>window.exported={name,mime,data}}')
    page.locator('.scene-item').last.tap();page.select_option('#workspace','model')
    if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()
    page.select_option('#fx-preset','sparks');page.locator('#fx-life').fill('2');page.locator('#fx-life').dispatch_event('change')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    page.select_option('#gap19-examples','sculta.example.vfxtrail');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')
    page.locator('#gap19-review input').check();page.tap('#gap19-install')
    page.tap('#gap19-copy-node');expect(page.locator('#gap19-preview-report')).to_contain_text('"life": 3')
    assert float(page.input_value('#fx-life'))==2;page.tap('#gap19-cancel');assert float(page.input_value('#fx-life'))==2
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied')
    assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10
    assert page.input_value('#fx-preset')=='sparks'
    page.tap('#undo-button');assert float(page.input_value('#fx-life'))==2
    page.tap('#redo-button');assert float(page.input_value('#fx-life'))==3
    page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>window.exported?.name.endsWith(".scultaproject")')
    d=page.evaluate('window.exported');project=json.loads(base64.b64decode(d['data']))
    c=project['workspace']['effects'];assert c['life']==3 and c['trail']==10 and c['preset']=='sparks' and c['tracks']==[]
    page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d);page.wait_for_selector('.scene-item')
    if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()
    assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10
    page.locator('.scene-item').last.tap()
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    page.select_option('#gap19-examples','sculta.example.sfxduck');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview')
    expect(page.locator('#gap19-status')).to_contain_text('existing WAV track')
    assert page.locator('#gap19-run').is_disabled() and not errors,errors
    print('PASS actual Chromium VFX addon permission/inert preview, native particle life/trail control, ordered undo/redo, project export/reopen, SFX addon refuses scene without imported WAV, no audio generated or played, no page errors.')
    browser.close()
server.shutdown()
