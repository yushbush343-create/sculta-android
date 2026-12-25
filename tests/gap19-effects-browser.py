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
    page.set_default_timeout(10000);expect.set_options(timeout=10000);errors=[]
    page.on('dialog',lambda d:(print('DIALOG',d.type,d.message[:120],flush=True),d.accept()))
    page.on('console',lambda m:print('CONSOLE',m.type,m.text[:160],flush=True) if m.type=='error' else None)
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.goto('http://127.0.0.1:%d/index.html?workspace=all'%server.server_port,wait_until='domcontentloaded')
    print('DOM loaded',flush=True)
    print('wait scene',flush=True);page.wait_for_selector('.scene-item');print('scene ready',flush=True);page.wait_for_selector('#run-button:enabled');print('engine ready',flush=True);page.wait_for_selector('#gap19-panel',state='attached');print('addon attached',flush=True)
    print("step 22: page.evaluate('window.NativeBridge={saveExport:(name,mime,data)=>window.exported={name,mime,data}}')",flush=True)
    page.evaluate('window.NativeBridge={saveExport:(name,mime,data)=>window.exported={name,mime,data}}')
    print("step 23: page.locator('.scene-item').last.tap();page.select_option('#workspace','render')",flush=True)
    page.locator('.scene-item').last.tap();page.select_option('#workspace','render')
    print("step 24: if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()",flush=True)
    if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()
    print("step 25: page.select_option('#fx-preset','sparks');page.locator('#fx-life').fill('2');page.locator('#fx-life'",flush=True)
    page.select_option('#fx-preset','sparks');page.locator('#fx-life').fill('2');page.locator('#fx-life').dispatch_event('change')
    print("step 26: if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first",flush=True)
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    print("step 27: page.select_option('#gap19-examples','sculta.example.vfxtrail');page.tap('#gap19-review-example');pa",flush=True)
    page.select_option('#gap19-examples','sculta.example.vfxtrail');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    print("step 28: page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')",flush=True)
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')
    print("step 29: page.locator('#gap19-review input').check();page.tap('#gap19-install')",flush=True)
    page.locator('#gap19-review input').check();page.tap('#gap19-install')
    print('step 30: page.tap(\'#gap19-copy-node\');expect(page.locator(\'#gap19-preview-report\')).to_contain_text(\'"life": ',flush=True)
    page.tap('#gap19-copy-node');expect(page.locator('#gap19-preview-report')).to_contain_text('"life": 3')
    print("step 31: assert float(page.input_value('#fx-life'))==2;page.tap('#gap19-cancel');assert float(page.input_valu",flush=True)
    assert float(page.input_value('#fx-life'))==2;page.tap('#gap19-cancel');assert float(page.input_value('#fx-life'))==2
    print("step 32: page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_t",flush=True)
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied')
    print("step 33: assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10",flush=True)
    assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10
    print("step 34: assert page.input_value('#fx-preset')=='sparks'",flush=True)
    assert page.input_value('#fx-preset')=='sparks'
    print("step 35: page.tap('#undo-button');assert float(page.input_value('#fx-life'))==2",flush=True)
    page.tap('#undo-button');assert float(page.input_value('#fx-life'))==2
    print("step 36: page.tap('#redo-button');assert float(page.input_value('#fx-life'))==3",flush=True)
    page.tap('#redo-button');assert float(page.input_value('#fx-life'))==3
    print("step 37: page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_functi",flush=True)
    page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>window.exported?.name.endsWith(".scultaproject")')
    print("step 38: d=page.evaluate('window.exported');project=json.loads(base64.b64decode(d['data']))",flush=True)
    d=page.evaluate('window.exported');project=json.loads(base64.b64decode(d['data']))
    print("step 39: c=project['workspace']['effects'];assert c['life']==3 and c['trail']==10 and c['preset']=='sparks' a",flush=True)
    c=project['workspace']['effects'];assert c['life']==3 and c['trail']==10 and c['preset']=='sparks' and c['tracks']==[]
    print("step 40: page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d);page.wait_for_selector('.scene-ite",flush=True)
    page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d);page.wait_for_selector('.scene-item')
    print("step 41: if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()",flush=True)
    if not page.locator('#effects').evaluate('e=>e.open'):page.locator('#effects summary').first.tap()
    print("step 42: assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10",flush=True)
    assert float(page.input_value('#fx-life'))==3 and int(page.input_value('#fx-trail'))==10
    print("step 43: page.locator('.scene-item').last.tap()",flush=True)
    page.locator('.scene-item').last.tap()
    print("step 44: if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first",flush=True)
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    print("step 45: page.select_option('#gap19-examples','sculta.example.sfxduck');page.tap('#gap19-review-example');pag",flush=True)
    page.select_option('#gap19-examples','sculta.example.sfxduck');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    print("step 46: page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview')",flush=True)
    page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview')
    print("step 47: expect(page.locator('#gap19-status')).to_contain_text('existing WAV track')",flush=True)
    expect(page.locator('#gap19-status')).to_contain_text('existing WAV track')
    print("step 48: assert page.locator('#gap19-run').is_disabled() and not errors,errors",flush=True)
    assert page.locator('#gap19-run').is_disabled() and not errors,errors
    print('PASS actual Chromium VFX addon permission/inert preview, native particle life/trail control, ordered undo/redo, project export/reopen, SFX addon refuses scene without imported WAV, no audio generated or played, no page errors.')
    browser.close()
server.shutdown()
