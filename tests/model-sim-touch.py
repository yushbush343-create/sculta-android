"""Jelly, cloth, liquid and break on the real model, by touch and through MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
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
    def apart(a, b): # mean colour difference, 0-255
        return page.evaluate('''async pair=>{const [x,y]=await Promise.all(pair.map(async d=>{const i=await createImageBitmap(new Blob([Uint8Array.from(atob(d),c=>c.charCodeAt(0))])),c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);return c.getImageData(0,0,i.width,i.height).data}));let n=0;for(let i=0;i<x.length;i++)n+=Math.abs(x[i]-y[i]);return n/x.length}''', [a, b])
    call('select', {'id': call('scene')['items'][0]['id']}); shot('0.png'); home = shot('1-home.png'); print('noise', apart(home, shot('1-home.png')))
    seen = lambda name: apart(home, shot(name))
    val = lambda r: r.get('value') or r
    parts = lambda: call('scene')['total'] if 'total' in call('scene') else len(call('scene')['items'])
    count = parts()
    for kind, args, seconds in (('soft', {'softness': .8}, .4), ('cloth', {'fabric': 'silk'}, 2), ('liquid', {'liquid': 'honey', 'amount': 'small'}, 2)):
        call('phys_sim_start', {'kind': kind, **args}); print(val(call('phys_sim_step', {'seconds': seconds})))
        d = seen(f'{kind}.png'); print(kind, d); assert d > .3, (kind, d)
        call('phys_sim_end', {'keep': False}); d = seen(f'{kind}-back.png'); assert d < .3, (kind, 'back', d)
        call('phys_sim_start', {'kind': kind, **args}); call('phys_sim_step', {'seconds': seconds})
        steps = val(call('phys_sim_end', {'keep': True}))['undoSteps']; assert seen(f'{kind}-kept.png') > .3
        if kind != 'soft': assert parts() == count + 1, (kind, parts(), count)
        for _ in range(steps): call('undo')
        d = seen(f'{kind}-undone.png'); print(kind, 'undone', d); assert d < .5, (kind, d); assert parts() == count
    broken = val(call('phys_break_model', {'pieces': 14, 'seed': 5, 'drop': True})); print(broken); assert parts() >= broken['pieces']
    call('phys_step', {'steps': 200}); shot('broken.png'); call('phys_end_model', {'keep': False}); d = seen('broken-back.png'); print('broken, together', d)
    call('undo'); d = seen('mended.png'); print('mended', d); assert d < .5 and parts() == count
    call('redo'); assert parts() >= broken['pieces']; call('undo')
    # Touch
    panel = page.locator('#gap7-physics-panel')
    page.evaluate("()=>{for(let e=document.querySelector('#gap7-physics-panel');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    kind = page.locator('#gap7-physics-sim-kind')
    for value, ids in (('soft', ['softness']), ('cloth', ['fabric', 'size', 'wind']), ('liquid', ['liquid', 'amount'])):
        kind.select_option(value)
        for id in ['sim-' + x for x in ids + ['kind', 'btn', 'pause-btn', 'back-btn', 'keep-btn']] + ['break-what', 'break-pieces', 'break-btn', 'break-drop-btn']:
            control = page.locator('#gap7-physics-' + id); control.scroll_into_view_if_needed(); box = control.bounding_box()
            assert box['height'] >= 44 and box['x'] >= 0 and box['x'] + box['width'] <= 390, (id, box)
    page.locator('#gap7-physics-sim').scroll_into_view_if_needed()
    if folder: page.screenshot(path=str(folder / 'panel.png'))
    kind.select_option('cloth'); page.locator('#gap7-physics-sim-btn').tap(); page.wait_for_timeout(2500)
    page.locator('#gap7-physics-sim-pause-btn').tap(); assert 'Paused' in panel.inner_text(), panel.inner_text()[:300]
    page.locator('#gap7-physics-sim-keep-btn').tap(); assert 'Undo takes 1 step.' in panel.inner_text(); call('undo')
    page.locator('#gap7-physics-break-drop-btn').tap(); page.wait_for_function("()=>window.__gap7Physics.host.hasModel"); page.wait_for_timeout(1500)
    page.locator('#gap7-physics-drop-keep-btn').tap(); page.wait_for_function("()=>document.querySelector('#gap7-physics-status').textContent.includes('Undo takes')")
    for _ in range(int(page.locator('#gap7-physics-status').inner_text().split('Undo takes ')[1].split()[0]) + 1): call('undo')
    d = seen('end.png'); print('end', d); assert d < .5
    # A new scene must not keep an old preview
    call('phys_sim_start', {'kind': 'cloth'}); page.locator('#run-button').evaluate('b=>b.click()'); page.wait_for_function("()=>!window.__gap7Physics.host.sim.active", timeout=60000)
    assert not errors, errors
    browser.close()
print('jelly, cloth, liquid, break: passed')
