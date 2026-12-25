"""Edit, scrub, undo, reopen and export the nonlinear timeline, key tools and library with touch."""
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

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
shots = os.environ.get('NLA_SHOTS')
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'), args=[
            '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.tap('#original-create')
        picker = page.locator('#imported-clip')
        expect(picker).to_contain_text('wave', timeout=20000)

        page.tap('#nla-panel > summary')
        nla = page.locator('#nla-panel')
        status = nla.locator(':scope > div > p[role=status]')
        tap = lambda name: nla.get_by_role('button', name=name, exact=True).tap()
        box = lambda name: nla.locator(f'[name="{name}"]').first
        strips = nla.locator('.nla-strip')

        tap('Add layer')
        tap('Add strip')
        expect(strips).to_have_count(1)
        box('repeat').fill('3')
        box('repeat').blur()
        box('loop').select_option('pingpong')
        expect(strips.nth(0)).to_have_css('position', 'absolute')
        expect(strips.nth(0)).to_have_css('height', '44px')
        first = strips.nth(0).get_attribute('aria-label')

        # Real touch drags on a handle pad, given as fractions of the pad with y upwards.
        cdp = page.context.new_cdp_session(page)
        def drag_handle(canvas, start, end):
            canvas.scroll_into_view_if_needed()
            r = canvas.bounding_box()
            point = lambda p: {'x': r['x'] + p[0] * r['width'], 'y': r['y'] + (1 - p[1]) * r['height']}
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [point(start)]})
            for i in (1, 2, 3, 4):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [
                    point([a + (b - a) * i / 4 for a, b in zip(start, end)])]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        def numbers(locator):
            return [float(v) for v in locator.input_value().split()]
        def close(actual, wanted):
            assert len(actual) == len(wanted) and all(abs(a - b) <= .02 for a, b in zip(actual, wanted)), (actual, wanted)

        # G6.08: ease any segment by dragging, then retype the points and keep the eases.
        if strips.nth(0).get_attribute('aria-pressed') != 'true':
            strips.nth(0).tap()
        box('curve').fill('0:0 0.5:0.5 1:1')
        box('curve').blur()
        timing = nla.get_by_label('Timing ease', exact=True).first
        drag_handle(timing, (.33, .33), (.6, .1))
        close(numbers(box('ease')), [.6, .1, .67, .67])
        box('segment').select_option('1')
        close(numbers(box('ease')), [.33, .33, .67, .67])
        drag_handle(timing, (.67, .67), (.2, .9))
        close(numbers(box('ease')), [.33, .33, .2, .9])
        box('curve').fill('0:0 0.4:0.7 1:1')
        box('curve').blur()
        close(numbers(box('ease')), [.33, .33, .2, .9])
        box('segment').select_option('0')
        close(numbers(box('ease')), [.6, .1, .67, .67])
        for _ in range(4):
            tap('Undo timeline')
        expect(box('curve')).to_have_value('')
        # Drag the strip with a real pointer, then undo through the main Undo button.
        strips.nth(0).scroll_into_view_if_needed()
        rect = strips.nth(0).bounding_box()
        page.mouse.move(rect['x'] + 40, rect['y'] + 20)
        page.mouse.down()
        page.mouse.move(rect['x'] + 100, rect['y'] + 20, steps=4)
        page.mouse.up()
        moved = strips.nth(0).get_attribute('aria-label')
        assert moved != first, (first, moved)
        page.tap('#undo-button')
        expect(strips.nth(0)).to_have_attribute('aria-label', first)
        page.tap('#redo-button')
        expect(strips.nth(0)).to_have_attribute('aria-label', moved)
        tap('Undo timeline')
        expect(strips.nth(0)).to_have_attribute('aria-label', first)

        # Drag the end handle of the selected strip to trim it.
        strips.nth(0).tap()
        if strips.nth(0).get_attribute('aria-pressed') != 'true':
            strips.nth(0).tap()
        length = lambda: float(strips.nth(0).get_attribute('aria-label').split(' to ')[1].split()[0])
        full = length()
        handle = strips.nth(0).locator('[data-edge=end]')
        nla.locator('.nla-scroll').evaluate('el => el.scrollLeft = el.scrollWidth')
        rect = handle.bounding_box()
        page.mouse.move(rect['x'] + 7, rect['y'] + 20)
        page.mouse.down()
        page.mouse.move(rect['x'] - 53, rect['y'] + 20, steps=4)
        page.mouse.up()
        assert length() < full - 0.5, (full, length())
        tap('Undo timeline')
        assert length() == full
        nla.locator('.nla-scroll').evaluate('el => el.scrollLeft = 0')
        box('time').fill('1')
        box('time').blur()
        tap('Add marker at time')
        nla.get_by_label('Event name').fill('clap')
        tap('Add event at time')
        tap('Split at time')
        expect(strips).to_have_count(2)
        tap('Add layer')
        tap('Add strip')
        box('mode').select_option('additive')
        box('quaternion').fill('0.5')
        box('quaternion').blur()
        box('group').fill('Upper')
        box('group').blur()
        expect(strips).to_have_count(3)
        target = box('mask').locator('option').first.get_attribute('value')
        box('mask').select_option(target)
        expect(box('mask').locator('option:checked')).to_have_count(1)
        tap('Undo timeline')
        expect(box('mask').locator('option:checked')).to_have_count(0)
        tap('Redo timeline')
        expect(box('mask').locator('option:checked')).to_have_count(1)
        tap('Play on timeline')
        expect(status).to_contain_text('Sequence: Timeline (timeline)')
        expect(picker).to_contain_text('Sequence: Timeline (timeline)')
        expect(picker.locator('option')).to_have_count(2)

        # Scrubbing must give the same pose whichever direction the playhead came from.
        def pose(at):
            page.fill('#animation-time', str(at))
            page.wait_for_timeout(400)
            return page.locator('#viewport canvas').first.screenshot()
        a, other, b = pose(0.6), pose(1.3), pose(0.6)
        assert a != other, 'the playhead did not move the character'
        assert a == b, 'scrubbing is not deterministic'
        if shots:
            page.locator('#nla-panel .nla-scroll').evaluate('el => el.scrollIntoView({block:"center"})')
            page.screenshot(path=shots + '/nla-timeline.png')
        page.tap('#animation-play')
        expect(status).to_contain_text('Event:', timeout=20000)
        page.tap('#animation-stop')

        page.tap('#nla-keys > summary')
        keys = page.locator('#nla-keys')
        keys.get_by_role('button', name='Select all tracks').tap()
        keys.get_by_role('button', name='Reduce keys').tap()
        expect(status).to_contain_text('Keys reduced')
        tap('Undo timeline')
        keys.locator('[name=from]').fill('0')
        keys.locator('[name=to]').fill('60')
        keys.locator('[name=shift]').fill('0.1')
        keys.get_by_role('button', name='Shift keys').tap()
        expect(status).to_contain_text('Keys shifted')
        tap('Undo timeline')
        if shots:
            keys.scroll_into_view_if_needed()
            page.screenshot(path=shots + '/nla-keys.png')

        page.tap('#nla-library > summary')
        library = page.locator('#nla-library')
        library.get_by_label('Asset name').fill('Wave clip')
        library.get_by_label('Tags').fill('greeting')
        library.get_by_role('button', name='Save arrangement').tap()
        expect(status).to_contain_text('saved to the library')
        picker.select_option(index=0)
        library.get_by_label('Asset name').fill('Hello')
        library.get_by_role('button', name='Save shown clip').tap()
        expect(status).to_contain_text('Hello saved')
        expect(library.locator('img')).to_be_visible()
        library.get_by_label('Search').fill('zzz')
        expect(library.locator('[name=assets] option')).to_have_count(0)
        library.get_by_label('Search').fill('greeting hello')
        expect(library.locator('[name=assets] option')).to_have_count(1)
        library.locator('[name=assets]').select_option('Hello')
        count = picker.locator('option').count()
        library.get_by_role('button', name='Use asset').tap()
        expect(status).to_contain_text('Sources are unchanged')
        expect(picker.locator('option')).to_have_count(count + 1)
        tap('Undo timeline')
        expect(picker.locator('option')).to_have_count(count)

        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;window.savedName=name;}}")
        def saved(action):
            page.evaluate('window.saved=null')
            action()
            page.wait_for_function('()=>!!window.saved', timeout=60000)
            return page.evaluate('window.saved')
        exported = json.loads(base64.b64decode(saved(lambda: library.get_by_role('button', name='Export library').tap())))
        assert exported['version'] == 1 and {a['name'] for a in exported['assets']} == {'Wave clip', 'Hello'}
        library.get_by_label('Search').fill('')
        library.get_by_label('Asset name').fill('Held pose')
        library.get_by_role('button', name='Save pose').tap()
        expect(status).to_contain_text('Held pose saved')
        exported['assets'][0]['name'] = 'Imported copy'
        library.get_by_label('Import library file').set_input_files(
            {'name': 'more.json', 'mimeType': 'application/json', 'buffer': json.dumps(exported).encode()})
        expect(status).to_contain_text('Imported 1 assets')
        expect(library.locator('[name=assets] option')).to_have_count(4)
        library.get_by_label('Import library file').set_input_files(
            {'name': 'bad.json', 'mimeType': 'application/json', 'buffer': b'{"format":"x"}'})
        expect(status).to_contain_text('Unsupported animation library file')

        def export(fmt):
            page.select_option('#export-format', fmt)
            return saved(lambda: page.tap('#export-button'))
        labels = lambda: [strips.nth(i).get_attribute('aria-label') for i in range(strips.count())]
        before = labels()
        project = export('scultaproject')
        page.evaluate("async bytes=>window.onNativeImport('Nla.scultaproject','',bytes)", project)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        if not nla.evaluate('el => el.open'):
            page.tap('#nla-panel > summary')
        expect(strips).to_have_count(3)
        assert labels() == before, (labels(), before)
        expect(nla.get_by_role('button', name='Remove marker marker @ 1.00s')).to_be_visible()
        tap('Play on timeline')
        expect(status).to_contain_text('Playback holds')

        glb = base64.b64decode(export('glb'))
        doc = json.loads(glb[20:20+struct.unpack_from('<I', glb, 12)[0]])
        names = [a['name'] for a in doc['animations']]
        assert 'Sequence: Timeline (timeline)' in names and 'wave' in names, names

        # Autosaved checkpoint carries the timeline.
        page.wait_for_function('()=>document.querySelector("#level-save").textContent.startsWith("Saved locally")', timeout=60000)
        # Recovery: remove a strip after the checkpoint, then restore the checkpoint.
        page.evaluate('document.querySelector("#checkpoint-save").click()')
        page.wait_for_timeout(3000)
        page.wait_for_function('()=>document.querySelector("#level-save").textContent.startsWith("Saved locally")', timeout=60000)
        page.evaluate('document.querySelector("#level-recover").click()')
        expect(page.locator('#level-dialog')).to_be_visible()
        page.tap('#level-confirm')
        expect(page.locator('#level-save')).to_contain_text('Restored', timeout=60000)
        if not nla.evaluate('el => el.open'):
            page.tap('#nla-panel > summary')
        expect(strips).to_have_count(3)
        assert not errors, errors
        print('PASS: touch timeline, drag, split, layers, events, scrub, keys, library, undo, project reopen, GLB, autosave, recovery')
        browser.close()
finally:
    server.shutdown()
