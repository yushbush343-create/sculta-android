"""New effect and model MCP tools through the app, then the Quick page by touch. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, functools, http.server, os, shutil, sys, threading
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
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    page.evaluate("document.querySelector('#mcp-access').value='review'")
    assert call('vfx_search', {'text': 'flame'})['total'] >= 3
    assert len(call('starter_models', {'category': 'Spooky'})['models']) == 6
    call('vfx_show', {}, ok=False)
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    meshes = page.locator('.scene-item'); start = meshes.count()
    model = call('starter_models', {'text': 'windmill'})['models'][0]['id']
    call('add_starter_model', {'id': model}); assert meshes.count() == start + 1
    assert 'nope' in call('add_starter_model', {'id': 'nope'}, ok=False)
    call('undo'); assert meshes.count() == start
    call('vfx_mix', {'id': 'px-flame'}); call('vfx_mix', {'id': 'tp-smoke'}); call('vfx_tune', {'size': 1.5, 'color': '#3060ff'}); call('vfx_vary', {'seed': 3})
    call('vfx_emitter_update', {'id': 'main', 'settings': '{"spawn":{"rate":60}}'})
    assert call('vfx_emitters')['emitters'][0]['spawn']['rate'] == 60
    assert not page.evaluate("document.querySelector('#vfx').open")
    shown = call('vfx_show', {'time': 1.5}); assert abs(shown['time'] - 1.5) < .05 and not shown['playing'] and sum(e['alive'] for e in shown['particles']) > 5, shown
    first = call('render')['data']; assert call('vfx_show', {'time': 1.5})['time'] == shown['time']
    call('vfx_show', {'time': 0}); assert call('render')['data'] != first
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if folder: (folder / 'mcp.png').write_bytes(base64.b64decode(first))
    # Touch
    root = page.locator('#vfx-root'); tap = lambda name: root.get_by_role('button', name=name, exact=True).tap()
    count = lambda: len(call('vfx_emitters')['emitters'])
    before = count(); tap('Add sparks'); assert count() == before + 1; tap('Undo'); assert count() == before
    size = call('vfx_emitters')['emitters'][0]['init']['size'][1]
    slider = root.get_by_label('Size', exact=True); slider.scroll_into_view_if_needed(); box = slider.bounding_box(); assert box['height'] >= 24 and box['width'] > 120, box
    page.touchscreen.tap(box['x'] + box['width'] * .85, box['y'] + box['height'] / 2); page.wait_for_timeout(300)
    assert call('vfx_emitters')['emitters'][0]['init']['size'][1] > size * 1.5
    assert slider.input_value() == '0'
    tap('Surprise me'); assert 'New variation' in root.inner_text()
    for button in root.locator('.vfxe-starters button, .vfxe-tabs button').all():
        box = button.bounding_box(); assert box['height'] >= 44 and box['x'] >= 0 and box['x'] + box['width'] <= 390, (button.inner_text(), box)
    if folder: root.locator('.vfxe-tabs').scroll_into_view_if_needed(); page.screenshot(path=str(folder / 'quick.png'))
    assert not errors, errors
    browser.close()
print('effect and model tools, Quick page: passed')
