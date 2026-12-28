"""G6.12 by touch: a graph-baked clip as a timeline source, and timeline events with the panel closed."""
import base64
import json
import os
import struct
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'), args=[
            '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(30000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')

        data = base64.b64encode((Path(__file__).parent / 'fixtures/gap6-hinge.bvh').read_bytes()).decode()
        page.evaluate("b=>window.onNativeImport('hinge.bvh','',b)", data)
        page.tap('#run-button')
        picker = page.locator('#imported-clip')
        expect(picker).to_contain_text('BVH')
        page.select_option('#workspace', 'animate')

        # Bake the default graph into a clip.
        page.tap('#clip-graph > summary')
        page.tap('[data-do=bake]')
        expect(page.locator('#clip-graph output')).to_contain_text('Baked')
        baked = next(t for t in picker.locator('option').all_inner_texts() if 'Sequence:' in t)
        baked = baked.split('. ', 1)[1].split(' · ')[0]

        # Use it as the only source of a timeline, with one marker and one strip event.
        page.tap('#nla-panel > summary')
        nla = page.locator('#nla-panel')
        status = nla.locator(':scope > div > p[role=status]')
        tap = lambda name: nla.get_by_role('button', name=name, exact=True).tap()
        box = lambda name: nla.locator(f'[name="{name}"]').first
        tap('Add layer')
        options = box('source').locator('option').all_inner_texts()
        box('source').select_option(index=options.index(baked))
        tap('Add strip')
        expect(nla.locator('.nla-strip')).to_have_count(1)
        end = float(box('out').input_value())
        box('time').fill(str(round(end / 2, 2)))
        box('time').blur()
        nla.get_by_label('Event name').fill('clap')
        tap('Add event at time')
        nla.get_by_label('Marker name').fill('beat')
        tap('Add marker at time')
        tap('Play on timeline')
        expect(status).to_contain_text('Playback holds')

        # The timeline bake of one graph clip must carry the same motion as that clip.
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        page.select_option('#export-format', 'glb')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes', timeout=60000)
        raw = base64.b64decode(page.evaluate('window.bytes'))
        doc = json.loads(raw[20:20 + struct.unpack_from('<I', raw, 12)[0]])

        def travel(name):
            anim = next(a for a in doc['animations'] if a['name'] == name)
            return max(doc['accessors'][anim['samplers'][c['sampler']]['output']]['max'][0]
                       for c in anim['channels'] if c['target']['path'] == 'translation'
                       and doc['nodes'][c['target']['node']]['name'] == 'Base')
        assert abs(travel(baked) - travel('Sequence: Timeline (timeline)')) < 1e-4, (baked, doc['animations'])

        # Close the panel, then play: both events must still be announced.
        page.tap('#nla-panel > summary')
        assert not nla.evaluate('el => el.open')
        page.evaluate("()=>{window.heard=[];document.addEventListener('sculta-animation-event',e=>window.heard.push(e.detail.name));}")
        page.fill('#animation-time', '0')
        page.tap('#animation-play')
        page.wait_for_function("()=>window.heard.includes('clap')&&window.heard.includes('beat')")
        page.tap('#animation-stop')
        assert not nla.evaluate('el => el.open')

        # Without looping, the last tick arrives already stopped: an event on the final frame is still announced, once.
        page.evaluate('''()=>{const n=document.querySelector('#nla-panel');n.open=true}''')
        box('time').fill(str(end)); box('time').blur()
        nla.get_by_label('Marker name').fill('finish')
        tap('Add marker at time')
        tap('Play on timeline')
        page.evaluate("()=>{document.getElementById('face-loop').checked=false;window.heard=[];}")
        page.fill('#animation-time', '0')
        page.evaluate("()=>document.getElementById('animation-play').click()")
        page.wait_for_function("()=>window.heard.includes('finish')")
        page.wait_for_timeout(300)
        assert page.evaluate("()=>window.heard.filter(n=>n==='finish').length") == 1
        assert not errors, errors
        print('PASS: graph-baked clip on the timeline with matching motion, events with the panel closed')
        browser.close()
finally:
    server.shutdown()
