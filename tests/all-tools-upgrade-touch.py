"""Shape modifiers, brush edges and blend modes by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, functools, http.server, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    def shot(name):
        data = call('render')['data']
        if folder: (folder / name).write_bytes(base64.b64decode(data))
        return data
    def facts():
        item = [x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh'][-1]
        return item['vertices'], item['triangles'], call('ai_object_inspect', {'id': item['id']})
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    page.select_option('#workspace', 'model'); page.locator('.scene-item').last.tap()
    cards = page.locator('.modifier-card'); plain = shot('m-plain.png'); seen = {plain}; shape = facts()
    for name in ['twist', 'bend', 'taper', 'wave', 'noise', 'spherify', 'ring', 'wireframe']:
        button = page.locator(f'#add-{name}-modifier'); button.scroll_into_view_if_needed(); size = button.bounding_box()
        assert size['height'] >= 44, (name, size)
        button.tap(); page.wait_for_function("()=>document.querySelectorAll('.modifier-card').length===1")
        if name == 'twist':
            assert cards.locator('[data-modifier-prop=axis]').input_value() == 'x' # the long side
            angle = cards.locator('[data-modifier-prop=angle]'); angle.fill('-180'); angle.blur()
            assert cards.locator('[data-modifier-prop=angle]').input_value() == '-180'
            if folder: page.screenshot(path=str(folder / 'panel.png'))
        picture = shot(f'm-{name}.png'); assert picture not in seen, name; seen.add(picture)
        cards.locator('[data-modifier-action=remove]').tap(); page.wait_for_function("()=>!document.querySelector('.modifier-card')")
    shot('m-back.png'); assert facts() == shape, (facts(), shape) # pictures differ by outline pixels, so compare the mesh
    item = [x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh'][-1]['id']; call('select', {'id': item})
    ask = {'id': item, 'action': 'add', 'type': 'bend'}
    plan = call('ai_modifier_plan', ask); call('ai_modifier_apply', {**ask, 'token': plan['token']}); assert cards.count() == 1
    ask = {'id': item, 'action': 'change', 'modifier': cards.get_attribute('data-modifier-id'), 'changes': '{"axis":"z","angle":-120}'}
    plan = call('ai_modifier_plan', ask); call('ai_modifier_apply', {**ask, 'token': plan['token']})
    assert cards.locator('[data-modifier-prop=angle]').input_value() == '-120'
    page.locator('#apply-modifiers').tap(); page.wait_for_function("()=>!document.querySelector('.modifier-card')")
    ops = page.evaluate("()=>{const c=document.createElement('canvas').getContext('2d');return [...document.querySelectorAll('#uv-blend option')].filter(o=>{c.globalCompositeOperation='copy';c.globalCompositeOperation=o.value;return c.globalCompositeOperation!==o.value}).map(o=>o.value)}")
    assert ops == [], ops
    page.select_option('#workspace', 'all'); page.locator('#sculpt-mode-toggle').tap()
    for value in ['sphere', 'sharp', 'spike', 'flat']:
        page.select_option('#sculpt-falloff', value); assert page.locator('#sculpt-falloff').input_value() == value
    assert not errors, errors
    print('shape modifiers, brush edges, blends: passed')
    browser.close()
