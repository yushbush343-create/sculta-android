"""Kept fabric follows a rigged character, simulations become animations, and the flipbook plays your own sound. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, io, json, math, struct, wave, functools, http.server, os, shutil, sys, threading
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
        if name != 'phys_sim_end' and name.startswith('phys_'): assert reply['result']['ok'], (name, reply)
        return reply.get('result') if ok else reply['error']
    def shot(name):
        data = call('render')['data']
        if folder: (folder / name).write_bytes(base64.b64decode(data))
        return data
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    val = lambda r: r.get('value') or r
    count = lambda: len(call('scene')['items'])
    def glb():
        b = base64.b64decode(call('export', {'format': 'glb'})['data']); return json.loads(b[20:20 + int.from_bytes(b[12:16], 'little')])
    def apart(a, b):
        return page.evaluate("""async pair=>{const [x,y]=await Promise.all(pair.map(async d=>{const i=await createImageBitmap(new Blob([Uint8Array.from(atob(d),c=>c.charCodeAt(0))])),c=new OffscreenCanvas(i.width,i.height),g=c.getContext('2d');g.drawImage(i,0,0);return g.getImageData(0,0,i.width,i.height).data}));let s=0;for(let i=0;i<x.length;i++)s+=Math.abs(x[i]-y[i]);return s/x.length}""", [a, b])
    at = lambda t, name: (call('ai_animation_seek', {'time': t}), shot(name))[1]
    n = count(); home = shot('0.png')
    for kind, args in (('soft', {'softness': .8}), ('cloth', {'fabric': 'silk'}), ('liquid', {'liquid': 'honey', 'amount': 'small'}), ('tear', {'fabric': 'tights'})):
        call('phys_sim_start', {'kind': kind, **args}); call('phys_sim_step', {'seconds': 1.2})
        r = call('phys_sim_end', {'keep': True, 'animate': True}); assert r['ok'], r; r = r['value']; print(kind, r)
        assert r['animated'] and r['frames'] >= 4 and 1 < r['seconds'] < 1.5
        first, last = at(0, f'{kind}-first.png'), at(r['seconds'] - .02, f'{kind}-last.png')
        if kind != 'tear': assert apart(first, last) > .2, (kind, apart(first, last))
        if kind == 'cloth':
            data = glb(); steps = [s for a in data['animations'] for s in a['samplers'] if s.get('interpolation') == 'STEP']; assert len(steps) >= r['frames'], len(steps)
        call('undo'); assert count() == n, (kind, count(), n)
        d = apart(home, shot(f'{kind}-undone.png')); assert d < .5, (kind, d)
    # Touch
    page.evaluate("()=>{document.querySelector('#workspace').value='animate';document.querySelector('#workspace').dispatchEvent(new Event('change',{bubbles:true}));for(let e=document.querySelector('#gap7-physics-panel');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    page.locator('#gap7-physics-sim-kind').select_option('cloth'); page.locator('#gap7-physics-sim-btn').tap()
    page.wait_for_function("()=>{const s=window.__gap7Physics.host.sim,r=s.pause();s.play();return r.seconds>.5}", polling=1000) # slow renderers play in slow motion
    film = page.locator('#gap7-physics-sim-film-btn'); film.scroll_into_view_if_needed(); b = film.bounding_box(); assert b['height'] >= 44 and b['x'] + b['width'] <= 390, b
    film.tap(); assert 'now an animation' in page.locator('#gap7-physics-status').inner_text(), page.locator('#gap7-physics-status').inner_text(); call('undo'); assert count() == n
    # Your own sound in the flipbook
    page.evaluate("()=>{const b=document.querySelector('#flipbook-open');for(let e=b;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;b.click();document.querySelectorAll('#flipbook details').forEach(d=>d.open=true)}")
    buffer = io.BytesIO(); w = wave.open(buffer, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050); w.writeframes(b''.join(struct.pack('<h', int(9000 * math.sin(i / 8))) for i in range(22050))); w.close()
    page.set_input_files('#flip-music', {'name': 'song.wav', 'mimeType': 'audio/wav', 'buffer': buffer.getvalue()}); page.wait_for_function("()=>document.querySelector('#flip-status').textContent.includes('plays under the film')")
    assert call('flipbook_get')['tracks'][0]['name'] == 'song.wav'
    page.set_input_files('#flip-music', {'name': 'bad.mp3', 'mimeType': 'audio/mpeg', 'buffer': b'nope'}); page.wait_for_function("()=>document.querySelector('#flip-status').textContent.includes('cannot read')")
    if folder: page.screenshot(path=str(folder / 'music.png'))
    page.locator('#flipbook [data-do=quiet]').tap(); assert 'music' not in call('flipbook_get'); page.locator('#flipbook [data-do=close]').tap()
    # A walking character keeps its denim on
    call('ai_create_character', {'type': 'creature', 'seed': 1, 'motion': 'walk', 'replace': True}); call('ai_animation_seek', {'time': .3}); n = count()
    call('phys_sim_start', {'kind': 'tear', 'fabric': 'denim'}); b = call('phys_sim_step', {'seconds': .3})['value']['bounds']; size = b['max'][2] - b['min'][2]
    refused = call('phys_sim_end', {'keep': True, 'animate': True}); assert not refused['ok'] and 'own bones' in json.dumps(refused), refused
    call('phys_sim_rip', {'tool': 'hole', 'at': [(b['min'][0] + b['max'][0]) / 2, b['max'][1], (b['min'][2] + b['max'][2]) / 2], 'radius': .06})
    r = call('phys_sim_end', {'keep': True})['value']; print(r); assert r['follows'] and count() == n + 1
    for i, t in enumerate((.3, .6, .9)): at(t, f'walk-{i}.png')
    data = glb(); skins = [x for x in data['nodes'] if 'skin' in x]; assert any('enim' in x.get('name', '') for x in skins), [x.get('name') for x in skins]
    call('undo'); assert count() == n
    # A human mid-step: Put back returns the pose, and the kept fabric still walks after the project is saved and reopened
    call('ai_create_character', {'type': 'human', 'seed': 1, 'motion': 'walk', 'replace': True}); step = at(.4, 'human-0.png'); n = count()
    dress = lambda: (call('phys_sim_start', {'kind': 'tear', 'fabric': 'denim'}), call('phys_sim_step', {'seconds': .2}))
    dress(); call('phys_sim_end', {'keep': False}); d = apart(step, shot('human-back.png')); assert d < .3, ('pose', d)
    dress(); assert call('phys_sim_end', {'keep': True})['value']['follows']; walk = [at(t, f'human-{t}.png') for t in (.1, .4)]; assert apart(*walk) > .3
    call('add_shape', {'kind': 'star'}); call('rollback'); page.wait_for_timeout(1500); assert count() == n + 1, (count(), n)
    again = [at(t, f'human-{t}-again.png') for t in (.1, .4)]; d = [apart(a, b) for a, b in zip(walk, again)]; print('reopened', d); assert max(d) < apart(*walk) / 2, d
    assert not errors, errors
    browser.close()
print('follow and film: passed')
