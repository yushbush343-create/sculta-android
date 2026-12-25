"""G6.10 by touch on a generated creature's Walk and Run clips: detect foot plants, sync, then crossfade."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread

import base64
import json
import math
from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
shots = os.environ.get('NLA_SHOTS')
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'), args=[
            '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(60000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#monster summary')
        page.select_option('#monster-kind', 'Hound')
        page.tap('#monster-create')
        page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('Hound ready')")
        picker = page.locator('#imported-clip')
        expect(picker).to_contain_text('Run')

        page.tap('#nla-panel > summary')
        nla = page.locator('#nla-panel')
        status = nla.locator(':scope > div > p[role=status]')
        tap = lambda name: nla.get_by_role('button', name=name, exact=True).tap()
        box = lambda name: nla.locator(f'[name="{name}"]').first
        strips = nla.locator('.nla-strip')

        def add(clip):
            options = box('source').locator('option').all_inner_texts()
            box('source').select_option(index=options.index(clip))
            tap('Add strip')

        def put(name, value):
            box(name).fill(value)
            box(name).blur()

        def plants():
            return [float(v) for v in box('plants').input_value().split()]

        # Walk leads, Run follows on its own layer.
        lengths = {}
        for clip in ('Walk', 'Run'):
            tap('Add layer')
            add(clip)
            put('sync', 'gait')
            lengths[clip] = float(box('out').input_value())
            # Walk is marked and Run is not yet, so the panel says why they are not lined up.
            warning = nla.get_by_text('Foot sync needs the same number')
            expect(warning).to_have_count(1 if clip == 'Run' else 0)
            tap('Detect foot plants')
            expect(status).to_contain_text('Foot plants marked for 4 feet')
            left, right = plants()
            found = [left / lengths[clip], right / lengths[clip]]
            wanted = [0, .5] if clip == 'Walk' else [0, .88]
            assert all(abs((a - b + .5) % 1 - .5) <= .05 for a, b in zip(found, wanted)), (clip, found)
            expect(warning).to_have_count(0)
        assert len(picker.locator('option').all_inner_texts()) >= 2
        # The follower takes the leader's cycle length.
        ends = [float(strips.nth(i).get_attribute('aria-label').split(' to ')[1].split()[0]) for i in range(2)]
        assert abs(ends[0] - ends[1]) < .011, ends

        # Playing the synced layers locks the planted feet: the exported leg channels are re-keyed at 60 per second.
        tap('Play on timeline')
        expect(status).to_contain_text('Playback holds')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        page.select_option('#export-format', 'glb')
        page.tap('#export-button')
        for _ in range(100):
            if page.evaluate('!!window.bytes'):
                break
            page.wait_for_timeout(200)
        glb = base64.b64decode(page.evaluate('window.bytes'))
        gltf = json.loads(glb[20:20 + int.from_bytes(glb[12:16], 'little')])
        clip = next(c for c in gltf['animations'] if c['name'].startswith('Sequence:'))
        count = lambda c: gltf['accessors'][clip['samplers'][c['sampler']]['input']]['count']
        legs = {gltf['nodes'][c['target']['node']]['name']: count(c) for c in clip['channels']
                if c['target']['path'] == 'rotation'}
        wanted = math.ceil(ends[0] * 60) + 1
        assert all(abs(legs[side + part] - wanted) <= 1 for side in ('Left', 'Right') for part in ('Thigh', 'Shin', 'Foot')), (wanted, legs)
        assert abs(legs['Chest'] - wanted) > 1, ('the spine should keep its own keys', legs)

        # Crossfade on one layer: Walk, then Run starting inside it.
        tap('Undo timeline')
        for _ in range(12):
            if not strips.count():
                break
            tap('Undo timeline')
        expect(strips).to_have_count(0)
        tap('Add layer')
        add('Walk')
        tap('Zoom in')
        tap('Zoom in')
        put('time', str(round(lengths['Walk'] - .3, 1)))
        add('Run')
        expect(strips).to_have_count(2)
        box('multi').check()
        strips.nth(0).tap(position={'x': 20, 'y': 20})
        expect(nla.locator('.nla-strip[aria-pressed=true]')).to_have_count(2)
        tap('Crossfade selected')
        box('multi').uncheck()
        start = float(strips.nth(1).get_attribute('aria-label').split(', ')[1].split()[0])
        overlap = lengths['Walk'] - start
        strips.nth(1).tap()
        if strips.nth(1).get_attribute('aria-pressed') != 'true':
            strips.nth(1).tap()
        assert .15 < overlap < lengths['Run'] and abs(float(box('blendIn').input_value()) - overlap) < .02, (overlap, box('blendIn').input_value())
        tap('Play on timeline')
        expect(status).to_contain_text('Playback holds')

        def pose(at):
            page.fill('#animation-time', str(at))
            page.wait_for_timeout(400)
            return page.locator('#viewport canvas').first.screenshot()
        faded = pose(round(start + overlap / 2, 2))
        # The same instant without the fade shows a different pose.
        tap('Undo timeline')
        assert pose(round(start + overlap / 2, 2)) != faded, 'the crossfade did not change the pose'
        tap('Redo timeline')
        if shots:
            nla.locator('.nla-scroll').evaluate('el => el.scrollIntoView({block:"center"})')
            page.screenshot(path=shots + '/nla-crossfade.png')
        assert not errors, errors
        print('PASS: foot plants on Walk and Run, sync length, crossfade and its pose by touch')
        browser.close()
finally:
    server.shutdown()
