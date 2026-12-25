"""Speech on a generated person's own jaw bone, by touch at phone size: build, copy to bones, render, reopen, GLB."""
import base64, json, os, shutil
from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import expect, sync_playwright
root = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(root), **k)
    def log_message(self, *a): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), Quiet); Thread(target=server.serve_forever, daemon=True).start()

def glb(data):
    size = int.from_bytes(data[12:16], 'little'); return json.loads(data[20:20 + size])
def slide(page, target, value):
    page.locator(target).evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}", str(value))
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(60000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b}}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    def export(kind, before=None):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', kind)
        if before: before()
        page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes||document.querySelector("#toast").className.includes("error")')
        assert page.evaluate('!!window.bytes'), page.inner_text('#toast')
        return base64.b64decode(page.evaluate('window.bytes'))
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary')
    for k in ('beard', 'moustache'): page.locator('#original-' + k).evaluate("e=>{e.value=80;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.tap('#original-create')
    page.wait_for_function("()=>window.testView?.modelRoot.getObjectByName('Lashes')"); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    page.locator('#original-character').evaluate('e=>e.open=false')

    page.tap('#facial > summary'); page.tap('#acting > summary'); page.tap('#acting-fit')
    expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
    page.tap('#face-perf > summary')
    cues = [{'start': 0, 'end': .3, 'value': 'X'}, {'start': .3, 'end': .7, 'value': 'D'}, {'start': .7, 'end': .85, 'value': 'A'}, {'start': .85, 'end': 1.2, 'value': 'F'}]
    page.fill('#face-perf-cues', json.dumps({'mouthCues': cues})); page.tap('#face-perf-build')
    STATE = """()=>{const v=window.testView,b=v.modelRoot.getObjectByName('Body'),q=v.riggedMeshes.get(v.selectedObject).bones.get('jaw').quaternion;
      return {jaw:2*Math.acos(Math.min(1,Math.abs(q.w)))*180/Math.PI,aa:b.morphTargetInfluences[b.morphTargetDictionary.AA],oh:b.morphTargetInfluences[b.morphTargetDictionary.OH]};}"""
    def at(time):
        page.fill('#animation-time', str(time)); return page.evaluate(STATE)
    def shot(time, name):
        at(time)
        page.evaluate("()=>{const v=window.testView,m=v.modelRoot.getObjectByName('Body').skeleton.bones.find(b=>b.userData.scultaBoneId==='head').matrixWorld.elements;v.controls.target.set(m[12],m[13]+.05,m[14]);v.camera.position.set(m[12]+.1,m[13]+.06,m[14]+.45);v.controls.update();}")
        page.wait_for_timeout(800); page.locator('#viewport-canvas').screenshot(path=str(out / f'face-bones-{name}.png'))
    shapes = at(.5); assert shapes['aa'] > .9 and shapes['jaw'] < .01, shapes
    shot(.5, 'shapes')
    page.tap('#face-perf-bones')
    status = page.inner_text('#face-perf-status'); assert 'Bone face 1' in status, status
    bones = at(.5); assert bones['aa'] == 0 and abs(bones['jaw'] - 16.15) < .5, bones
    shot(.5, 'bone'); shot(0, 'rest')
    assert at(.78)['jaw'] < 1 and at(0)['jaw'] < .01 and at(1.05)['oh'] > .8
    saved = export('scultaproject'); page.evaluate("b=>window.onNativeImport('Bones.scultaproject','',b)", base64.b64encode(saved).decode())
    page.wait_for_function("()=>document.querySelector('#toast').textContent.startsWith('Opened project')")
    again = at(.5); assert abs(again['jaw'] - bones['jaw']) < .01 and again['aa'] == 0, again
    doc = glb(export('glb'))
    jaw = next(i for i, n in enumerate(doc['nodes']) if n.get('name') == 'jaw')
    assert any(c['target'] == {'node': jaw, 'path': 'rotation'} for a in doc['animations'] for c in a['channels']), [a.get('name') for a in doc['animations']]
    # The Face bones panel: pose by slider, key, remove, reopen. This rig has a jaw and two eyes, so only those are offered.
    page.tap('#bone-face > summary')
    shown = page.eval_on_selector_all('#bone-face input[type=range]', 'l=>l.filter(e=>!e.parentElement.hidden).map(e=>e.id.slice(10))')
    assert shown == ['jawOpen', 'gazeYaw', 'gazePitch'], shown
    MORPHS = "()=>[...window.testView.modelRoot.getObjectByName('Body').morphTargetInfluences]"
    at(2); shapes_before = page.evaluate(MORPHS)
    slide(page, '#bone-face-jawOpen', 100); posed = page.evaluate(STATE)
    assert abs(posed['jaw'] - 16.15) < .5, posed
    assert page.evaluate(MORPHS) == shapes_before, 'bone sliders leave shape keys alone'
    slide(page, '#bone-face-gazeYaw', -50); assert page.input_value('#bone-face-jawOpen') == '100'
    page.tap('#bone-face-key'); assert 'keyed at 2.00' in page.inner_text('#bone-face-status')
    assert at(0)['jaw'] < .01 and abs(at(2)['jaw'] - posed['jaw']) < .01
    assert page.input_value('#bone-face-gazeYaw') == '-50'
    page.locator('#bone-face').screenshot(path=str(out / 'face-bones-panel.png'))
    saved = export('scultaproject'); page.evaluate("b=>window.onNativeImport('Keyed.scultaproject','',b)", base64.b64encode(saved).decode())
    page.wait_for_function("()=>document.querySelector('#toast').textContent.startsWith('Opened project')")
    assert abs(at(2)['jaw'] - posed['jaw']) < .01
    if not page.locator('#bone-face').evaluate('e=>e.open'): page.tap('#bone-face > summary')
    page.tap('#bone-face-unkey'); assert 'removed' in page.inner_text('#bone-face-status')
    assert at(2)['jaw'] < 1
    assert not errors, errors
    print(f"PASS speech on the jaw bone: {bones['jaw']:.1f} degrees open, reopen, GLB; face bone sliders, key, reopen, remove")
    browser.close()
