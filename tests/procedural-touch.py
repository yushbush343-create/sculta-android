"""Behaviour steps, bake, secondary motion, undo, scene ground, project-saved behaviours and GLB export by touch on a generated Hound."""
import base64, functools, http.server, json, os, shutil, struct, threading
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
    page.set_default_timeout(180000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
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
    status = page.locator('#procedural-panel output')
    # Hips travel along +Z in the baked keys, and the pose on screen follows them.
    keys = "()=>{const s=[...window.testView.riggedMeshes.values()][0];return Object.fromEntries([...s.tracks].map(([id,t])=>[id,t.keyframes.length]));}"
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('on 4 legs')
    print(status.inner_text())
    baked = page.evaluate(keys)
    assert baked['Root'] > 100 and baked['LeftFoot'] > 100, baked
    travel = page.evaluate("()=>{const v=window.testView;v.seekAnimation(6);const s=[...v.riggedMeshes.values()][0];const z=s.bones.get('Root').position.z;v.seekAnimation(0);return z;}")
    assert travel > 2, travel
    page.tap('#procedural-panel [data-do=secondary]')
    expect(status).to_contain_text('Trailed')
    print(status.inner_text())
    page.tap('#procedural-panel [data-do=undo]')
    # A loose part picked by hand: the tail from its second bone on. A leg is refused.
    def pick(pattern):
        page.locator('#rig-bone').evaluate("(e,p)=>{e.value=[...e.options].map(o=>o.value).find(v=>new RegExp(p).test(v));e.dispatchEvent(new Event('change',{bubbles:true}));}", pattern)
    page.select_option('[name=chains]', 'selected')
    pick('Foot')
    page.tap('#procedural-panel [data-do=secondary]')
    expect(status).to_contain_text('not a body bone')
    pick('^Tail_?0*2$')
    page.tap('#procedural-panel [data-do=secondary]')
    expect(status).to_contain_text('Trailed')
    print(status.inner_text())
    page.tap('#procedural-panel [data-do=undo]')
    page.select_option('[name=chains]', '')
    page.tap('#procedural-panel [data-do=undo]')
    assert page.evaluate(keys) == {}, page.evaluate(keys)
    page.select_option('[name=terrain]', 'stairs')
    page.select_option('[name=preset]', 'walk')
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('Baked')
    page.tap('#procedural-panel summary:has-text("Behaviour JSON")')
    page.tap('#procedural-panel [data-do=json]')
    assert '"stairs"' in page.input_value('#procedural-panel textarea')
    page.evaluate("window.testView.seekAnimation(3)")
    page.locator('#viewport-canvas').screenshot(path='/tmp/procedural-hound-stairs.png')
    page.locator('#procedural-panel').evaluate('n=>n.scrollIntoView()')
    page.screenshot(path='/tmp/procedural-panel.png')
    # A ramp of ordinary meshes in the scene is walked up; an edited two-step behaviour is kept by name in the project.
    page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;
      const ramp=new T.Mesh(new T.BoxGeometry(4,.1,8),new T.MeshStandardMaterial({color:'#668'}));ramp.name='Ramp';ramp.rotation.x=-.12;ramp.position.set(0,.2,5);v.modelRoot.add(ramp);}""")
    page.select_option('[name=preset]', 'walk')
    page.tap('#procedural-panel [data-do=add]')
    steps = page.locator('.procedural-steps li')
    expect(steps).to_have_count(2)
    steps.nth(1).locator('[name=s-gesture]').select_option('nod')
    page.select_option('[name=terrain]', 'scene')
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('Baked')
    height = page.evaluate("()=>{const v=window.testView;v.seekAnimation(5);const y=[...v.riggedMeshes.values()][0].bones.get('Root').position.y;v.seekAnimation(0);return y;}")
    start = page.evaluate("()=>[...window.testView.riggedMeshes.values()][0].bones.get('Root').position.y")
    assert height - start > .2, (start, height)
    page.fill('[name=name]', 'Up the ramp')
    page.tap('#procedural-panel [data-do=keep]')
    expect(status).to_contain_text('in the project')
    page.fill('[name=swing]', '0.9')
    page.fill('[name=gravity]', '0.6')
    page.tap('#procedural-panel [data-do=secondary]')
    expect(status).to_contain_text('Trailed')
    page.evaluate("window.testView.seekAnimation(5)")
    page.locator('#viewport-canvas').screenshot(path='/tmp/procedural-hound-ramp.png')
    page.evaluate("window.testView.seekAnimation(0)")
    # A branching behaviour reacts to its event; a tall box in the way is walked round.
    page.select_option('[name=preset]', 'wander')
    page.select_option('[name=terrain]', 'flat')
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('Steps taken: walk')
    assert 'flinch' in status.inner_text(), status.inner_text()
    print(status.inner_text())
    page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;v.modelRoot.getObjectByName('Ramp').removeFromParent();
      const box=new T.Mesh(new T.BoxGeometry(1,1.2,.5),new T.MeshStandardMaterial({color:'#866'}));box.name='Crate';box.position.set(.1,.6,3.5);v.modelRoot.add(box);}""")
    page.select_option('[name=preset]', 'walk')
    page.select_option('[name=avoid]', 'yes')
    page.tap('#procedural-panel [data-do=bake]')
    expect(status).to_contain_text('Baked')
    path = page.evaluate("""()=>{const v=window.testView,s=[...v.riggedMeshes.values()][0],out=[];for(let t=0;t<=6;t+=.1){v.seekAnimation(t);const q=s.bones.get('Root').position;out.push([q.x,q.z]);}v.seekAnimation(0);return out;}""")
    assert max(abs(x) for x, z in path) > .5 and path[-1][1] > 4.5, path[::6]
    assert not any(-.4 < x < .6 and 3.25 < z < 3.75 for x, z in path), path
    page.fill('[name=name]', 'Round the crate')
    page.tap('#procedural-panel [data-do=keep]')
    before = page.evaluate(keys)
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    saved = export('scultaproject')
    page.evaluate("b=>window.onNativeImport('Hound.scultaproject','',b)", saved)
    page.wait_for_selector('#rig-bone:enabled')
    assert page.evaluate(keys) == before
    assert page.evaluate("window.testView.procedural.saved.map(b=>b.name)") == ['Up the ramp', 'Round the crate']
    assert page.evaluate("Object.keys(localStorage).filter(k=>k.includes('procedural'))") == []
    page.select_option('[name=saved]', 'Up the ramp')
    page.tap('#procedural-panel [data-do=load]')
    expect(steps).to_have_count(2)
    assert page.input_value('[name=terrain]') == 'scene' and steps.nth(1).locator('[name=s-gesture]').input_value() == 'nod'
    page.locator('#procedural-panel').evaluate('n=>n.scrollIntoView()')
    page.screenshot(path='/tmp/procedural-panel.png')
    styled = page.evaluate("()=>[...document.querySelectorAll('#procedural-panel [style]')].filter(n=>n.style.length).length")
    assert styled == 0
    raw = base64.b64decode(export('glb'))
    doc = json.loads(raw[20:20 + struct.unpack_from('<I', raw, 12)[0]])
    names = [a.get('name') for a in doc['animations']]
    moved = [a for a in doc['animations'] if any(c['target']['path'] == 'translation' and doc['nodes'][c['target']['node']]['name'] == 'Root'
             and doc['accessors'][a['samplers'][c['sampler']]['output']]['max'][2] > 2 for c in a['channels'])]
    assert moved, names
    assert not errors, errors
    browser.close()
    print('PASS', names, 'root travel in', [a.get('name') for a in moved])
