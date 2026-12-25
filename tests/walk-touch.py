"""A walking person with loose hair and dress at phone size: create, read the speed, play, save, reopen and export for person-blender.py. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp')); out.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(90000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b}}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    def export(kind):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', kind); page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes'); return base64.b64decode(page.evaluate('window.bytes'))
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary'); page.select_option('#original-preset', 'The drowned')
    page.locator('#original-rig-preview > summary').tap(); page.select_option('#original-motion', 'walk')
    page.tap('#original-create'); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    label = page.locator('#imported-clip option').first.inner_text(); assert 'walk' in label and 'WalkSpeed' in label and float(label.split('WalkSpeed')[1]) > 2, label
    # It moves, and hair and dress move by themselves.
    page.tap('#animation-play'); page.wait_for_function("()=>Number(document.querySelector('#animation-time').value)>.3"); page.tap('#animation-stop')
    page.locator('#viewport-canvas').evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})"); page.wait_for_timeout(300); page.locator('#viewport-canvas').screenshot(path=str(out / 'person-walk.png'))
    look = """()=>{const v=window.testView,m=[...v.riggedMeshes.keys()][0],s=v.riggedMeshes.get(m);v.seekAnimation(.5);const turn=s.springs.chains.map(c=>[c.ids[0].split('_')[0],Math.max(...c.bones.map(b=>2*Math.acos(Math.min(1,Math.abs(b.quaternion.w)))))]);
      const most=k=>Math.max(...turn.filter(t=>t[0]===k).map(t=>t[1]));return {Hair:most('Hair'),Skirt:most('Skirt'),bones:m.skeleton.bones.length};}"""
    moved = page.evaluate(look); assert moved['Hair'] > .02 and moved['Skirt'] > .1, moved
    played = page.evaluate('''async()=>{const {Vector3}=await import('./vendor/three/build/three.module.js');const v=window.testView,out={};
      for(const t of [0,1/6,1/3,1/2,2/3,5/6,1]){v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
        v.modelRoot.traverse(m=>{if(!m.isSkinnedMesh) return;m.skeleton.update();const p=m.geometry.attributes.position,used=[...new Set(m.geometry.index.array)],q=new Vector3(),step=Math.ceil(used.length/300);
          (out[m.name]??={})[t]=used.filter((_,i)=>i%step===0).map(i=>{q.fromBufferAttribute(p,i);m.applyBoneTransform(i,q);return q.applyMatrix4(m.matrixWorld).toArray().map(x=>+x.toFixed(6));});});}
      v.seekAnimation(0);return out;}''')
    (out / 'person-walk.json').write_text(json.dumps(played)); (out / 'person-walk.glb').write_bytes(export('roblox')); (out / 'person-walk.fbx').write_bytes(export('binaryfbx')); project = export('scultaproject')
    # The project brings back the clip with its speed, the loose bones and the same motion.
    page.evaluate("b=>window.onNativeImport('Walk.scultaproject','',b)", base64.b64encode(project).decode()); page.wait_for_function("()=>document.querySelector('#imported-clip option')?.textContent.includes('WalkSpeed')"); page.wait_for_timeout(2500)
    assert page.locator('#imported-clip option').first.inner_text() == label; again = page.evaluate(look); assert all(abs(again[k] - moved[k]) < .01 for k in moved), (moved, again)
    assert not errors, errors
    print(f"PASS walking person: {label}, {moved['bones']} bones, hair turns {moved['Hair']:.2f} and dress {moved['Skirt']:.2f} rad halfway")
    browser.close()
