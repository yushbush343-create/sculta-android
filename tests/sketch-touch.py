"""Draw to 3D, extra shapes and three modifiers by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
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
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    page.evaluate("()=>{const d=document.querySelector('#sketch');d.open=true;d.scrollIntoView()}")
    meshes = lambda: [x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh']
    before = len(meshes()); pad = page.locator('#sketch-pad'); touch = page.context.new_cdp_session(page)
    def tap(button, words=None):
        page.evaluate("()=>document.querySelector('#sketch-status').textContent=''"); page.locator(f'#sketch-{button}').tap()
        if words:
            try: page.wait_for_function("w=>document.querySelector('#sketch-status').textContent.includes(w)", arg=words, timeout=8000)
            except Exception: raise AssertionError((button, words, page.locator("#sketch-status").text_content()))
    def draw(*points):
        pad.scroll_into_view_if_needed(); b = pad.bounding_box(); at = [{'x': b['x'] + x * b['width'], 'y': b['y'] + y * b['height']} for x, y in points]
        for i, p in enumerate(at): touch.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart', 'touchPoints': [p]})
        touch.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        assert pad.bounding_box()['y'] == b['y'], 'drawing must not scroll the page'
    tap('draw', 'Draw something first')
    page.locator('#sketch-mirror').check(); page.fill('#sketch-radius', '6')
    draw((.5, .35), (.5, .65)); draw((.5, .42), (.35, .45), (.2, .3)); draw((.5, .65), (.4, .92)); page.fill('#sketch-radius', '7'); draw((.5, .2), (.5, .22)); draw((.42, .1), (.45, .16))
    pad.scroll_into_view_if_needed()
    if folder: page.screenshot(path=str(folder / 'pad.png'))
    tap('draw', 'Drawing added'); assert len(meshes()) == before + 1; shot('s-body.png')
    page.locator('#undo-button').tap(); assert len(meshes()) == before
    page.select_option('#sketch-mode', 'pipe'); tap('draw', 'Drawing added'); shot('s-pipe.png'); page.locator('#undo-button').tap()
    tap('clear'); page.locator('#sketch-mirror').uncheck(); page.select_option('#sketch-mode', 'solid')
    draw((.2, .2), (.8, .8), (.8, .2), (.2, .8)); tap('draw', 'crosses itself'); tap('back')
    draw((.5, .1), (.9, .5), (.65, .5), (.65, .9), (.35, .9), (.35, .5), (.1, .5)); tap('draw', 'Drawing added'); shot('s-solid.png'); page.locator('#undo-button').tap(); assert len(meshes()) == before
    for kind in ['gear', 'star', 'heart', 'ring', 'spring', 'knot', 'rock', 'gem', 'stairs']:
        page.select_option('#sketch-kind', kind); tap('add', 'Shape added'); assert len(meshes()) == before + 1; shot(f's-{kind}.png')
        page.locator('#undo-button').tap(); assert len(meshes()) == before
    page.fill('#sketch-count', '2'); page.select_option('#sketch-kind', 'gear'); tap('add', 'Count must be between 5 and 60')
    call('draw', {'mode': 'body', 'strokes': [[[0, 0, 0, .02], [0, .05, .03, .01]], [[0, .05, .05, .02]]], 'stay': True}); item = meshes()[-1]; assert item['position'] == [0, 0, 0], item
    call('draw', {'mode': 'pipe', 'strokes': [[[0, 0]]]}, ok=False); call('add_shape', {'kind': 'rock', 'color': 'red'}, ok=False); call('add_shape', {'kind': 'rock', 'seed': 3})
    page.locator('.scene-item').last.tap()
    for name in ['bulge', 'stretch', 'shear']:
        page.locator(f'#add-{name}-modifier').tap(); page.wait_for_function("()=>document.querySelectorAll('.modifier-card').length===1"); shot(f's-{name}.png')
        page.locator('.modifier-card [data-modifier-action=remove]').tap(); page.wait_for_function("()=>!document.querySelector('.modifier-card')")
    assert not errors, errors
    print('draw to 3D, extra shapes, bulge, stretch, shear: passed')
    browser.close()
