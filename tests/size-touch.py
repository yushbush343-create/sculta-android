"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    scene=page.locator('.scene-item')
    page.evaluate('window.NativeBridge={saveExport:(n,m,data)=>window.bytes=atob(data).length,completeMcpRequest:(_,data)=>window.reply=JSON.parse(data)}')
    scene.last.tap()
    page.tap('#add-mirror-modifier')
    page.fill('#project-name','模型')
    page.select_option('#export-format','scultaproject')
    page.evaluate('document.querySelector("#preflight").open=true')
    page.tap('#check-export')
    page.wait_for_selector('#export-report:text-matches("bytes")',timeout=3000)
    page.tap('#export-button')
    page.wait_for_function('() => !!window.bytes')
    assert str(page.evaluate('window.bytes'))+' bytes' in page.inner_text('#export-report')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs');
        ScultaViewport.prototype.exportEditedGlb=()=>new Uint8Array(25*1024*1024)}""")
    draft=page.input_value('#code-editor')
    page.select_option('#mcp-access','review')
    page.evaluate("() => { window.reply=null; window.__scultaMcpDispatch('sculta_build',{script:'a = box(1,1,1)'},'id'); }")
    page.tap('#mcp-approve')
    page.wait_for_function("()=>!!window.reply")
    reply=page.evaluate('window.reply')
    assert not reply['ok'] and '25 MiB' in str(reply),reply
    dialogs=[]
    def respond(d):
        dialogs.append(d.message)
        if len(dialogs)==1: d.dismiss()
        else: d.accept()
    page.on('dialog',respond)
    page.tap('#reset-button')
    page.wait_for_selector('#reset-button:enabled')
    assert len(dialogs)==1 and page.input_value('#code-editor')==draft and scene.count()
    page.tap('#reset-button')
    page.wait_for_selector('#reset-button:enabled')
    # Reset asks, then warns again because this scene is too large to save as a project.
    assert len(dialogs)==3 and not page.input_value('#code-editor') and not errors
    print('Project size and replacement checks passed')
