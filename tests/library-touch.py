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
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.set_default_timeout(25000)
    assert page.evaluate("""()=>[...document.querySelectorAll('input,select,textarea,button')].every(t=>
        t.labels?.length||t.getAttribute('aria-label')||t.getAttribute('aria-labelledby')||t.title||
        (t.tagName==='BUTTON'&&t.textContent.trim()))""")
    page.evaluate("NativeBridge.sampleDeviceLoad=()=>'102400,2'")
    page.select_option('#workspace','render')
    page.tap('#performance summary')
    page.tap('#perf-sample')
    assert '100 MiB' in page.inner_text('#perf-samples')
    def library():
        page.select_option('#workspace','model')
        page.locator('.scene-item').last.tap()
        page.tap('#library summary')
    library()
    page.fill('#asset-credit','Test artist CC0')
    for kind in ['mesh','material']:
        page.fill('#asset-name',kind+' sample')
        page.tap('#asset-save-'+kind)
        page.wait_for_function("s=>document.querySelector('#asset-status').textContent.includes(s)",arg=kind+' sample saved')
    page.tap('#asset-save-material')
    page.wait_for_function("()=>document.querySelector('#asset-status').textContent.includes('already')")
    page.reload()
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.fill('#code-editor','NewBox = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_function("()=>document.querySelector('#scene-list').textContent.includes('NewBox')")
    library()
    page.fill('#asset-search','artist')
    page.wait_for_function("()=>document.querySelector('#asset-list').options.length===2")
    page.select_option('#asset-list','mesh sample')
    page.wait_for_selector('#asset-preview')
    assert 'Test artist' in page.inner_text('#asset-info')
    count=page.locator('.scene-item').count()
    page.tap('#asset-use')
    page.wait_for_function("n=>document.querySelectorAll('.scene-item').length>n",arg=count)
    page.tap('#undo-button')
    page.wait_for_function("n=>document.querySelectorAll('.scene-item').length===n",arg=count)
    page.tap('#redo-button')
    page.wait_for_function("n=>document.querySelectorAll('.scene-item').length>n",arg=count)
    page.tap('#add-mirror-modifier')
    assert page.inner_text('#modifier-count')=='1 MODIFIER'
    page.tap('#undo-button')
    page.select_option('#asset-list','material sample')
    page.tap('#asset-use')
    page.wait_for_function("()=>document.querySelector('#asset-status').textContent.includes('applied')")
    page.fill('#project-name','Reused')
    saved=export('scultaproject')
    page.once('dialog',lambda d:d.accept())
    page.tap('#asset-delete')
    page.wait_for_function("()=>document.querySelector('#asset-list').options.length===1")
    page.fill('#project-name','Temporary')
    page.evaluate("b=>window.onNativeImport('reused.scultaproject','',b)",saved)
    page.wait_for_function("()=>document.querySelector('#project-name').value==='Reused'")
    page.wait_for_selector('#run-button:enabled')
    assert page.locator('.scene-item').count()>count
    assert not errors
    print('PASS')
