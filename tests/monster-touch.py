"""Create, pose, reopen and export every monster by touch, then through reviewed MCP. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b,completeMcpRequest:(id,r)=>window.mcp=r}")
    page.select_option('#workspace', 'animate')
    page.tap('#monster summary')

    def export(kind):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        page.tap('#export-button')
        page.wait_for_function("()=>!!window.bytes||document.querySelector('#export-report').textContent.includes('Fix')")
        return base64.b64decode(page.evaluate('window.bytes'))

    page.once('dialog', lambda d: d.dismiss())
    page.tap('#monster-create')
    page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('Cancelled')")
    for kind in ['Crawler', 'Hound', 'Demon', 'Faceless', 'Spectre', 'Spider']:
        page.select_option('#monster-kind', kind)
        page.once('dialog', lambda d: d.accept())
        page.tap('#monster-create')
        page.wait_for_function("k=>document.querySelector('#monster-report').textContent.includes(k+' ready')", arg=kind)
        print(page.inner_text('#monster-report'))
        page.fill('#project-name', kind)
        page.tap('[data-view=iso]')
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        canvas.screenshot(path=str(out / f'monster-{kind}.png'))
        page.select_option('#rig-bone', 'LeftForearm')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '1')
        page.fill('#rig-rotate-x', '35')
        page.tap('#rig-apply-rotation')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '0')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Monster.scultaproject','',b)", base64.b64encode(saved).decode())
        page.wait_for_selector('#rig-bone:enabled')
        assert page.locator('#rig-bone option[value=Head]').count() == 1
        for fmt, ext in [('roblox', 'glb'), ('binaryfbx', 'fbx')]:
            (out / f'monster-{kind}.{ext}').write_bytes(export(fmt))
    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    page.evaluate("a=>{window.mcp=null;window.__scultaMcpDispatch('sculta_monster',a,'1');}", {'kind': 'Crawler', 'size': 80, 'bulk': 90, 'detail': 'game', 'skin': '#778877'})
    page.wait_for_selector('#mcp-review[open]')
    page.tap('#mcp-approve')
    page.wait_for_function('()=>!!window.mcp')
    reply = json.loads(page.evaluate('window.mcp'))
    assert reply['ok'] and reply['result']['name'] == 'Crawler', reply
    assert not errors, errors
    browser.close()
    print('PASS')
