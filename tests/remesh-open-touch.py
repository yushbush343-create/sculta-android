"""Voxel remesh of an open library model by touch: add Castle, preview at the finest grid, apply, undo."""
import functools, http.server, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'THREE' in m.text else None)
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("()=>{const d=document.querySelector('#starter-models');d.open=true;d.scrollIntoView()}")
    page.fill('#starter-search', 'Castle'); page.locator('#starter-grid button').first.tap()
    page.wait_for_function("()=>document.querySelector('#starter-status').textContent.startsWith('Castle added')")
    page.evaluate("()=>{for(let e=document.querySelector('#remesh-open');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    page.locator('#remesh-open').scroll_into_view_if_needed(); page.locator('#remesh-open').tap()
    page.select_option('#remesh-density', '128'); page.fill('#remesh-budget', '80000')
    page.locator('#remesh-preview').tap()
    page.wait_for_function("()=>{const r=document.querySelector('#remesh-result');return r.dataset.error==='true'||/triangles/.test(r.textContent)}", timeout=90000)
    text = page.inner_text('#remesh-result'); print(text)
    assert 'closed into solids' in text and page.get_attribute('#remesh-result', 'data-error') == 'false'
    if len(sys.argv) > 1: page.screenshot(path=str(Path(sys.argv[1], 'remesh.png')))
    page.locator('#remesh-apply').tap()
    page.wait_for_function("()=>!document.querySelector('#remesh-dialog').open")
    if len(sys.argv) > 1: page.evaluate("document.querySelector('#sheet-scroll').scrollTo(0,0)"); page.wait_for_timeout(800); page.screenshot(path=str(Path(sys.argv[1], 'applied.png')))
    page.evaluate("document.querySelector('#undo-edit-button').click()")
    page.locator('#remesh-open').tap()
    assert '5659 triangles' in page.inner_text('#remesh-plan')
    assert not errors, errors
    print('PASS open Castle remeshed at 128 cells, applied and undone')
    browser.close()
