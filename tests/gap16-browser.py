"""Actual Chromium IndexedDB, project GLB metadata, cross-tool undo and restore."""
import functools, http.server, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(30000);errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.on('dialog',lambda dialog:dialog.accept())
    page.goto('http://127.0.0.1:%s/index.html?workspace=all'%server.server_port)
    page.wait_for_selector('#gap16-panel');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
    page.locator('#gap16-panel > summary').tap();expect(page.locator('#gap16-rows input[type=checkbox]').first).to_be_visible()
    page.locator('#gap16-rows input[type=checkbox]').first.tap()
    page.fill('#gap16-value','model-audit, metal');page.tap('#gap16-tags');expect(page.locator('#toast')).to_contain_text('Scene management applied')
    page.fill('#gap16-search','model-audit');expect(page.locator('#gap16-status')).to_contain_text('1 results')
    page.tap('#undo-button');expect(page.locator('#gap16-status')).to_contain_text('0 results')
    page.tap('#redo-button');expect(page.locator('#gap16-status')).to_contain_text('1 results')
    page.fill('#gap16-description','Tagged version');page.tap('#gap16-version-save');expect(page.locator('#toast')).to_contain_text('Local project version saved')
    version1=page.locator('#gap16-versions').input_value()
    page.fill('#gap16-search','');page.fill('#gap16-value','Second tag');page.tap('#gap16-tags');expect(page.locator('#toast')).to_contain_text('Scene management applied')
    page.fill('#gap16-description','Changed version');page.tap('#gap16-version-save');expect(page.locator('#toast')).to_contain_text('Local project version saved')
    version2=page.locator('#gap16-versions').input_value()
    assert version1!=version2
    data=page.evaluate('''async ([a,b])=>{const {openVersionStore}=await import('./js/gap16-storage.mjs');const store=await openVersionStore();const first=await store.read(a),second=await store.read(b);store.close();return [first.projectId,second.projectId,second.previousVersion];}''',[version1,version2])
    assert data[0]==data[1] and data[2]==version1,data
    page.select_option('#gap16-versions',version1);page.tap('#gap16-version-restore');expect(page.locator('#toast')).to_contain_text('Verified version restored')
    page.fill('#gap16-search','model-audit');expect(page.locator('#gap16-status')).to_contain_text('1 results')
    page.fill('#gap16-description','Restored lineage');page.tap('#gap16-version-save');expect(page.locator('#toast')).to_contain_text('Local project version saved')
    version3=page.locator('#gap16-versions').input_value()
    after=page.evaluate('''async (id)=>{const {openVersionStore}=await import('./js/gap16-storage.mjs');const s=await openVersionStore();const data=await s.read(id);s.close();return data.projectId;}''',version3)
    assert after==data[0]
    # Browser persistence after reload, and the independently read version still matches identity.
    # The workspace remembers the open panel, so it must reopen with its versions listed.
    page.reload();page.wait_for_selector('#run-button:enabled');expect(page.locator('#gap16-panel')).to_have_attribute('open','');expect(page.locator('#gap16-version-status')).to_contain_text('3 verified local versions')
    page.select_option('#gap16-versions',version1);page.tap('#gap16-version-restore');expect(page.locator('#toast')).to_contain_text('Verified version restored')
    page.fill('#gap16-search','model-audit');expect(page.locator('#gap16-status')).to_contain_text('1 results')
    assert not errors,errors
    if os.getenv('SCULTA_GAP16_SCREENSHOT'):page.screenshot(path=os.environ['SCULTA_GAP16_SCREENSHOT'])
    print('actual Chromium mobile viewport: scene tags, filter, undo/redo, 3 version snapshots w/stable project identity and parent, restore on refresh; no page exceptions')
    browser.close()
server.shutdown()
