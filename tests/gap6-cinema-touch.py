"""Camera sequence, project reopen, render and Roblox check through the mobile interface."""
import base64
import io
import wave
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
from threading import Thread
from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(60000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        data = base64.b64encode((Path(__file__).parent / 'fixtures/gap6-hinge.bvh').read_bytes()).decode()
        page.evaluate("b=>window.onNativeImport('hinge.bvh','',b)", data)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('BVH')
        page.select_option('#workspace', 'animate')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.saved={n,m,b}}}")
        page.tap('#cinematic > summary')
        panel = page.locator('#cinematic')
        status = panel.locator('output')

        def do(name):
            panel.locator(f'[data-do={name}]').tap()

        def put(name, value):
            field = panel.locator(f'[data-c={name}]')
            field.fill(str(value))
            field.dispatch_event('change')

        def export_project():
            page.evaluate('window.saved=null')
            page.select_option('#export-format', 'scultaproject')
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.saved')
            return page.evaluate('window.saved.b')

        def project_json(encoded):
            return json.loads(base64.b64decode(encoded))

        put('duration', 2)
        # The fixture travels out of view within 0.13 s, so frame it where it comes to rest.
        page.locator('#animation-time').fill('1')
        page.locator('#animation-time').dispatch_event('input')
        do('frame')
        do('camera')
        expect(status).to_have_text('Added cam1.')
        put('focal', 40)
        do('camera')
        expect(status).to_have_text('Added cam2.')
        put('time', 1)
        do('cut')
        expect(panel.locator('[data-c=summary] li')).to_have_count(2)
        do('uncut')
        expect(panel.locator('[data-c=summary] li')).to_have_count(1)
        do('undo')
        expect(panel.locator('[data-c=summary] li')).to_have_count(2)
        put('duration', 0)
        expect(status).to_contain_text('duration must be')
        expect(panel.locator('[data-c=duration]')).to_have_value('2')

        before = project_json(export_project())
        cinematic = before['cinematic']
        assert [s['camera'] for s in cinematic['shots']] == ['cam1', 'cam2'], cinematic
        assert cinematic['cameras'][1]['keys'][0]['focal'] == 40

        # Saving during preview must keep the editing camera, and stopping must restore it.
        do('play')
        page.wait_for_timeout(1200)
        during = project_json(export_project())
        do('stop')
        after = project_json(export_project())
        for saved in (during, after):
            for name in ('position', 'target'):
                for a, b in zip(saved['workspace'][name], before['workspace'][name]):
                    assert abs(a - b) < 1e-4, (name, saved['workspace'], before['workspace'])

        do('bake')
        expect(status).to_contain_text('Baked 49 frames')
        baked = json.loads(base64.b64decode(page.evaluate('window.saved.b')))
        assert [baked['frames'][i]['camera'] for i in (0, 23, 24, 48)] == ['cam1', 'cam1', 'cam2', 'cam2']

        do('render')
        expect(status).to_contain_text('Rendered', timeout=180000)
        png = base64.b64decode(page.evaluate('window.saved.b'))
        assert png[:8] == b'\x89PNG\r\n\x1a\n' and b'acTL' in png
        frames = int.from_bytes(png[png.index(b'acTL') + 4:][:4], 'big')
        assert frames == 2 * 12 + 1, frames
        Path('/tmp/g6-cinema-render.png').write_bytes(png)
        image = Image.open('/tmp/g6-cinema-render.png')

        def pixels(index):
            image.seek(index)
            return image.convert('RGB')

        def content(a, b=None):
            return ImageChops.difference(a, b or Image.new('RGB', a.size, a.getpixel((0, 0)))).getbbox()

        # Frames 3-11 hold one camera on a resting pose; frame 12 is the cut to the longer lens.
        assert content(pixels(11)) and content(pixels(12)) and content(pixels(24))
        assert content(pixels(3), pixels(11)) is None
        assert content(pixels(11), pixels(12))

        do('roblox')
        expect(status).to_contain_text('Studio import is unverified')
        panel.locator('[data-c=avatar]').check()
        do('roblox')
        expect(status).to_contain_text('R15 joint names')

        encoded = export_project()
        page.evaluate("b=>window.onNativeImport('Shots.scultaproject','',b)", encoded)
        page.wait_for_timeout(1500)
        reopened = project_json(export_project())
        assert reopened['cinematic'] == project_json(encoded)['cinematic']

        wav = io.BytesIO()
        with wave.open(wav, 'wb') as out:
            out.setnchannels(1); out.setsampwidth(2); out.setframerate(8000); out.writeframes(bytes(16000))
        put('offset', .5)
        panel.locator('[data-c=audio]').set_input_files({'name': 'line.wav', 'mimeType': 'audio/wav', 'buffer': wav.getvalue()})
        expect(status).to_contain_text('audio saved with the project')
        stored = {'name': 'line.wav', 'offset': .5, 'duration': 1, 'data': base64.b64encode(wav.getvalue()).decode()}
        assert project_json(export_project())['cinematic']['audio'] == stored
        do('play')
        page.wait_for_timeout(1000)
        do('stop')

        # Reopen: the audio comes back from the project and goes into the render as a second AVI stream.
        with_audio = export_project()
        page.evaluate("b=>window.onNativeImport('Sound.scultaproject','',b)", with_audio)
        expect(panel.locator('[data-c=audioinfo]')).to_contain_text('saved in the project')
        do('render')
        expect(status).to_contain_text('AVI with sound', timeout=180000)
        assert page.evaluate('[window.saved.n,window.saved.m]')[1] == 'video/x-msvideo'
        avi = base64.b64decode(page.evaluate('window.saved.b'))
        assert avi[:4] == b'RIFF' and avi[8:12] == b'AVI ' and b'auds' in avi

        def blocks(kind):
            found, at = [], avi.index(b'movi') + 4
            while avi[at:at + 4] in (b'00dc', b'01wb'):
                size = int.from_bytes(avi[at + 4:at + 8], 'little')
                if avi[at:at + 4] == kind:
                    found.append(avi[at + 8:at + 8 + size])
                at += 8 + size + size % 2
            return found
        sound = b''.join(blocks(b'01wb'))
        assert len(blocks(b'00dc')) == 25 and len(sound) == 25 * 8000, (len(blocks(b'00dc')), len(sound))

        # Too big or too long audio is refused and the stored file stays.
        def refused(name, data, message):
            panel.locator('[data-c=audio]').set_input_files({'name': name, 'mimeType': 'audio/wav', 'buffer': data})
            expect(status).to_contain_text(message)
            assert project_json(export_project())['cinematic']['audio'] == stored

        refused('big.wav', bytes(3 * 1024 * 1024 + 1), 'up to 3 MiB')
        long = io.BytesIO()
        with wave.open(long, 'wb') as out:
            out.setnchannels(1); out.setsampwidth(1); out.setframerate(8000); out.writeframes(bytes([128]) * (121 * 8000))
        refused('long.wav', long.getvalue(), 'up to 2 minutes')

        # Drag strip: touch a key and a cut with real pointer events.
        put('offset', .5)
        strip = panel.locator('[data-c=strip]')
        strip.evaluate("n=>n.scrollIntoView({block:'center'})")
        cdp = page.context.new_cdp_session(page)

        # Headless Chromium drops the first click after an injected touch drag, on any page; spend it on plain text.
        def settle():
            panel.locator('.graph-help').first.tap()

        def drag(kind, to):
            box = strip.bounding_box()
            node = panel.locator(f'[data-lane={kind}]').last.bounding_box()
            x, y = node['x'] + node['width'] / 2, node['y'] + node['height'] / 2
            end = box['x'] + box['width'] * (20 + to / 2 * 960) / 1000
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
            for i in range(1, 6):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + (end - x) * i / 5, 'y': y}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            settle()

        drag('cut', 1.5)
        expect(status).to_have_text('Retimed.')
        moved = project_json(export_project())['cinematic']['shots'][1]['start']
        assert abs(moved - 1.5) <= .05, moved
        strip.evaluate("n=>n.scrollIntoView({block:'center'})")
        drag('key', 1)
        expect(status).to_have_text('Retimed.')
        camera = panel.locator('[data-c=camera]').input_value()
        keys = next(c for c in project_json(export_project())['cinematic']['cameras'] if c['id'] == camera)['keys']
        assert abs(keys[-1]['time'] - 1) <= .05, keys
        do('undo')

        # Path gizmo is drawn over the viewport and left out of the model export.
        def shown():
            page.locator('#viewport-canvas').scroll_into_view_if_needed()
            page.wait_for_timeout(500)
            return Image.open(io.BytesIO(page.locator('#viewport-canvas').screenshot())).convert('RGB')
        def orbit(dx, dy):
            page.locator('#viewport-canvas').scroll_into_view_if_needed()
            box = page.locator('#viewport-canvas').bounding_box()
            x, y = box['x'] + box['width'] * .4, box['y'] + box['height'] * .5
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
            for i in range(1, 9):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + i * dx, 'y': y + i * dy}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            settle()
            page.wait_for_timeout(2000)

        # A second, different key, then orbit away from both before looking at the path.
        orbit(12, 0)
        put('time', .5)
        do('key')
        # Reopen with the editing camera pulled well back, so the whole path is in view.
        far = project_json(export_project())
        target = far['workspace']['target']
        far['workspace']['position'] = [target[0], target[1] + 6, target[2] + 16]
        page.evaluate("b=>window.onNativeImport('Far.scultaproject','',b)", base64.b64encode(json.dumps(far).encode()).decode())
        page.wait_for_timeout(2000)
        hidden_view = shown()

        def orange(image):
            return sum(r > 180 and 100 < g < 220 and b < 120 for r, g, b in image.getdata())
        panel.locator('[data-c=gizmo]').check()
        with_path = shown()
        assert orange(with_path) > orange(hidden_view) + 30, ('camera path not visible', orange(hidden_view), orange(with_path))
        page.screenshot(path='/tmp/g6-cinema-path.png')
        panel.locator('[data-c=gizmo]').uncheck()

        do('glb')
        expect(status).to_contain_text('Exported camera GLB')
        glb = base64.b64decode(page.evaluate('window.saved.b'))
        assert glb[:4] == b'glTF'
        doc = json.loads(glb[20:20 + int.from_bytes(glb[12:16], 'little')])
        assert doc['cameras'][0]['type'] == 'perspective' and len(doc['animations'][0]['channels']) == 2

        # MCP: a read, an edit behind the phone's review dialog, and the saved result.
        page.evaluate("""()=>{window.replies={};
            window.NativeBridge.completeMcpRequest=(id,json)=>{window.replies[id]=JSON.parse(json)};
            const mode=document.querySelector('#mcp-access');mode.value='review';mode.dispatchEvent(new Event('change'))}""")
        def call(ident, name, args):
            page.evaluate('([n,a,i])=>{window.__scultaMcpDispatch(n,a,i)}', [name, args, ident])
        def reply(ident):
            page.wait_for_function('i=>!!window.replies[i]', arg=ident)
            return page.evaluate('i=>window.replies[i]', ident)
        call('1', 'sculta_cinematic_inspect', {'time': 1.5})
        assert reply('1')['result']['sample']['camera'] == 'cam2'
        call('2', 'sculta_cinematic_set', {'sequence': 'null'})
        page.wait_for_selector('#mcp-review[open]')
        page.locator('#mcp-approve').click()
        assert reply('2')['ok'], reply('2')
        assert 'cinematic' not in project_json(export_project())
        expect(panel.locator('[data-c=summary] li')).to_have_count(0)

        panel.locator('[data-c=lod]').check()
        page.tap('#animation-play')
        page.wait_for_timeout(1500)
        page.tap('#animation-stop')
        panel.evaluate("n=>n.scrollIntoView()")
        page.screenshot(path='/tmp/g6-cinema.png')
        assert not errors, errors
        browser.close()
    server.shutdown()
print('Camera sequence touch test passed.')
