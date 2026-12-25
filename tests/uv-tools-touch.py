"""Unwrap rigged characters by touch: undo, checker, painted map, project reopen, exports and MCP. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, io, json, os, shutil, threading
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

def glb(data):
    size = int.from_bytes(data[12:16], 'little')
    return json.loads(data[20:20 + size]), data[28 + size:]

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.evaluate("document.querySelector('#toast').hidden=true")  # the message sits over the model and would show in the picture checks
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("""window.NativeBridge={saveExport:(n,m,b)=>{window.saved=n;window.bytes=b},completeMcpRequest:(id,r)=>window.mcp=r,
      chooseTexture:()=>window.onNativeTextureImport('painted.png','image/png',window.painted)}""")
    report = lambda: page.inner_text('#atlas-report')

    def export(kind):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return base64.b64decode(page.evaluate('window.bytes'))

    def save(action):
        page.evaluate('window.bytes=null')
        page.tap(f'[data-atlas="{action}"]')
        page.wait_for_function('()=>!!window.bytes')
        return Image.open(io.BytesIO(base64.b64decode(page.evaluate('window.bytes')))).convert('RGBA')

    def shot(name):
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        data = canvas.screenshot(path=str(out / name))
        return Image.open(io.BytesIO(data)).convert('RGB')

    def difference(a, b):
        return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3

    # An ordinary static model first, including a component edit after undo.
    page.select_option('#workspace', 'uv')
    page.tap('[data-atlas="unwrap:all"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('islands')")
    print(report())
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('pairs · 0')")
    page.tap('#undo-button')
    page.tap('[data-atlas="unwrap:selected"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('1 part on')")

    page.select_option('#workspace', 'animate')
    page.tap('#monster summary')
    page.once('dialog', lambda d: d.accept())
    page.tap('#monster-create')
    page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('ready')")
    page.tap('[data-view=iso]')
    page.select_option('#workspace', 'uv')
    before = shot('uv-before.png')
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('no UVs')")

    page.tap('[data-atlas="unwrap:all"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('islands')")
    print(report())
    assert '4 parts on one 1024 px map' in report()
    after = shot('uv-after.png')
    assert difference(before, after) < 1.5, difference(before, after)
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('pairs · 0 across 4 parts')")
    page.locator('#uv-tools').screenshot(path=str(out / 'uv-panel.png'))

    page.tap('#atlas-checker')
    checked = shot('uv-checker.png')
    assert difference(after, checked) > 1
    doc, _ = glb(export('roblox'))
    assert len(doc['images']) == 1, 'checker must not be exported'
    page.tap('#atlas-checker')

    # Undo returns to vertex colors, redo to the texture.
    page.tap('#undo-button')
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('no UVs')")
    page.tap('#redo-button')
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('pairs · 0')")

    template, texture = save('template'), save('texture')
    assert template.size == texture.size == (1024, 1024)
    assert template.getextrema()[3] == (0, 255) and texture.getextrema()[3] == (255, 255)
    texture.save(out / 'uv-texture.png')
    painted = Image.new('RGB', (1024, 1024), '#20c040')
    buffer = io.BytesIO(); painted.save(buffer, 'PNG')
    page.evaluate('b=>window.painted=b', base64.b64encode(buffer.getvalue()).decode())
    page.tap('[data-atlas="load"]')
    page.wait_for_timeout(800)
    assert save('texture').getpixel((500, 500))[:3] == (32, 192, 64)
    doc, _ = glb(export('roblox'))
    assert len(doc['images']) == 1, 'all parts keep one shared map'
    page.tap('#undo-button')
    assert save('texture').getpixel((500, 500)) == texture.getpixel((500, 500))

    saved = export('scultaproject')
    page.evaluate("b=>window.onNativeImport('Monster.scultaproject','',b)", base64.b64encode(saved).decode())
    page.wait_for_timeout(2500)
    page.select_option('#workspace', 'uv')
    if not page.locator('.scene-item.selected, .scene-item[aria-selected=true]').count():
        page.locator('.scene-item', has_text='Body').first.click()
    page.tap('[data-atlas="check"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('across 4 parts')")
    page.select_option('#workspace', 'animate')
    page.select_option('#rig-bone', 'LeftForearm')
    page.tap('#rig-keyframe')
    page.fill('#animation-time', '1')
    page.fill('#rig-rotate-x', '35')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    page.fill('#animation-time', '0')
    data = export('roblox')
    doc, _ = glb(data)
    for mesh in doc['meshes']:
        attributes = mesh['primitives'][0]['attributes']
        assert 'TEXCOORD_0' in attributes and 'COLOR_0' not in attributes and 'WEIGHTS_0' in attributes, attributes
    assert 'No UV' not in page.inner_text('#export-report')
    (out / 'uv-Crawler.glb').write_bytes(data)
    (out / 'uv-Crawler.fbx').write_bytes(export('binaryfbx'))

    # A second unwrap keeps the texture's look at another size.
    page.select_option('#workspace', 'uv')
    page.select_option('#atlas-size', '512')
    page.tap('[data-atlas="unwrap:all"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('512 px')")

    # R15 blocky character through reviewed MCP.
    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    def mcp(name, args):
        page.evaluate("([n,a])=>{window.mcp=null;window.__scultaMcpDispatch(n,a,'1');}", [name, args])
        page.wait_for_selector('#mcp-review[open]')
        page.tap('#mcp-approve')
        page.wait_for_function('()=>!!window.mcp')
        reply = json.loads(page.evaluate('window.mcp'))
        assert reply['ok'], reply
        return reply['result']
    mcp('sculta_blocky_character', {'style': 'Brute', 'scale': 100})
    result = mcp('sculta_unwrap', {'target': 'all', 'size': 512})
    print(result)
    assert result['parts'] == 15 and not result['skipped']
    data = export('roblox')
    (out / 'uv-Brute.glb').write_bytes(data)
    (out / 'uv-Brute.fbx').write_bytes(export('binaryfbx'))
    assert len(glb(data)[0]['images']) == 1
    page.tap('#undo-button')
    assert not errors, errors
    browser.close()
    print('PASS')
