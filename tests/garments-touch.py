"""Dress a human and a monster by touch: replace, undo, bend, unwrap, reopen, export and MCP. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
def glb(data):
    size = int.from_bytes(data[12:16], 'little')
    return json.loads(data[20:20 + size])
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b,completeMcpRequest:(id,r)=>window.mcp=r}")
    page.select_option('#workspace', 'animate')
    for panel in ['garments', 'monster', 'original-character']: page.tap(f'#{panel} > summary')

    def export(kind):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return base64.b64decode(page.evaluate('window.bytes'))
    def names(): return [n.get('name') for n in glb(export('glb'))['nodes'] if 'mesh' in n]
    def wear(kind, damage):
        page.select_option('#garment-type', kind)
        page.fill('#garment-damage', str(damage))
        page.evaluate("document.querySelector('#garment-report').textContent=''")
        page.tap('#garment-add')
        page.wait_for_function("()=>document.querySelector('#garment-report').textContent.includes('triangles')")
        return page.inner_text('#garment-report')
    def shot(name):
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        canvas.screenshot(path=str(out / name))

    page.tap('#garment-add')
    assert 'rigged' in page.inner_text('#garment-report')
    for who in ['Human', 'Demon']:
        page.once('dialog', lambda d: d.accept())
        if who == 'Human':
            page.tap('#original-create')
            page.wait_for_function("()=>document.querySelector('#inspector-output').textContent.includes('Rigged body')")
            page.evaluate("document.querySelector('#original-character').open=true")
        else:
            page.select_option('#monster-kind', 'Demon')
            page.tap('#monster-create')
            page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('Demon ready')")
        page.fill('#project-name', who)
        assert 'Trousers added' in wear('trousers', 20)
        assert 'Shirt added' in wear('shirt', 0)
        page.tap('[data-view=front]'); shot(f'garment-{who}-clean.png')
        assert 'Shirt replaced' in wear('shirt', 75)
        shot(f'garment-{who}-torn.png')
        assert names().count('Shirt') == 1
        for _ in range(2): page.tap('#undo-button')
        assert 'Shirt' not in names() and 'Trousers' in names()
        for _ in range(2): page.tap('#redo-button')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Dressed.scultaproject','',b)", base64.b64encode(saved).decode())
        page.wait_for_timeout(2500)
        assert {'Shirt', 'Trousers', 'Body'} <= set(names())
        page.locator('.scene-item', has_text='Shirt').first.click()
        assert 'Shirt replaced' in wear('shirt', 60)
        (out / f'garment-{who}.glb').write_bytes(export('roblox') if who == 'Demon' else export('glb'))
        (out / f'garment-{who}.fbx').write_bytes(export('binaryfbx'))
    page.select_option('#workspace', 'uv')
    page.tap('[data-atlas="unwrap:all"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('6 parts on one')")
    print(page.inner_text('#atlas-report'))
    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    page.evaluate("a=>{window.mcp=null;window.__scultaMcpDispatch('sculta_clothing',a,'1');}", {'type': 'trousers', 'damage': 90, 'color': '#224422', 'seed': 9})
    page.wait_for_selector('#mcp-review[open]')
    page.tap('#mcp-approve')
    page.wait_for_function('()=>!!window.mcp')
    reply = json.loads(page.evaluate('window.mcp'))
    assert reply['ok'] and reply['result']['replaced'], reply
    assert not errors, errors
    browser.close()
    print('PASS')
