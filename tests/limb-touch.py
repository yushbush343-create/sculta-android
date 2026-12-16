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
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.tap('#base-studio summary')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    page.tap('#rig-auto')
    page.tap('#character summary')
    page.tap('#limb-panel summary')
    def act(a):
        page.tap('[data-joint='+a+']')
        print(a,page.inner_text('#limb-info'),flush=True)
    page.select_option('#limb-end','hand.L')
    page.select_option('#rig-bone','elbow.L')
    act('blend')
    act('undo')
    act('redo')
    act('volume')
    assert 'Volume follows' in page.inner_text('#limb-info')
    act('ik')
    act('keychain')
    page.fill('#animation-time','1')
    page.fill('#limb-pole-y','100')
    page.fill('#limb-pole-z','0')
    page.fill('#limb-target-x','70')
    assert 'reached' in page.inner_text('#limb-info'),page.inner_text('#limb-info')
    def angles():
        return [float(page.input_value('#rig-rotate-'+a)) for a in 'xyz']
    bent=angles()
    print('Angles',bent,flush=True)
    assert max(map(abs,bent))>30
    act('fk')
    assert angles()==bent
    act('ik')
    assert angles()==bent
    act('keychain')
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('limb.scultaproject','',b)",saved)
    scene.last.tap()
    page.select_option('#rig-bone','elbow.L')
    assert all(abs(x-y)<.01 for x,y in zip(bent,angles())),(bent,angles())
    assert page.is_enabled('#limb-target-x')
    page.fill('#animation-time','0')
    assert max(map(abs,angles()))<.01,angles()
    page.fill('#animation-time','1')
    glb=base64.b64decode(export('glb'))
    Path('/tmp/Limb31.glb').write_bytes(glb)
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert doc['animations'] and doc['meshes'][0]['weights'][0]>.3
    assert any(c["target"]["path"]=="weights" for c in doc["animations"][0]["channels"])
    act('removeVolume')
    assert 'removed' in page.inner_text('#limb-info')
    assert not errors,errors
    print('PASS IK FK, corrective, blending, animation, project and GLB')
