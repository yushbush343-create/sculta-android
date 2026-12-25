"""Create, pose, reopen and export every monster by touch, then through reviewed MCP. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b,completeMcpRequest:(id,r)=>window.mcp=r}")
    page.select_option('#workspace', 'animate')
    page.tap('#monster summary')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")

    def export(kind, clip=None):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format', kind)
        if clip: page.select_option('#studio-clip', clip)
        page.tap('#export-button')
        page.wait_for_function("()=>!!window.bytes||document.querySelector('#export-report').textContent.includes('Fix')")
        return base64.b64decode(page.evaluate('window.bytes'))

    page.once('dialog', lambda d: d.dismiss())
    page.tap('#monster-create')
    page.wait_for_function("()=>document.querySelector('#monster-report').textContent.includes('Cancelled')")
    for kind in ['Crawler', 'Hound', 'Demon', 'Faceless', 'Spectre', 'Spider']:
        page.select_option('#monster-kind', kind)
        page.once('dialog', lambda d: d.accept())
        page.tap('#monster-create')
        page.wait_for_function("k=>document.querySelector('#monster-report').textContent.includes(k+' ready')", arg=kind)
        print(page.inner_text('#monster-report'))
        page.fill('#project-name', kind)
        page.tap('[data-view=iso]')
        canvas = page.locator('#viewport-canvas')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        canvas.screenshot(path=str(out / f'monster-{kind}.png'))
        # The second clip travels. It names the speed a game needs, plays, and leaves the app as Blender must find it.
        travel = 'Glide' if kind in ('Faceless', 'Spectre') else 'Walk'
        page.select_option('#export-format', 'roblox'); assert page.locator('#studio-clip').input_value() == 'Idle' and 'Only Idle will export' in page.inner_text('#export-report')
        label = page.locator('#imported-clip option').nth(1).inner_text()
        assert travel in label and 'WalkSpeed' in label, label
        page.select_option('#imported-clip', '1')
        page.tap('#animation-play')
        page.wait_for_function("()=>Number(document.querySelector('#animation-time').value)>.2")
        page.tap('#animation-stop')
        played = page.evaluate('''async()=>{const {Vector3}=await import('./vendor/three/build/three.module.js');const v=window.testView,out={},end=v.importedAction.getClip().duration;
          for(const t of [0,1/6,1/3,1/2,2/3,5/6].filter(t=>t<end)){v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
            v.modelRoot.traverse(m=>{if(!m.isSkinnedMesh) return;m.skeleton.update();const p=m.geometry.attributes.position,q=new Vector3(),step=Math.ceil(p.count/300);
              (out[m.name]??={})[t]=Array.from({length:Math.floor(p.count/step)},(_,i)=>{m.applyBoneTransform(i*step,q.fromBufferAttribute(p,i*step));return q.applyMatrix4(m.matrixWorld).toArray().map(x=>+x.toFixed(6));});});}
          v.seekAnimation(0);return out;}''')
        (out / f'monster-{kind}-walk.json').write_text(json.dumps(played))
        for fmt, ext in [('roblox', 'glb'), ('binaryfbx', 'fbx')]:
            (out / f'monster-{kind}-walk.{ext}').write_bytes(export(fmt, travel))
        page.select_option('#rig-bone', 'LeftForearm')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '1')
        page.fill('#rig-rotate-x', '35')
        page.tap('#rig-apply-rotation')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '0')
        saved = export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Monster.scultaproject','',b)", base64.b64encode(saved).decode())
        page.wait_for_selector('#rig-bone:enabled')
        assert page.locator('#rig-bone option[value=Head]').count() == 1
        assert page.locator('#imported-clip option').nth(1).inner_text() == label
        for fmt, ext in [('roblox', 'glb'), ('binaryfbx', 'fbx')]:
            (out / f'monster-{kind}.{ext}').write_bytes(export(fmt, 'Timeline'))
    page.evaluate("()=>{const e=document.querySelector('#mcp-access');e.value='review';e.dispatchEvent(new Event('change'));}")
    page.evaluate("a=>{window.mcp=null;window.__scultaMcpDispatch('sculta_monster',a,'1');}", {'kind': 'Crawler', 'size': 80, 'bulk': 90, 'detail': 'game', 'skin': '#778877'})
    page.wait_for_selector('#mcp-review[open]')
    page.tap('#mcp-approve')
    page.wait_for_function('()=>!!window.mcp')
    reply = json.loads(page.evaluate('window.mcp'))
    assert reply['ok'] and reply['result']['name'] == 'Crawler', reply
    assert [c['name'] for c in reply['result']['clips']] == ['Idle', 'Walk', 'Run', 'Attack'] and reply['result']['clips'][2]['speed'] > reply['result']['clips'][1]['speed'], reply
    assert not errors, errors
    browser.close()
    print('PASS')
