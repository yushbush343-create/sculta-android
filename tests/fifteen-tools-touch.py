"""Six scene shapes, three modifiers and six quick motions by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, functools, http.server, json, os, shutil, sys, threading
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
    count = lambda: len([x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh'])
    pose = lambda: page.evaluate("()=>{const o=window.__part();return [...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray()]}")
    near = lambda a, b: max(abs(x - y) for x, y in zip(a, b)) < 1e-6
    n = count()
    for kind in ('terrain', 'rope', 'chain', 'fence', 'bricks', 'grass'):
        r = call('add_shape', {'kind': kind, 'seed': 5, 'color': {'grass': '#5aa04a', 'terrain': '#7f9a6a', 'bricks': '#b5593f'}.get(kind, '#c9a56b')}); print(kind, r['triangles'])
        assert count() == n + 1; shot(kind + '.png'); call('undo'); assert count() == n
    # Modifiers by touch
    page.evaluate("()=>{const b=document.querySelector('#add-ripple-modifier');for(let e=b;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    for name in ('ripple', 'melt', 'explode'):
        call('add_shape', {'kind': 'gem'}); b = page.locator(f'#add-{name}-modifier'); b.scroll_into_view_if_needed(); box = b.bounding_box(); assert box['height'] >= 44, box
        b.tap(); page.wait_for_timeout(200); assert page.evaluate("name=>document.body.innerText.toLowerCase().includes(name)", name); shot(name + '.png'); call('undo'); call('undo'); assert count() == n
    # Motions by touch
    r = call('add_shape', {'kind': 'star'}); uuid = r['uuid']
    page.evaluate("id=>{const v=window.__gap14.view();window.__part=()=>v.modelRoot.getObjectByProperty('uuid',id)}", uuid)
    page.evaluate("()=>{const w=document.querySelector('#workspace');w.value='animate';w.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#quick-motion').open=true}")
    rest = pose(); status = page.locator('#quick-motion-status'); add = page.locator('#quick-motion-add')
    for motion in ('spin', 'bounce', 'float', 'swing', 'pulse', 'shake'):
        page.locator('#quick-motion-kind').select_option(motion); add.scroll_into_view_if_needed(); add.tap(); assert 'Undo removes it' in status.inner_text(), status.inner_text()
        assert near(pose(), rest); call('ai_animation_seek', {'time': .3}); moved = pose(); assert not near(moved, rest), motion
        call('ai_animation_seek', {'time': 2}); assert max(abs(abs(a) - abs(b)) for a, b in zip(pose(), rest)) < 1e-6, motion
        call('ai_animation_seek', {'time': .3}); call('undo'); assert near(pose(), rest), motion; assert not call('ai_animation_summary')['canPlay']
        call('redo'); assert call('ai_animation_summary')['canPlay']; call('undo')
    # A second motion replaces the first from its rest pose, and one undo brings the first back
    call('quick_motion', {'motion': 'bounce', 'uuid': uuid}); call('ai_animation_seek', {'time': 1}); call('quick_motion', {'motion': 'spin', 'seconds': 4, 'strength': -1}); assert near(pose(), rest)
    call('undo'); assert call('ai_animation_summary')['duration'] == 2; call('redo'); assert call('ai_animation_summary')['duration'] == 4
    call('quick_motion', {'motion': 'spin', 'seconds': 0}, ok=False); call('quick_motion', {'motion': 'fly'}, ok=False); call('quick_motion', {'motion': 'spin', 'uuid': 'nope'}, ok=False)
    if folder: page.screenshot(path=str(folder / 'panel.png'))
    # Saved, reopened and exported
    call('add_shape', {'kind': 'rock'}); call('rollback'); page.wait_for_timeout(1500); assert call('ai_animation_summary')['duration'] == 4

    b = base64.b64decode(call('export', {'format': 'glb'})['data']); data = json.loads(b[20:20 + int.from_bytes(b[12:16], 'little')]); assert data['animations'], data.keys()
    call('ai_create_character', {'type': 'creature', 'seed': 1, 'replace': True}); print(call('quick_motion', {'motion': 'spin'}, ok=False))
    assert not errors, errors
    browser.close()
print('fifteen tools: passed')
