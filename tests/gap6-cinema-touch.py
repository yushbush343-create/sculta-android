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
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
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
        expect(status).to_contain_text('audio attached')
        assert project_json(export_project())['cinematic']['audio'] == {'name': 'line.wav', 'offset': .5, 'duration': 1}
        do('play')
        page.wait_for_timeout(1000)
        do('stop')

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
