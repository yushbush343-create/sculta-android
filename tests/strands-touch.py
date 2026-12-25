"""Grown hair at phone size: settings, combing with a finger, undo, limits, create, save, reopen and load back. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, io, json, os, shutil, threading, time
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright, expect

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp')); out.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(90000); finger = page.context.new_cdp_session(page)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("document.querySelector('#toast').hidden=true;document.body.dataset.sheet='full'")  # nothing over the picture, and room for all of it
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.saved=n;window.bytes=b}}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    value = lambda id: page.locator('#original-' + id).input_value()
    def slide(id, v): page.locator('#original-' + id).evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}", v)
    status, count = page.locator('#original-live-status'), page.locator('#original-comb-status')
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary'); page.tap('#original-hair-panel > summary')
    expect(page.locator('#original-strands')).to_be_hidden(); expect(page.locator('#original-comb')).to_be_hidden()
    page.select_option('#original-hair', 'strands'); expect(page.locator('#original-strands')).to_be_visible(); expect(page.locator('#original-locks')).to_be_hidden()
    page.select_option('#original-strand-style', 'side'); page.fill('#original-strand-length', '34'); slide('swing', 70); page.tap('#original-beard-panel > summary'); slide('beard', 80); slide('moustache', 80)
    page.tap('#original-live > summary'); expect(status).to_have_text('Drag to turn.'); expect(count).to_contain_text('0 of 200 strokes')
    view = page.locator('#original-live-view')
    def shot(name=None): return Image.open(io.BytesIO(view.screenshot(**({'path': str(out / name)} if name else {})))).convert('RGB')
    differs = lambda a, b: sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3
    page.tap('#original-comb-on'); assert page.get_attribute('#original-comb-on', 'aria-pressed') == 'true'; expect(status).to_contain_text('Drag on the hair')
    view.scroll_into_view_if_needed(); box = view.bounding_box(); at = lambda x, y: (box['x'] + box['width'] * x, box['y'] + box['height'] * y)
    def drag(*path, hold=False):
        points = [at(*q) for q in path]; send = lambda kind, q=None: finger.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': q[0], 'y': q[1], 'id': 1}] if q else []})
        send('touchStart', points[0])
        for a, b in zip(points, points[1:]):
            for i in range(1, 7): send('touchMove', (a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6))
        if not hold: send('touchEnd')
    plain = shot('strands-before.png'); scroll = page.evaluate('document.scrollingElement.scrollTop')

    # Every tool on the hair, one stroke each, down as well as sideways. The page must not scroll under the finger.
    tools = page.locator('#original-comb-tool option').evaluate_all('l=>l.map(o=>o.value)'); assert len(tools) == 16; last, still = plain, []
    for n, tool in enumerate(tools):
        page.select_option('#original-comb-tool', tool); drag((.42, .2), (.55, .24), (.6, .38)); expect(count).to_contain_text(f'{n + 1} of 200 strokes'); now = shot()
        if differs(last, now) < (.02 if tool != 'guide' else .001): still.append(tool)  # one lock is a small change
        last = now
    assert not [t for t in still if t not in ('-mask', 'direction')], still  # nothing was shaved off the picture before "grow back"
    assert page.evaluate('document.scrollingElement.scrollTop') == scroll, 'the page scrolled instead of combing'
    shot('strands-combed.png'); assert differs(plain, last) > .8

    # Undo is instant and exact, for one stroke and for all of them.
    page.tap('#original-comb-undo'); expect(count).to_contain_text('15 of 200 strokes')
    page.select_option('#original-comb-tool', 'comb'); before = shot(); drag((.4, .25), (.6, .3)); assert differs(before, shot()) > .02
    page.tap('#original-comb-undo'); expect(count).to_contain_text('15 of 200'); assert differs(before, shot()) == 0, 'undo left a trace'
    # Settings history covers strokes too, and beside the head a drag turns the picture instead.
    page.tap('#original-undo'); expect(count).to_contain_text('16 of 200'); page.tap('#original-undo'); expect(count).to_contain_text('15 of 200'); expect(status).to_contain_text('Drag on the hair')
    view.scroll_into_view_if_needed(); box = view.bounding_box(); facing = shot(); drag((.05, .08), (.4, .08)); assert differs(facing, shot()) > 1; expect(count).to_contain_text('15 of 200')
    # A cancelled touch leaves nothing behind.
    page.tap('#original-live [data-look=face]'); before = shot(); drag((.4, .25), (.55, .3), hold=True); finger.send('Input.dispatchTouchEvent', {'type': 'touchCancel', 'touchPoints': []}); expect(count).to_contain_text('15 of 200'); assert differs(before, shot()) == 0

    # Brush size and strength change what the same stroke does, and clearing takes every stroke away until undo.
    page.tap('#original-live [data-look=face]'); before, marks = shot(), {}
    for size, power in ((6, 100), (60, 100), (60, 12)):
        page.fill('#original-comb-size', str(size)); page.fill('#original-comb-power', str(power)); view.scroll_into_view_if_needed(); box = view.bounding_box()
        drag((.4, .25), (.58, .3)); expect(count).to_contain_text('16 of 200'); marks[size, power] = differs(before, shot()); page.tap('#original-comb-undo'); assert differs(before, shot()) == 0, (size, power)
    assert marks[60, 100] > marks[6, 100] * 1.5 and marks[60, 100] > marks[60, 12] * 1.5, marks
    page.tap('#original-comb-clear'); expect(count).to_contain_text('0 of 200 strokes'); page.tap('#original-undo'); expect(count).to_contain_text('15 of 200 strokes')

    # The scene gets the same groom.
    page.tap('#original-create'); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    look = """()=>{const o={};window.testView.modelRoot.traverse(m=>{if(['Hair','Beard'].includes(m.name)) o[m.name]={n:m.geometry.index.count/3,sum:[...m.geometry.attributes.position.array].reduce((s,v)=>s+v,0),map:!!m.material.map,roots:m.userData.scultaRoots?.length??0};});return o;}"""
    made = page.evaluate(look); assert made['Hair']['map'] and made['Beard']['roots'] and 1000 < made['Hair']['n'] <= 20000, made
    # Loose hair follows a head keyed by hand, moves with the sample clip, and keeps its place when the project comes back.
    loose = """t=>{const v=window.testView,m=[...v.riggedMeshes.keys()][0],s=v.riggedMeshes.get(m);if(t!==null) v.seekAnimation(t);
      return {n:s.springs?.chains.flatMap(c=>c.bones).length??0,turn:Math.max(0,...(s.springs?.chains??[]).flatMap(c=>c.bones.map(b=>2*Math.acos(Math.min(1,Math.abs(b.quaternion.w)))))),clip:v.importedClips[0]?.tracks.length};}"""
    hair = page.evaluate(loose, 0); assert hair['n'] >= 12, hair
    page.locator('.scene-item', has_text='Body').first.tap(); page.select_option('#rig-bone', 'head'); page.fill('#animation-time', '0'); page.tap('#rig-keyframe'); page.fill('#animation-time', '0.5'); page.fill('#rig-rotate-y', '50'); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe')
    page.fill('#animation-time', '1'); page.fill('#rig-rotate-y', '0'); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe')
    swung = page.evaluate(loose, .5); assert swung['turn'] > .1, swung
    page.evaluate('window.bytes=null'); page.select_option('#export-format', 'scultaproject'); page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes'); project = page.evaluate('window.bytes')
    page.reload(); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    page.evaluate("b=>window.onNativeImport('groom.scultaproject','',b)", project); page.wait_for_function("()=>[...document.querySelectorAll('.scene-item')].some(e=>e.textContent.includes('Beard'))")
    page.select_option('#workspace', 'animate'); page.locator('.scene-item', has_text='Body').first.tap(); again = page.evaluate(look)
    back = page.evaluate(loose, .5); assert back['n'] == swung['n'] and abs(back['turn'] - swung['turn']) < .02, (swung, back)
    for k in made: assert again[k]['n'] == made[k]['n'] and abs(again[k]['sum'] - made[k]['sum']) < .05 and again[k]['roots'] == made[k]['roots'], (k, made, again)
    # Loading the settings back brings every stroke.
    if not page.locator('#original-character').evaluate('e=>e.open'): page.tap('#original-character > summary')
    page.tap('#original-recall'); expect(page.locator('#original-recipe-status')).to_contain_text('Settings restored'); assert (value('hair'), value('strand-length'), value('beard')) == ('strands', '34', '80')
    page.tap('#original-live > summary'); expect(count).to_contain_text('15 of 200 strokes'); assert not errors, errors
    print('PASS grown hair:', count.inner_text())
    browser.close()
