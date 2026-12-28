"""Ragdoll: a walking character falls by touch and MCP, undo brings the walk back, GLB carries the fall. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, math, functools, http.server, json, os, shutil, sys, threading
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
    call('ai_create_character', {'type': 'human', 'seed': 1, 'motion': 'walk', 'replace': True}); page.select_option('#workspace', 'animate')
    keys = lambda: call('ai_animation_summary')
    call('ai_animation_seek', {'time': .5}); walk = keys(); page.evaluate("()=>{for(let e=document.querySelector('[id$=ragdoll-btn]');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;document.querySelector('[id$=ragdoll-btn]').scrollIntoView({block:'center'})}")
    button = page.locator('[id$=ragdoll-btn]'); size = button.bounding_box(); assert size['height'] >= 44, size; button.tap()
    status = page.locator('#gap7-physics-status'); page.wait_for_function("()=>/limbs fell/.test(document.querySelector('#gap7-physics-status').textContent)"); assert 'from 0.5 s' in status.text_content(), status.text_content()
    page.wait_for_timeout(600); shot('rag.png'); fell = keys(); assert fell != walk
    next(1 for _ in range(60) if not keys()['playing'] or page.wait_for_timeout(250)); same = lambda a, b: all(a[k] == b[k] for k in ('duration', 'keyframeCount', 'activeClip'))
    legs = lambda t: (call('ai_animation_seek', {'time': t}), call('render')['data'])[1]
    assert legs(.1) != legs(.4), 'the walk before the fall is gone'
    page.locator('#undo-button').tap(); assert same(keys(), walk), (keys(), walk); page.locator('#redo-button').tap(); assert same(keys(), fell), (keys(), fell); page.locator('#undo-button').tap()
    # Restart: the autosave holds the fall, and a reload brings it back with the walk before it.
    call('ai_animation_seek', {'time': .5}); page.locator('#gap7-physics-ragdoll-seconds').evaluate("e=>{e.value=60}"); page.wait_for_function("()=>document.querySelector('#level-save').textContent.startsWith('Saved locally')"); button.tap()
    page.wait_for_function("()=>/limbs fell/.test(document.querySelector('#gap7-physics-status').textContent)"); page.wait_for_function("()=>document.querySelector('#level-save').textContent.includes('pending')"); page.wait_for_function("()=>document.querySelector('#level-save').textContent.startsWith('Saved locally')")
    kept = keys(); page.reload(); page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#level-recover:enabled'); page.evaluate("window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}")
    page.evaluate("()=>document.querySelector('#level-recover').click()"); page.locator('#level-confirm').tap(); page.wait_for_function("()=>!document.querySelector('#level-confirm').offsetParent"); page.wait_for_selector('#undo-button', state='attached')
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    assert keys()['keyframeCount'] == kept['keyframeCount'] and abs(keys()['duration'] - kept['duration']) < 1e-6, (keys(), kept)
    call('ai_create_character', {'type': 'creature', 'seed': 1, 'replace': True}); call('ai_animation_seek', {'time': 0}); drop = call('phys_ragdoll', {'push': 2, 'direction': 0, 'seconds': 3})['value']; assert drop['limbs'] >= 14 and drop['duration'] > 1, drop
    glb = base64.b64decode(call('export', {'format': 'glb'})['data']); size = int.from_bytes(glb[12:16], 'little'); data = json.loads(glb[20:20 + size])
    turned = {data['nodes'][c['target']['node']]['name'] for a in data['animations'] for c in a['channels'] if c['target']['path'] == 'rotation'}; assert len(turned) >= 14, turned
    ends = {data['accessors'][s['input']]['max'][0] for a in data['animations'] for s in a['samplers']}; assert any(abs(t - drop['duration']) < .01 for t in ends), (ends, drop)
    assert not errors, errors
    print('ragdoll: passed'); browser.close()
