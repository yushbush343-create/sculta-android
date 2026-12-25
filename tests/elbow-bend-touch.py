"""Key a fresh child's left elbow at 0, 120, 135 and 150 degrees in the editor,
save and reopen the project, and check the evaluated rotation and bend weights.

Rotations are compared as quaternions relative to the bone's rest rotation
(swing angle and axis), not as Euler fields: the rig panel's Euler readout of
one rotation is not unique. Optional outputs for Blender and phone review:
SCULTA_ELBOW_PROJECT, SCULTA_ELBOW_GLB, SCULTA_ELBOW_FBX, SCULTA_ELBOW_JSON
(evaluated weights per key) and SCULTA_ELBOW_SHOTS (directory of viewport
captures at each key).
"""
import base64
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright

KEYS = [(0.0, 0), (1.0, 120), (2.0, 135), (3.0, 150)]  # timeline seconds, elbow flexion degrees
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()

EVALUATE = '''async times => {
  const {Quaternion,Vector3}=await import('/vendor/three/build/three.module.js');
  const view=window.testView,body=view.modelRoot.getObjectByName('Body'),state=view.riggedMeshes.get(body);
  const rest=state.rig.bones.find(b=>b.id==='elbow.L');
  return times.map(t=>{
    view.applyAnimationPose(t);
    const q=state.bones.get('elbow.L').quaternion.clone();
    const d=new Quaternion().fromArray(rest.restTransform.quaternion).invert().multiply(q).normalize();
    const angle=2*Math.acos(Math.min(1,Math.abs(d.w)))*180/Math.PI;
    const axis=new Vector3(d.x,d.y,d.z).normalize().multiplyScalar(Math.sign(d.w)||1).toArray();
    return {t,quaternion:q.toArray(),angle,axis};
  });
}'''

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(16000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate('''async () => {
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const original=ScultaViewport.prototype.applyAnimationPose;
      ScultaViewport.prototype.applyAnimationPose=function(time){window.testView=this;return original.call(this,time);};
    }''')
    page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")

    def export(fmt):
        page.evaluate('window.saved=null')
        page.select_option('#export-format', fmt)
        page.tap('#export-button')
        for _ in range(150):
            if data := page.evaluate('window.saved'):
                return data
            page.wait_for_timeout(100)
        raise AssertionError(page.locator('#toast').inner_text())

    page.select_option('#workspace', 'animate')
    page.tap('#original-character summary')
    page.select_option('#original-body', 'child')
    page.tap('#original-create')
    expect(page.locator('#rigging-status')).to_contain_text('55 BONES', timeout=20000)
    page.tap('#original-character summary')
    page.fill('#animation-time', '0.1')
    page.fill('#animation-time', '0')
    assert page.evaluate("()=>window.testView.selectedObject?.name") == 'Body'
    assert page.evaluate("()=>!window.testView.modelRoot.getObjectByName('Body').morphTargetInfluences?.length")
    rest = page.evaluate("()=>window.testView.riggedMeshes.get(window.testView.selectedObject).rig.bones.find(b=>b.id==='elbow.L').restTransform.quaternion")
    page.select_option('#rig-bone', 'elbow.L')
    for time, degrees in KEYS:
        page.fill('#animation-time', f'{time:g}')
        # Anatomical flexion is -Y in the left elbow's frame (BEND_FLEXION); the
        # panel sets the absolute local rotation, so this assumes an identity rest.
        assert max(abs(a - b) for a, b in zip(rest, [0, 0, 0, 1])) < 1e-6, rest
        for axis, value in zip('xyz', (0, -degrees, 0)):
            page.fill(f'#rig-rotate-{axis}', str(value))
        page.tap('#rig-apply-rotation')
        page.tap('#rig-keyframe')
        expect(page.locator('#toast')).to_contain_text('Skeletal keyframe recorded')

    times = [t for t, _ in KEYS] + [0.5, 1.5, 2.5]
    before = page.evaluate(EVALUATE, times)
    for row, (_, degrees) in zip(before, KEYS):
        assert abs(row['angle'] - degrees) < 0.01, (row['t'], row['angle'])
        if degrees:
            assert max(abs(a - b) for a, b in zip(row['axis'], [0, -1, 0])) < 1e-6, row['axis']
    shots = os.environ.get('SCULTA_ELBOW_SHOTS')
    if shots:
        Path(shots).mkdir(parents=True, exist_ok=True)

    project = export('scultaproject')
    if path := os.environ.get('SCULTA_ELBOW_PROJECT'):
        Path(path).write_bytes(base64.b64decode(project))
    page.evaluate("async bytes => window.onNativeImport('Elbow.scultaproject','',bytes)", project)
    expect(page.locator('#toast')).to_contain_text('Opened project')
    page.fill('#animation-time', '0.1')
    page.fill('#animation-time', '0')
    after = page.evaluate(EVALUATE, times)
    for a, b in zip(before, after):
        assert max(abs(x - y) for x, y in zip(a['quaternion'], b['quaternion'])) < 1e-6, (a['t'], a['quaternion'], b['quaternion'])
    if shots:
        for time, degrees in KEYS:
            page.fill('#animation-time', f'{time:g}')
            page.wait_for_timeout(300)
            page.locator('#viewport').screenshot(path=f'{shots}/editor-{degrees}.png')

    for fmt, env in (('glb', 'SCULTA_ELBOW_GLB'), ('binaryfbx', 'SCULTA_ELBOW_FBX')):
        data = base64.b64decode(export(fmt))
        if path := os.environ.get(env):
            Path(path).write_bytes(data)
    if path := os.environ.get('SCULTA_ELBOW_JSON'):
        Path(path).write_text(json.dumps(after))
    # A project saved with the first generated body keeps its mesh and its stored bend shapes.
    old = Path(__file__).resolve().parents[1] / 'docs/gap3-evidence/deep-bend/child-elbow-bends.scultaproject'
    page.evaluate("async bytes => window.onNativeImport('Old.scultaproject','',bytes)", base64.b64encode(old.read_bytes()).decode())
    page.wait_for_function("()=>window.testView.modelRoot.getObjectByName('Sclera')")
    page.fill('#animation-time', '3')
    kept = page.evaluate('''()=>{const b=window.testView.modelRoot.getObjectByName('Body');
      return [b.userData.scultaVolumes.length,b.morphTargetInfluences[b.morphTargetDictionary['Joint_bend_elbow.L_0_150']]];}''')
    assert kept[0] == 4 and kept[1] > .9, kept
    assert len(base64.b64decode(export('glb'))) > 100000
    assert not errors, errors
    print('PASS child elbow keyed, saved, reopened and exported', flush=True)
