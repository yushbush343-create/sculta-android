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
    page.select_option('#workspace','rig')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    for kind,name in [('human','Scout'),('stylized','Pip'),('creature','Reef')]:
        page.tap('#base-studio summary')
        page.select_option('#base-kind',kind)
        page.fill('#base-view','30' if kind=='creature' else '5')
        page.wait_for_timeout(400)
        Path('/tmp/'+name+'30.png').write_bytes(base64.b64decode(page.evaluate("document.querySelector('#base-preview').toDataURL().split(',')[1]")))
        for field in ['head','arms','legs','width']:
            page.fill('#base-'+field,'125' if field in ['head','arms'] else '75')
        if kind=='human':
            before=page.input_value('#code-editor')
            page.once('dialog',lambda d:d.dismiss())
            page.tap('#base-create')
            assert page.input_value('#code-editor')==before
        page.once('dialog',lambda d:d.accept())
        page.tap('#base-create')
        page.wait_for_selector('#base-preview',state='hidden')
        print(kind,scene.all_inner_texts(),page.inner_text('#toast'),flush=True)
        assert name in page.input_value('#code-editor')
        scene.last.tap()
        if kind=='human':
            saved=export('scultaproject')
            page.evaluate("b=>window.onNativeImport('base.scultaproject','',b)",saved)
            scene.last.tap()
        page.tap('#rig-auto')
        print(page.inner_text('#toast'),flush=True)
        page.select_option('#rig-bone','elbow.L')
        page.fill('#rig-rotate-z','60')
        page.tap('#rig-apply-rotation')
        saved=export('scultaproject')
        page.evaluate("b=>window.onNativeImport('posed.scultaproject','',b)",saved)
        scene.last.tap()
        page.select_option('#rig-bone','elbow.L')
        assert abs(float(page.input_value('#rig-rotate-z'))-60)<.1
        glb=base64.b64decode(export('glb'))
        Path('/tmp/'+name+'30.glb').write_bytes(glb)
        doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
        assert len(doc['skins'][0]['joints'])==(20 if kind=='creature' else 18)
        elbows=[n['translation'] for n in doc['nodes'] if 'elbow' in n.get('name','')]
        assert len(elbows)==2
        elbow=next(n for n in doc["nodes"] if n.get("extras",{}).get("scultaBoneId")=="elbow.L")
        assert abs(elbow.get("rotation",[0,0,0,1])[2]-.5)<1e-5,elbow
        assert all(abs(e[2]+.225)<1e-5 if kind=='creature' else abs(abs(e[0])-.6875)<1e-5 for e in elbows)
    assert not errors,errors
    print('PASS base creation, cancellation, extreme pose and reload')
