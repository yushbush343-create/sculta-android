"""Presets, body parts and surface detail by touch: create, unwrap, scar, undo, reopen, export and MCP. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, io, json, os, shutil, threading
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

def glb(data):
    size = int.from_bytes(data[12:16], 'little')
    return json.loads(data[20:20 + size]), data[28 + size:]

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.evaluate("document.querySelector('#toast').hidden=true")  # the message sits over the model and would show in the picture checks
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("""window.NativeBridge={saveExport:(n,m,b)=>{window.saved=n;window.bytes=b},completeMcpRequest:(id,r)=>window.mcp=r,
      chooseTexture:()=>window.onNativeTextureImport('painted.png','image/png',window.painted)}""")
    report = lambda: page.inner_text('#atlas-report')

    def export(kind):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return base64.b64decode(page.evaluate('window.bytes'))

    def shot(name):
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        data = canvas.screenshot(path=str(out / name))
        return Image.open(io.BytesIO(data)).convert('RGB')

    def difference(a, b):
        return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3

    def create():
        page.evaluate("document.querySelector('#monster-report').textContent=''")
        page.tap('#monster-create')
        page.wait_for_function("()=>/ ready|Cancelled|Set |need|no legs|hood/.test(document.querySelector('#monster-report').textContent)")
        return page.inner_text('#monster-report')
    spec = lambda: page.evaluate("()=>window.testView.modelRoot.userData.scultaMonster")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.applyAnimationPose;
      ScultaViewport.prototype.applyAnimationPose=function(time){window.testView=this;return original.call(this,time);};}""")

    page.select_option('#workspace', 'animate')
    page.tap('#monster summary')
    page.tap('#monster-shape summary')
    names = page.locator('#monster-preset option').all_inner_texts()[1:]
    assert len(names) >= 8
    for name in ['Gargoyle', 'Deep one', 'Widow']:
        page.select_option('#monster-preset', name)
        page.select_option('#monster-detail', 'mobile')
        print(name, create())
        shot(f'preset-{name.replace(" ", "-")}.png')
    assert spec()['kind'] == 'Spider' and spec()['legs'] == 115, spec()
    # A preset can be changed, and a plain kind clears it.
    page.select_option('#monster-preset', 'Mutant')
    page.select_option('#monster-wings', 'bat')
    page.select_option('#monster-hair', 'long')
    page.fill('#monster-asymmetry', '70')
    assert page.locator('#monster-asymmetry + output').inner_text() == '70%'
    print(create())
    assert spec()['wings'] == 'bat' and spec()['asymmetry'] == 70 and spec()['pairs'] == 1, spec()
    page.select_option('#monster-preset', '')
    page.select_option('#monster-kind', 'Crawler')
    page.select_option('#monster-pairs', '2')
    assert 'upright' in create()
    page.select_option('#monster-preset', 'Gargoyle')
    page.select_option('#monster-detail', 'game')
    create()

    # Unwrap, then scar the skin.
    page.select_option('#workspace', 'uv')
    pick = lambda name: page.locator('.scene-item').filter(has_text=name).first.tap()
    pick('Body')
    page.tap('[data-atlas="detail"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('no UVs')")
    page.tap('[data-atlas="unwrap:all"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('islands')")
    pick('Body')
    before = shot('detail-before.png')
    page.select_option('#atlas-style', 'scars')
    page.fill('#atlas-strength', '90')
    page.tap('[data-atlas="detail"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('has scars')")
    after = shot('detail-after.png')
    assert difference(before, after) > .01, difference(before, after)  # thin lines on a small figure
    state = "()=>{const o={};window.testView.modelRoot.traverse(m=>{if(m.isMesh&&m.material.map)o[m.name]=[!!m.material.normalMap,m.material.normalScale.y];});return o;}"
    kept = page.evaluate(state)
    assert kept['Body'] == [True, -1] and not kept['Bone'][0] and not kept['Wings'][0], kept
    # A second style goes on top of the first; undo takes them off one at a time.
    first = page.evaluate("()=>window.testView.modelRoot.getObjectByName('Body').material.normalMap.uuid")
    page.select_option('#atlas-style', 'wrinkles')
    page.tap('[data-atlas="detail"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('has wrinkles')")
    page.evaluate("document.querySelector('#undo-button').click()")
    page.wait_for_function("id=>window.testView.modelRoot.getObjectByName('Body').material.normalMap.uuid===id", arg=first)
    page.select_option('#atlas-style', 'scars')
    page.evaluate("document.querySelector('#undo-button').click()")
    page.wait_for_function("()=>!window.testView.modelRoot.getObjectByName('Body').material.normalMap")
    page.evaluate("document.querySelector('#redo-button').click()")
    page.wait_for_function("()=>!!window.testView.modelRoot.getObjectByName('Body').material.normalMap")

    saved = export('scultaproject')
    page.evaluate("b=>window.onNativeImport('Detail.scultaproject','',b)", base64.b64encode(saved).decode())
    page.wait_for_function("()=>window.testView.modelRoot.getObjectByName('Body')?.material.normalMap?.image")
    assert page.evaluate(state)['Body'] == [True, -1]
    assert difference(after, shot('detail-reopened.png')) < 3
    data = export('roblox')
    (out / 'gargoyle.glb').write_bytes(data)
    (out / 'gargoyle.fbx').write_bytes(export('binaryfbx'))
    scene, _ = glb(data)
    assert sum('normalTexture' in m for m in scene['materials']) == 1, scene['materials']

    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    def mcp(name, args):
        page.evaluate("([n,a])=>{window.mcp=null;window.__scultaMcpDispatch(n,a,'1');}", [name, args])
        page.wait_for_selector('#mcp-review[open]')
        page.tap('#mcp-approve')
        page.wait_for_function('()=>!!window.mcp')
        reply = json.loads(page.evaluate('window.mcp'))
        assert reply['ok'], reply
        return reply['result']
    assert mcp('sculta_monster', {'kind': 'Hound', 'size': 100, 'bulk': 100, 'detail': 'mobile', 'tentacles': 3, 'tail': 'club'})['name'] == 'Hound'
    assert spec()['tentacles'] == 3
    mcp('sculta_unwrap', {'target': 'all', 'size': 512})
    pick('Body')
    assert mcp('sculta_surface_detail', {'style': 'scales', 'strength': 50, 'seed': 3, 'size': 512})['name'] == 'Body'
    # A person takes detail the same way, before expressions are fitted.
    page.select_option('#workspace', 'animate')
    page.locator('#original-character').evaluate('e=>{e.open=true;}')
    page.tap('#original-create')
    page.wait_for_function("()=>window.testView.modelRoot.getObjectByName('Lashes')")
    pick('Body')
    page.select_option('#workspace', 'uv')
    page.tap('[data-atlas="unwrap:all"]')
    # Skin with relief and see-through lashes keep their own maps.
    page.wait_for_function("()=>/Lashes has a see-through map/.test(document.querySelector('#atlas-report').textContent)&&/Body has PBR maps/.test(document.querySelector('#atlas-report').textContent)")
    pick('Body')
    # Scars go on top of the pores and lines the skin already has.
    relief = '''()=>{const m=window.testView.modelRoot.getObjectByName('Body').material,c=document.createElement('canvas');c.width=c.height=256;const x=c.getContext('2d');x.drawImage(m.normalMap.image,0,0,256,256);
      const d=x.getImageData(0,0,256,256).data;let n=0;for(let i=0;i<d.length;i+=4) n+=Math.hypot(d[i]-127.5,d[i+1]-127.5)>3;return n;}'''
    before = page.evaluate(relief)
    page.tap('[data-atlas="detail"]')
    page.wait_for_function("()=>document.querySelector('#atlas-report').textContent.includes('has scars')")
    assert page.evaluate(relief) > before > 5000, (before, page.evaluate(relief))
    shot('detail-human.png')
    assert not errors, errors
    browser.close()
    print('PASS')
