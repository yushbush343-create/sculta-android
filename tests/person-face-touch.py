"""Expressions, gaze and the Roblox face by touch at phone size: fit, mix, key, play, reopen, export on bones."""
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
PLACES = """async times=>{const {Vector3}=await import('./vendor/three/build/three.module.js');const v=window.testView,out={},wave=v.importedMixer;
  // The file holds the Expression clip alone, so leave the wave out here too.
  v.importedMixer=null;v.modelRoot.getObjectByName('Body').skeleton.bones.forEach(b=>b.quaternion.identity());
  for(const t of times){v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
    for(const n of ['Body','Teeth','Lashes','Eyes','Beard']){const m=v.modelRoot.getObjectByName(n);m.skeleton.update();const used=[...new Set(m.geometry.index.array)],q=new Vector3(),step=Math.ceil(used.length/400);
      (out[n]??={})[t]=used.filter((_,i)=>i%step===0).map(i=>{m.getVertexPosition(i,q);return q.applyMatrix4(m.matrixWorld).toArray().map(x=>+x.toFixed(6));});}}
  v.importedMixer=wave;return out;}"""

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

    # Gaze needs no fitted face. It stops at its limits.
    page.tap('#facial > summary'); page.tap('#acting > summary')
    expect(page.locator('#acting-gaze')).to_be_visible(); slide(page, '#acting-side', 100)
    turn = page.evaluate("()=>{const q=window.testView.riggedMeshes.get(window.testView.selectedObject).bones.get('eye.R').quaternion;return 2*Math.acos(q.w)*180/Math.PI;}"); assert abs(turn - 26) < .01, turn
    slide(page, '#acting-side', 0)

    # Ten shapes, then the wider set behind them.
    page.tap('#acting-fit'); expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
    page.tap('#acting-more > summary'); assert page.locator('#acting-wide input:visible').count() == 0; page.tap('#acting-widen'); expect(page.locator('#acting-status')).to_contain_text('Fitted 43 shapes'); expect(page.locator('#acting-widen')).to_be_hidden()
    assert page.locator('#acting-wide input:visible').count() == 29
    scream = page.locator('#acting-wide label').filter(has_text='Scream').locator('input')
    page.fill('#animation-time', '0'); page.tap('[data-face=zero]'); page.tap('[data-face=key]')
    page.fill('#animation-time', '0.5'); scream.evaluate("e=>{e.value=100;e.dispatchEvent(new Event('input',{bubbles:true}));}"); slide(page, '#acting-side', -80); slide(page, '#acting-rise', -100); page.tap('[data-face=key]')
    page.fill('#animation-time', '1'); page.tap('[data-face=zero]'); slide(page, '#acting-weight-3', 100); slide(page, '#acting-rise', 60); page.tap('[data-face=key]')
    expect(page.locator('#face-status')).to_contain_text('3 facial keys')
    state = """()=>{const v=window.testView,b=v.modelRoot.getObjectByName('Body'),d=b.morphTargetDictionary,t=v.modelRoot.getObjectByName('Teeth');
      return {lids:b.morphTargetInfluences[d['Lids down']],scream:b.morphTargetInfluences[d.Scream],teeth:t.morphTargetInfluences[t.morphTargetDictionary.Scream],side:document.querySelector('#acting-side').value,rise:document.querySelector('#acting-rise').value,bones:b.skeleton.bones.length,shapes:b.geometry.morphAttributes.position.length};}"""
    page.fill('#animation-time', '0.5'); mid = page.evaluate(state); assert mid == {'lids': 1, 'scream': 1, 'teeth': 1, 'side': '-80', 'rise': '-100', 'bones': 76, 'shapes': 43}, mid
    played = page.evaluate(PLACES, [0, .25, .5, .75, 1])
    page.evaluate("()=>{const v=window.testView,m=v.modelRoot.getObjectByName('Body').skeleton.bones.find(b=>b.userData.scultaBoneId==='head').matrixWorld.elements;v.seekAnimation(.5);v.controls.target.set(m[12],m[13]+.07,m[14]);v.camera.position.set(m[12]+.2,m[13]+.09,m[14]+.62);v.controls.update();}")
    page.wait_for_timeout(600); page.locator('#viewport-canvas').screenshot(path=str(out / 'person-scream.png'))

    saved = export('scultaproject'); page.evaluate("b=>window.onNativeImport('Face.scultaproject','',b)", base64.b64encode(saved).decode())
    page.wait_for_function("()=>document.querySelector('#toast').textContent.startsWith('Opened project')"); page.fill('#animation-time', '0.5')
    assert page.evaluate(state) == mid, page.evaluate(state)

    # Roblox file: bones instead of shape keys. The scene keeps its shape keys.
    clip = lambda: (expect(page.locator('#face-bones-row')).to_be_visible(), page.select_option('#studio-clip', 'Expression'))
    roblox = export('roblox', clip); (out / 'person-face-roblox.glb').write_bytes(roblox); doc = glb(roblox)
    assert not any(t for m in doc['meshes'] for q in m['primitives'] for t in q.get('targets', [])), 'shape keys left'
    face = [n for n in doc['nodes'] if n.get('name', '').startswith('Face_')]; assert 25 <= len(face) < 50, len(face)
    moving = {doc['nodes'][c['target']['node']]['name'] for a in doc['animations'] for c in a['channels']}
    assert len(doc['animations']) == 1 and len([n for n in moving if n.startswith('Face_')]) > 20 and {'jaw', 'eye.L', 'eye.R'} <= {n.replace('eyeL', 'eye.L').replace('eyeR', 'eye.R') for n in moving}, moving
    assert page.evaluate(state) == mid, 'export changed the scene'
    # The wave holds an arm up right now. The file must still rest in the bind pose, and the scene must keep its pose.
    lifted = "()=>window.testView.modelRoot.getObjectByName('Body').skeleton.bones.filter(b=>Math.abs(b.quaternion.w)<.9999).length"
    assert page.evaluate(lifted) > 3
    joints = {j for s in doc['skins'] for j in s['joints']}; turned = [doc['nodes'][j]['name'] for j in joints if abs(doc['nodes'][j].get('rotation', [0, 0, 0, 1])[3]) < .99999]
    assert not turned, f'bones turned at rest: {turned}'
    plain = export('binaryfbx', lambda: page.select_option('#studio-clip', 'Expression')); assert b'BlendShapeChannel' in plain
    bones = export('binaryfbx', lambda: (page.select_option('#studio-clip', 'Expression'), page.tap('#face-bones'))); assert b'BlendShapeChannel' not in bones and b'Face_oris05' in bones
    (out / 'person-face-roblox.fbx').write_bytes(bones); (out / 'person-face.fbx').write_bytes(plain); (out / 'person-face.json').write_text(json.dumps(played))
    assert not errors, errors
    print(f"PASS person face: 43 shapes, gaze, reopen, {len(face)} face bones, Roblox GLB {len(roblox)/1e6:.1f} MB")
    browser.close()
