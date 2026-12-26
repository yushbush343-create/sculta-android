"""Add ready-made models by touch, then undo. Run with Python Playwright and Chromium after preparing Android assets."""
import base64, functools, http.server, json, os, shutil, sys, threading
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
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    meshes = page.locator('.scene-item'); start = meshes.count()
    page.evaluate("()=>{const d=document.querySelector('#starter-models');d.open=true;d.scrollIntoView()}")
    page.wait_for_selector('#starter-grid button')
    assert page.locator('#starter-grid button').count() == 58
    assert all(b['width'] >= 48 and b['height'] >= 48 for b in [page.locator('#starter-grid button').nth(i).bounding_box() for i in (0, 57)])
    page.select_option('#starter-category', 'Spooky'); assert page.locator('#starter-grid button').count() == 6
    page.select_option('#starter-category', ''); page.fill('#starter-search', 'zzz'); assert page.inner_text('#starter-status') == 'No matching models.'
    def add(name):
        page.fill('#starter-search', name); page.locator('#starter-grid button').first.tap()
        page.wait_for_function("n=>document.querySelector('#starter-status').textContent.startsWith(n+' added')", arg=name)
    add('Windmill'); assert meshes.count() == start + 1
    add('Jack-o-lantern'); assert meshes.count() == start + 2
    assert any('Jack_o_lantern' in t for t in meshes.all_inner_texts())
    page.fill('#starter-search', '')
    if len(sys.argv) > 1:
        page.wait_for_timeout(1500); page.evaluate("document.querySelector('#starter-grid').scrollIntoView()"); page.screenshot(path=str(Path(sys.argv[1], 'panel.png')))
        page.evaluate("document.querySelector('canvas').scrollIntoView()"); page.wait_for_timeout(500); page.screenshot(path=str(Path(sys.argv[1], 'scene.png')))
    # The exported file carries the colours with it.
    page.evaluate("()=>{window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b};const f=document.querySelector('#export-format');f.value='glb';f.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#export-button').click()}")
    page.wait_for_function('()=>!!window.bytes')
    glb = base64.b64decode(page.evaluate('window.bytes')); doc = json.loads(glb[20:20 + int.from_bytes(glb[12:16], 'little')])
    assert len(doc['images']) >= 2 and all('bufferView' in i for i in doc['images']), doc.get('images')
    page.evaluate("document.querySelector('#undo-edit-button').click()")
    page.wait_for_timeout(300); assert meshes.count() == start + 1, meshes.count()
    assert not errors, errors
    browser.close()
print('ready-made models: list, filter, add, undo passed')
