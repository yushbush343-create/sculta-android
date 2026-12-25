"""G6.23 by touch: edit the behaviour graph, bake, let a scene volume and a button raise events, keep it in the project."""
import functools, http.server, os, shutil, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(180000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if 'Content Security Policy' in m.text and 'frame-ancestors' not in m.text else None)
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    page.select_option('#workspace', 'animate')
    page.tap('#monster summary')
    page.select_option('#monster-kind', 'Hound')
    page.once('dialog', lambda d: d.accept())
    page.tap('#monster-create')
    page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('Hound ready')")
    page.tap('#procedural-panel > summary')
    panel, status = page.locator('#procedural-panel'), page.locator('#procedural-panel output')
    page.select_option('[name=preset]', 'walk')
    page.tap('#procedural-panel [data-do=add]')
    steps = page.locator('.procedural-steps li')
    steps.nth(1).locator('[name=s-gesture]').select_option('shake')
    steps.nth(1).locator('[name=s-speed]').fill('0')
    steps.nth(1).locator('[name=s-speed]').blur()
    panel.locator('[name=length]').fill('10')
    graph = panel.locator('.behaviour-graph')
    graph.locator('summary').tap()
    box = lambda name: graph.get_by_role('button', name=f'Step {name}', exact=True)
    expect(graph.locator('.behaviour-node')).to_have_count(4)  # two steps, end and back

    # Drag a box by touch.
    cdp = page.context.new_cdp_session(page)
    box('2').scroll_into_view_if_needed()
    r = box('2').bounding_box()
    x, y = r['x'] + r['width'] / 2, r['y'] + r['height'] / 2
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
    for i in range(1, 6):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x - 4 * i, 'y': y + 16 * i}]})
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    page.wait_for_timeout(1000)
    moved = box('2').get_attribute('transform')
    assert moved != 'translate(184,132)', moved

    def connect(source, kind, value, target):
        box(source).tap()
        graph.locator('[data-g=kind]').select_option(kind)
        graph.locator('[data-g=value]').fill(value)
        graph.locator('[data-g=connect]').tap()
        (box(target) if target not in ('end', 'back') else graph.get_by_role('button', name=target, exact=True)).tap()
        expect(status).to_contain_text('Connected')

    connect('1', 'next', '1', '1')
    connect('1', 'on', 'door', '2')
    connect('1', 'on', 'hit', '2')
    connect('2', 'next', '1', '1')
    field = lambda i, key: steps.nth(i).locator(f'[name=s-{key}]')
    expect(field(0, 'on')).to_have_value('door=2, hit=2')
    expect(field(0, 'next')).to_have_value('1:1')
    # Delete an arrow, then take the deletion back.
    graph.get_by_role('button', name='On hit: 1 to 2').tap()
    graph.locator('[data-g=unlink]').tap()
    expect(field(0, 'on')).to_have_value('door=2')
    graph.locator('[data-g=undo]').tap()
    expect(field(0, 'on')).to_have_value('door=2, hit=2')
    graph.screenshot(path='/tmp/behaviour-graph.png')

    # A volume ahead of the Hound raises "door" without any typed event.
    page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;
      const zone=new T.Mesh(new T.BoxGeometry(4,1,1),new T.MeshStandardMaterial());zone.name='event_door';zone.position.set(0,.5,4);zone.visible=false;v.modelRoot.add(zone);}""")
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('Scene raised: door at')
    expect(status).to_contain_text('1 → 2 → 1')

    # An event raised during playback is taken where the playhead is, and playback goes on.
    z = "t=>{const v=window.testView;v.seekAnimation(t);return [...v.riggedMeshes.values()][0].bones.get('Root').position.z;}"
    keys = "()=>{const v=window.testView,was=v.animationCurrentTime;const out=[];for(let i=0;i<=100;i++){v.seekAnimation(i/10);out.push([...v.riggedMeshes.values()][0].bones.get('Root').position.z);}v.seekAnimation(was);return out;}"
    before = page.evaluate(keys)
    panel.locator('[name=raise]').fill('hit')
    # Pressed from script so that no frame passes between starting playback and the press: a tap takes seconds here.
    playing = page.evaluate("""()=>{const v=window.testView;v.seekAnimation(1);v.playAnimation(false);
      document.querySelector('#procedural-panel [data-do=raise]').click();const on=v.animationPlaying;v.animationPlaying=false;return on;}""")
    assert playing, 'playback stopped'
    expect(status).to_contain_text('Took “hit” at')
    at = float(panel.locator('[name=events]').input_value().split('hit@')[1])
    assert 1 <= at < 8, at
    after = page.evaluate(keys)
    # Unchanged well before the event; the Hound stands through the step it jumped to.
    assert all(abs(a - b) < 1e-6 for i, (a, b) in enumerate(zip(before, after)) if i / 10 < at - 1.5)
    moved_by = lambda run: run[int((at + 1.9) * 10)] - run[int((at + 1.1) * 10)]
    assert moved_by(after) < .1, (at, moved_by(before), moved_by(after))
    print('raised at', at, 'distance in the second after, before and after:', moved_by(before), moved_by(after))
    panel.locator('[name=raise]').fill('nobody')
    page.tap('#procedural-panel [data-do=raise]')
    expect(status).to_contain_text('does not listen')

    # The behaviour and its layout are reusable after a project reopen.
    panel.locator('[name=name]').fill('Guard')
    page.tap('#procedural-panel [data-do=keep]')
    page.select_option('#export-format', 'scultaproject')
    page.tap('#export-button')
    project = page.wait_for_function('()=>window.bytes', timeout=120000).json_value()
    page.evaluate('()=>{window.old=window.testView.modelRoot;}')
    page.evaluate("b=>window.onNativeImport('g.scultaproject','',b)", project)
    page.wait_for_function('()=>window.testView.modelRoot!==window.old')
    expect(page.locator('#run-button')).to_be_enabled()
    page.select_option('#workspace', 'animate')
    page.select_option('[name=preset]', 'run')
    page.select_option('[name=saved]', 'Guard')
    page.tap('#procedural-panel [data-do=load]')
    expect(field(0, 'on')).to_have_value('door=2, hit=2')
    assert box('2').get_attribute('transform') == moved
    assert not errors, errors
    browser.close()
    print('PASS')
server.shutdown()
