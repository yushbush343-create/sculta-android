"""Build, sequence, save and reopen animation strips at Android-sized touch dimensions."""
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
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'), args=[
            '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.on('dialog',lambda dialog:dialog.accept())
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.once('dialog', lambda d: d.accept())
        page.tap('#original-create')
        picker = page.locator('#imported-clip')
        expect(picker).to_contain_text('wave', timeout=20000)
        page.fill('#animation-time','0')
        page.tap('#animation-keyframe')
        page.fill('#animation-time','1')
        page.tap('#animation-keyframe')
        page.tap('#motion-panel > summary')
        assert page.locator('#strip-composer > summary').evaluate('''summary=>{
            summary.click();
            return [...document.querySelectorAll("#strip-composer select:first-of-type option")].some(o=>o.textContent==='wave');
        }'''), 'Strip source must be available immediately on open'
        composer = page.locator('#strip-composer')
        add = composer.get_by_role('button', name='Add strip')
        add.tap()
        composer.get_by_label('Source').select_option('native')
        add.tap()
        second = composer.locator('fieldset').nth(1)
        second.get_by_label('Start (s)').fill('0.25')
        second.get_by_label('Speed').fill('0')
        save = composer.get_by_role('button', name='Create sequence clip')
        save.tap()
        expect(composer.get_by_role('status')).to_contain_text('positive speed')
        expect(picker.locator('option')).to_have_count(1)
        second.get_by_label('Speed').fill('1.5')
        second.get_by_label('Repeat').fill('1.5')
        second.get_by_label('Fade in (s)').fill('0.25')
        second.get_by_label('Weight').fill('0.65')
        second.get_by_label('Target mask').select_option(label='Body')
        composer.get_by_label('Sequence name').fill('Double Wave')
        save.tap()
        expect(composer.get_by_role('status')).to_contain_text('Source clips are unchanged')
        expect(picker).to_have_value('1')
        expect(picker.locator('option')).to_have_count(2)
        page.tap('#animation-play')
        expect(page.locator('#animation-status')).to_have_text('PLAYING')
        page.tap('#animation-stop')

        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")
        def export(fmt):
            page.evaluate('window.saved=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.saved')
            return page.evaluate('window.saved')

        project = export('scultaproject')
        page.evaluate("async bytes=>window.onNativeImport('Sequence.scultaproject','',bytes)", project)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        expect(picker).to_contain_text('Sequence: Double Wave')
        assert 'wave' in picker.inner_text()
        expect(picker.locator('option')).to_have_count(2)
        if not page.locator('#motion-panel').evaluate('el => el.open'):
            page.tap('#motion-panel > summary')
        if not composer.evaluate('el => el.open'):
            page.tap('#strip-composer > summary')
        expect(composer.get_by_label('Sequence name')).to_have_value('Double Wave')
        expect(composer.locator('fieldset').nth(0).locator('legend')).to_contain_text('wave')
        expect(second.locator('legend')).to_contain_text('Timeline')
        expect(second.get_by_label('Start (s)')).to_have_value('0.25')
        expect(second.get_by_label('Speed')).to_have_value('1.5')
        expect(second.get_by_label('Repeat')).to_have_value('1.5')
        expect(second.get_by_label('Fade in (s)')).to_have_value('0.25')
        expect(second.get_by_label('Weight')).to_have_value('0.65')
        expect(second.get_by_label('Target mask').locator('option:checked')).to_have_text('Body')
        composer.get_by_label('Sequence name').fill('Double Wave Edit')
        save.tap()
        expect(picker.locator('option')).to_have_count(3)
        expect(picker).to_contain_text('Sequence: Double Wave Edit')
        glb = base64.b64decode(export('glb'))
        doc = json.loads(glb[20:20+struct.unpack_from('<I',glb,12)[0]])
        animations = {a['name']: a for a in doc['animations']}
        assert 'wave' in animations and 'Sequence: Double Wave' in animations, list(animations)
        assert animations['Sequence: Double Wave']['channels']
        assert animations['Sequence: Double Wave Edit']['channels']
        assert not any(name.startswith('Sculta draft source') for name in animations)
        assert not errors, errors
        print('PASS: touch layers, native and imported sources, invalid input, recipe and mask reopen, rebake, and clean animated GLB')
        browser.close()
finally:
    server.shutdown()
