"""Flipbook: draw, erase, tween, turn, export, scene and project by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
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
    page.select_option('#workspace', 'animate'); page.evaluate("()=>{const d=document.querySelector('#flipbook-panel');d.open=true;d.scrollIntoView()}"); page.locator('#flipbook-open').tap()
    pad = page.locator('#flip-page'); touch = page.context.new_cdp_session(page)
    do = lambda name: page.locator(f'#flipbook [data-do={name}]').tap()
    tool = lambda name: page.locator(f'#flipbook [data-tool={name}]').tap()
    info = lambda: call('flipbook_get')
    frame = lambda n: call('flipbook_get', {'frame': n})['strokes']
    said = lambda words, wait=30000: page.wait_for_function("w=>document.querySelector('#flip-status').textContent.includes(w)", arg=words, timeout=wait)
    look = lambda name: folder and page.screenshot(path=str(folder / name))
    def draw(*points):
        b = pad.bounding_box(); at = [{'x': b['x'] + x * b['width'], 'y': b['y'] + y * b['height']} for x, y in points]
        for i, p in enumerate(at): touch.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart', 'touchPoints': [p]})
        touch.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    circle = lambda x, y, r: [(x + r * math.cos(a / 12 * 6.283) * 9 / 16, y + r * math.sin(a / 12 * 6.283)) for a in range(13)]
    small = page.evaluate("()=>[...document.querySelectorAll('#flipbook button')].filter(b=>b.offsetParent&&(b.offsetHeight<44||b.offsetWidth<44)).map(b=>b.textContent)"); assert not small, small
    tool('fill'); page.locator('#flipbook [data-color="#e5383b"]').tap(); draw(*circle(.2, .3, .15)); tool('pen'); page.locator('#flipbook [data-color="#222222"]').tap(); draw((.05, .9), (.95, .9))
    assert [s.get('fill', False) for s in frame(1)] == [True, False], frame(1)
    do('undo'); assert len(frame(1)) == 1; do('redo'); assert len(frame(1)) == 2
    tool('rubber'); draw((.5, .85), (.5, .95)); assert len(frame(1)) == 3; do('undo'); assert len(frame(1)) == 2
    do('add'); tool('fill'); page.locator('#flipbook [data-color="#2f80ed"]').tap(); draw(*circle(.8, .6, .15)); tool('pen'); page.locator('#flipbook [data-color="#222222"]').tap(); draw((.05, .9), (.95, .9)); look('f-onion.png')
    page.locator('#flip-frames button').first.tap(); page.evaluate("()=>document.querySelector('#flipbook details').open=true"); do('between'); assert len(info()['frames']) == 5
    do('copy'); assert len(info()['frames']) == 6; do('remove'); assert len(info()['frames']) == 5
    page.fill('#flip-hold', '3'); page.locator('#flip-hold').blur(); assert info()['frames'][0]['hold'] == 3 or info()['frames'][1]['hold'] == 3, info()
    do('undo'); tool('move'); old = frame(1); page.locator('#flip-frames button').first.tap(); draw((.5, .5), (.6, .5)); assert abs(frame(1)[0]['points'][0][0] - old[0]['points'][0][0] - .1 * 16 / 9) < .01; do('undo'); assert frame(1) == old
    sheet = call('flipbook_render'); assert sheet['frames'] == [1, 2, 3, 4, 5]
    if folder: (folder / 'f-sheet.png').write_bytes(base64.b64decode(sheet['data']))
    # Shapes, thin ends and a sound on a frame of their own, then away again.
    do('add'); page.locator('#flip-taper').check(); tool('pen'); draw((.1, .1), (.5, .2), (.9, .1)); tool('line'); draw((.1, .3), (.9, .3)); tool('box'); draw((.1, .4), (.4, .8)); tool('round'); draw((.5, .4), (.8, .8))
    n = [f['frame'] for f in info()['frames'] if f['strokes'] == 4][0]; ink, line, box, ring = frame(n); assert ink['points'][0][3] < .2 < .9 < max(p[3] for p in ink['points']); assert [len(line['points']), len(box['points'])] == [2, 5] and len(ring['points']) > 12, (line, box)
    sound = page.evaluate("()=>document.querySelector('#flip-sound optgroup option').value"); page.select_option('#flip-sound', sound); assert info()['frames'][n - 1]['sound'] == sound; look('f-shapes.png')
    do('play'); page.wait_for_timeout(500); do('play')
    with page.expect_download() as got: do('video')
    video = Path(got.value.path()).read_bytes(); assert b'A_OPUS' in video or b'mp4a' in video, 'the video has no sound'; assert b'Video saved.' in page.locator('#flip-status').text_content().encode()
    if folder: (folder / 'f.webm').write_bytes(video)
    do('remove'); page.locator('#flip-taper').uncheck(); assert len(info()['frames']) == 5
    do('play'); page.wait_for_timeout(500); do('play')
    with page.expect_download() as got: do('gif')
    gif = Path(got.value.path()).read_bytes(); assert gif[:6] == b'GIF89a' and len(gif) > 1000
    if folder: (folder / 'f.gif').write_bytes(gif)
    said('GIF saved'); do('video'); page.wait_for_function("()=>/saved|cannot make/.test(document.querySelector('#flip-status').textContent)&&!/GIF saved/.test(document.querySelector('#flip-status').textContent)"); print('video:', page.locator('#flip-status').text_content())
    # Trace shows the model under the drawing.
    page.locator('#flip-trace').check(); page.wait_for_timeout(1500); page.locator('#flip-page').scroll_into_view_if_needed(); look('f-trace.png'); page.locator('#flip-trace').uncheck()
    # Turn the page, draw from the side: the points must leave the flat page.
    do('add'); tool('turn'); draw((.3, .5), (.8, .5)); tool('pen'); draw((.4, .3), (.6, .6)); n = [f['frame'] for f in info()['frames'] if f['strokes'] == 1][0]
    assert max(abs(p[2]) for p in frame(n)[0]['points']) > .02, frame(n); do('undo'); do('undo'); do('front')
    before = len(call('ai_scene_query')['items']); do('scene'); said('in the 3D scene'); do('close')
    items = [x for x in call('ai_scene_query')['items'] if x['name'].startswith('Drawing_')]; assert len(items) == 5, items
    def shown(time):
        page.evaluate("t=>{const r=document.querySelector('#animation-time');r.value=t;r.dispatchEvent(new Event('input',{bubbles:true}));r.dispatchEvent(new Event('change',{bubbles:true}))}", time)
        return [i for i, x in enumerate(sorted((x for x in call('ai_scene_query')['items'] if x['name'].startswith('Drawing_')), key=lambda x: int(x['name'].split('_')[1]))) if x['scale'][0] > .5]
    assert shown(0) == [0], shown(0); assert shown(.2) == [2], shown(.2); shot('f-scene.png')
    saved = page.evaluate("async()=>{const m=await import('./js/flipbook.mjs');return m.flipbookData()}"); assert len(saved['frames']) == 5
    page.locator('#undo-button').tap(); assert len(call('ai_scene_query')['items']) == before; page.locator('#redo-button').tap(); assert shown(.2) == [2]; page.locator('#undo-button').tap()
    call('flipbook_edit', {'action': 'clear'}); call('flipbook_edit', {'action': 'draw', 'frame': 1, 'strokes': [{'points': [[0, 0], [.2, .2, .3]], 'color': '#ff8800'}]}); call('flipbook_edit', {'action': 'add', 'strokes': [{'points': [[0, 0], [.3, 0]]}]})
    call('flipbook_edit', {'action': 'remove', 'frame': 9}, ok=False); call('flipbook_edit', {'action': 'settings', 'fps': 24, 'page': 'square'}); assert info()['fps'] == 24 and len(info()['frames']) == 2
    done = call('flipbook_to_scene', {'size': .05}); assert done['drawings'] == 2, done
    # The film must travel: step keys in the GLB, and tracks plus drawing in the project.
    glb = base64.b64decode(call('export', {'format': 'glb'})['data']); size = int.from_bytes(glb[12:16], 'little'); data = json.loads(glb[20:20 + size])
    scales = [data['animations'][0]['samplers'][c['sampler']]['interpolation'] for c in data['animations'][0]['channels'] if c['target']['path'] == 'scale']; assert scales == ['STEP', 'STEP'], scales
    # Roll back saves and reopens the whole project.
    call('flipbook_edit', {'action': 'clear'}); assert len(info()['frames']) == 1; call('rollback'); assert info()['fps'] == 24 and [f['strokes'] for f in info()['frames']] == [1, 1], info()
    assert len([x for x in call('ai_scene_query')['items'] if x['name'].startswith('Drawing_')]) == 2; assert shown(0) == [0], shown(0); assert shown(.05) == [1], shown(.05)
    assert not errors, errors
    print('flipbook: passed')
    browser.close()
