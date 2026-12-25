"""Create, recolor, pose, reopen and export a blocky character by touch. Needs prepared assets and Playwright Chromium."""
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
    page.set_default_timeout(30000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b,completeMcpRequest:(id,r)=>window.mcp=r}")
    page.select_option('#workspace', 'animate')
    page.tap('#r15 summary')
    assert not page.is_visible('#r15-colors')

    def export(kind):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return base64.b64decode(page.evaluate('window.bytes'))

    for style in ['Classic', 'Slim', 'Brute', 'Toon']:
        page.select_option('#r15-kind', style)
        assert page.is_visible('#r15-colors')
        if style == 'Classic': page.fill('#r15-shirt', '#cc2222')
        page.once('dialog', lambda d: d.accept())
        page.evaluate("document.querySelector('#r15-report').textContent=''")
        page.tap('#r15-create')
        page.wait_for_function("()=>document.querySelector('#r15-report').textContent.includes('15/15')")
        assert 'No structural issues' in page.inner_text('#r15-report'), page.inner_text('#r15-report')
        page.fill('#project-name', 'Blocky' + style)
        page.tap('[data-view=front]')
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(400)
        canvas.screenshot(path=str(out / f'blocky-{style}.png'))
        page.tap('#r15-rig')
        page.select_option('#rig-bone', 'LeftLowerArm')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '1')
        page.fill('#rig-rotate-x', '-90')
        page.tap('#rig-apply-rotation')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '0')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Blocky.scultaproject','',b)", base64.b64encode(saved).decode())
        page.wait_for_selector('#rig-bone:enabled')
        page.tap('#r15-check')
        assert 'No structural issues' in page.inner_text('#r15-report')
        for kind, ext in [('roblox', 'glb'), ('binaryfbx', 'fbx')]:
            (out / f'blocky-{style}.{ext}').write_bytes(export(kind))

    # MCP: read-only by default, then reviewed on the phone, then rolled back.
    call = "a=>{window.mcp=null;window.__scultaMcpDispatch('sculta_blocky_character',a,'1');}"
    args = {'style': 'Slim', 'scale': 110, 'hair': '#eeeeee'}
    page.evaluate(call, args)
    page.wait_for_function('()=>!!window.mcp')
    assert 'read-only' in page.evaluate('window.mcp')
    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    page.evaluate(call, args)
    page.wait_for_selector('#mcp-review[open]')
    page.tap('#mcp-approve')
    page.wait_for_function('()=>!!window.mcp')
    reply = json.loads(page.evaluate('window.mcp'))
    assert reply['ok'] and reply['result']['name'] == 'BlockySlim' and reply['result']['errors'] == [], reply
    page.evaluate("()=>{window.mcp=null;window.__scultaMcpDispatch('sculta_rollback',{},'2');}")
    page.wait_for_selector('#mcp-review[open]')
    page.tap('#mcp-approve')
    page.wait_for_function('()=>!!window.mcp')
    assert json.loads(page.evaluate('window.mcp'))['result'] == {'restored': True}, page.evaluate('window.mcp')
    page.tap('#r15-check')
    assert '5.29 studs' in page.inner_text('#r15-report') and 'No structural issues' in page.inner_text('#r15-report'), page.inner_text('#r15-report')
    assert not errors, errors
    browser.close()
    print('PASS')
