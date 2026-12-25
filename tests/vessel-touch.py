"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','model')
    page.tap('#vessel > summary')
    def spec():
        return json.loads(page.input_value('#vessel-json'))
    initial=spec()
    # Original side silhouette drawn for this fixture. Process via the Android callback.
    reference=page.evaluate("""()=>{
      const canvas=document.createElement('canvas');
      canvas.width=300;canvas.height=360;
      const c=canvas.getContext('2d');
      c.fillStyle='#fff';c.fillRect(0,0,300,360);
      c.fillStyle='#193441';
      c.fill(new Path2D('M100 20 L200 20 L200 32 C160 83 248 104 256 193 Q272 270 211 321 L211 340 L89 340 L89 321 Q28 270 44 193 C52 104 140 83 100 32 Z'));
      return canvas.toDataURL().split(',')[1];
    }""")
    Path('/tmp/Reference39.png').write_bytes(base64.b64decode(reference))
    page.evaluate("b=>window.onNativeReferenceImport('original.png','image/png',b)",reference)
    assert spec()['profile']!=initial['profile']
    traced=spec()
    page.locator('#vessel-canvas').tap(position={'x':70,'y':100})
    assert spec()!=traced
    page.tap('#vessel-undo')
    assert spec()==traced
    page.fill('#vessel-flutes','12')
    page.fill('#vessel-height','32')
    page.fill('#vessel-radius','1')
    assert page.is_disabled('#vessel-create')
    page.tap('#vessel-repair')
    assert page.is_enabled('#vessel-create')
    page.tap('#vessel-undo')
    assert page.is_disabled('#vessel-create')
    page.tap('#vessel-repair')
    saved=spec()
    assert abs(saved['profile'][16]-traced['profile'][16])<.01
    page.wait_for_selector('#toast.visible',state='detached')
    page.locator('#vessel').screenshot(path='/tmp/Editor39.png')
    page.tap('#vessel details summary')
    page.fill('#vessel-json','{}')
    page.tap('#vessel-apply')
    assert 'Invalid vessel recipe' in page.inner_text('#vessel-report')
    page.fill('#vessel-json',json.dumps(saved))
    page.tap('#vessel-apply')
    assert spec()==saved
    page.tap('#vessel details summary')
    page.once('dialog',lambda d:d.dismiss())
    page.tap('#vessel-create')
    assert 'Vessel' not in page.input_value('#code-editor')
    page.once('dialog',lambda d:d.accept())
    page.tap('#vessel-create')
    page.wait_for_function("()=>document.querySelector('#vessel-report').innerText.includes('Created')")
    page.fill('#project-name','Tide')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    result=export('scultaproject')
    Path('/tmp/Tide39.scultaproject').write_bytes(base64.b64decode(result))
    page.select_option('#vessel-style','Bottle')
    page.evaluate("b=>window.onNativeImport('Tide.scultaproject','',b)",result)
    page.locator('.scene-item').last.tap()
    page.tap('#vessel-load')
    assert spec()==saved
    Path('/tmp/Tide39.json').write_text(json.dumps(saved))
    Path('/tmp/Tide39.glb').write_bytes(base64.b64decode(export('glb')))
    page.select_option('#workspace','render')
    page.tap('#studio summary')
    page.select_option('#studio-mode','rendered')
    page.fill('#studio-area','4')
    page.fill('#studio-fov','32')
    page.select_option('#studio-size','512')
    page.evaluate('window.bytes=null')
    page.tap('#render-still')
    page.wait_for_function('()=>!!window.bytes')
    Path('/tmp/Tide39.png').write_bytes(base64.b64decode(page.evaluate('window.bytes')))
    assert not errors,errors
    print('PASS')
