"""Tight fabric that rips under a finger and through MCP, on a plain and on a rigged model. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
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
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    val = lambda r: r.get('value') or r
    count = lambda: len(call('scene')['items'])
    def wrap(name, **args): # start the fabric and return a point on its front, and its size
        call('phys_sim_start', {'kind': 'tear', **args}); b = val(call('phys_sim_step', {'seconds': .3})); assert b['torn'] == 0, b; shot(name + '-1.png')
        lo, hi = b['bounds']['min'], b['bounds']['max']; return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]], max(h - l for l, h in zip(lo, hi))
    def rip(name, at, size):
        r = val(call('phys_sim_rip', {'tool': 'hole', 'at': at, 'radius': .05, 'seconds': .5})); assert r['torn'] > 0, r; shot(name + '-2.png')
        r = val(call('phys_sim_rip', {'at': [at[0] + .07 * size, at[1], at[2]], 'move': [.25 * size, .05 * size, .3 * size], 'seconds': .5, 'hold': True})); shot(name + '-3.png')
        r = val(call('phys_sim_rip', {'at': [at[0], at[1] + .2 * size, at[2]], 'move': [-.1 * size, .1 * size, .6 * size], 'seconds': 1})); print(name, r['torn'], r['threads'], r['left']); shot(name + '-4.png')
        assert 20 < r['left'] < 100, r
    n = count(); before = shot('plain-0.png'); at, size = wrap('plain', fabric='tights'); rip('plain', at, size)
    assert val(call('phys_sim_end', {'keep': True}))['undoSteps'] == 1; assert count() == n + 1; shot('plain-5-kept.png'); call('undo'); assert count() == n
    at, size = wrap('curtain', fabric='cotton', shape='curtain', color='#b3202c'); rip('curtain', at, size); call('phys_sim_end', {'keep': False})
    call('phys_sim_start', {'kind': 'tear', 'color': 'red'}, ok=False)
    # Touch: pull with a finger on the fabric, turn the view beside it
    page.evaluate("()=>{document.querySelector('#workspace').value='animate';document.querySelector('#workspace').dispatchEvent(new Event('change',{bubbles:true}));for(let e=document.querySelector('#gap7-physics-panel');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    kind = page.locator('#gap7-physics-sim-kind'); kind.select_option('tear')
    for id in ['rip-fabric', 'rip-color', 'rip-tool', 'btn']:
        control = page.locator('#gap7-physics-sim-' + id); control.scroll_into_view_if_needed(); box = control.bounding_box(); assert box['height'] >= 44 and box['x'] >= 0 and box['x'] + box['width'] <= 390, (id, box)
    if folder: page.screenshot(path=str(folder / 'panel.png'))
    page.locator('#gap7-physics-sim-btn').tap(); page.wait_for_timeout(1500)
    canvas = page.locator('#viewport canvas, canvas#viewport').first; canvas.scroll_into_view_if_needed(); b = canvas.bounding_box(); print('canvas', b)
    cdp = page.context.new_cdp_session(page); cx, cy = b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
    def drag(x, y, dx, dy, end=True):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
        for i in range(1, 11): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + dx * i / 10, 'y': y + dy * i / 10}]}); page.wait_for_timeout(120)
        if folder: page.screenshot(path=str(folder / f'touch-{int(x)}.png'))
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); page.wait_for_timeout(300)
    state = lambda: page.evaluate("()=>{const s=window.__gap7Physics.host.sim,r=s.pause();s.play();return r}")
    view = lambda: page.evaluate("()=>window.__scultaViewport?.camera.position.toArray()??null")
    t0 = state()['torn']; drag(cx - 10, cy + 45, 150, 30); t1 = state()['torn']; print('finger pull', t0, t1); assert t1 > t0
    page.locator('#gap7-physics-sim-rip-tool').select_option('cut'); canvas.scroll_into_view_if_needed(); drag(cx + 25, cy - 50, 0, 100); t2 = state()['torn']; print('finger cut', t2); assert t2 > t1
    page.locator('#gap7-physics-sim-back-btn').tap(); assert count() == n
    # A rigged model in its pose
    call('ai_create_character', {'type': 'creature', 'seed': 1, 'replace': True}); n = count(); at, size = wrap('rig', fabric='denim'); rip('rig', at, size)
    call('phys_sim_end', {'keep': True}); assert count() == n + 1; shot('rig-5-kept.png'); call('undo'); assert count() == n
    assert call('phys_sim_start', {'kind': 'soft'})['ok'] is False
    assert not errors, errors
    browser.close()
print('tear: passed')
