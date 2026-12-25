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
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json, base64, sys
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    def export(fmt):
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        return page.evaluate('window.snapshot')
    def glb():
        return base64.b64decode(export('glb'))
    def restore(snapshot):
        page.evaluate("b=>window.onNativeImport('stack.scultaproject','',b)",snapshot)
    import os
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    page.select_option('#workspace','uv')
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    def image():
        return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    def ready():
        page.wait_for_selector('#sg-apply:enabled')
    def edit():
        page.tap('#uv-graph',timeout=3000)
        ready()
    def apply():
        ready()
        page.tap('#sg-apply')
        page.wait_for_selector('#sg-dialog',state='detached')
    base=image()
    page.set_default_timeout(30000)
    def material(data):
        doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
        return doc['materials'][0]
    def extensions(data):
        return material(data).get('extensions',{})
    def act(name):page.tap('[data-uv='+name+']')
    for name,feature in [('skin','clearcoat'),('skinDeep','clearcoat'),('viper','clearcoat'),('glass','transmission'),('hair','anisotropy'),('hairAcross','anisotropy'),('silk','sheen')]:
        edit()
        page.tap('#sg-library')
        page.select_option('#sg-shelf','@'+name)
        page.tap('#sg-load')
        ready()
        assert page.input_value('#sg-channel')=='all'
        if name=='skin':
            for field,value in [('scar','0.9'),('wrinkles','0.74')]:
                page.fill('#sg-p-'+field,value)
                page.locator('#sg-p-'+field).press('Tab')
                ready()
            page.select_option('#sg-selection','color')
            page.fill('#sg-p-melanin','0.33')
            page.locator('#sg-p-melanin').press('Tab')
            ready()
            page.locator('#sg-inspect').screenshot(path=folder/'skin-controls.png')
        page.select_option('#sg-selection','out')
        page.tap('#sg-inspect details summary')
        if name=='glass':
            page.fill('#sg-p-ior','1.61')
            page.locator('#sg-p-ior').press('Tab')
            ready()
        page.tap('#sg-light')
        try:page.wait_for_selector('#sg-lit canvas')
        except Exception:
            print('Preview error',page.inner_text('#sg-loading'))
            raise
        frames=[]
        for angle in (35,-65):
            page.fill('#sg-angle',str(angle))
            data=page.eval_on_selector('#sg-lit canvas','c=>c.toDataURL().split(",")[1]')
            frames.append(data)
            (folder/f'{name}-light-{angle}.png').write_bytes(base64.b64decode(data))
        assert frames[0]!=frames[1]
        page.tap('#sg-light-close')
        apply()
        changed=image()
        assert changed!=base
        act('undo')
        assert image()==base
        page.tap('#uv-open')
        if name in ('skinDeep','viper'):
            assert extensions(glb())==ext
        elif name=='hairAcross':
            assert extensions(glb())['KHR_materials_anisotropy'].get('anisotropyRotation',0)==0
        else:assert 'KHR_materials_'+feature not in extensions(glb())
        page.tap('#uv-open')
        page.wait_for_selector('#uv-channel:enabled')
        act('redo')
        assert image()==changed
        page.evaluate('window.snapshot=null')
        if name in ('skin','skinDeep','viper'):
            import io, zipfile
            from PIL import Image
            if not page.eval_on_selector('#uv-studio','e=>e.open'):page.tap('#uv-studio summary')
            page.select_option('#uv-budget','256')
            act('studio')
            page.wait_for_function('()=>!!window.snapshot')
            package=base64.b64decode(page.evaluate('window.snapshot'))
            (folder/f'Studio-{name}.zip').write_bytes(package)
            archive=zipfile.ZipFile(io.BytesIO(package))
            info=json.loads(archive.read('SurfaceAppearance.json'))
            assert archive.testzip() is None and info['size']==256 and len(info['maps'])==4
            for key,file in info['maps'].items():
                im=Image.open(io.BytesIO(archive.read(file)))
                assert im.size==(256,256)
                if key=='ColorMap':
                    original=Image.open(io.BytesIO(base64.b64decode(changed.split(',')[1])))
                    assert im.convert('RGB').tobytes()==original.convert('RGB').tobytes()
                if key=='MetalnessMap':assert im.getextrema()==(0,0)
            page.evaluate('window.snapshot=null')
        act('portable')
        page.wait_for_function('()=>!!window.snapshot')
        simple=base64.b64decode(page.evaluate('window.snapshot'))
        (folder/f'{name}-portable.glb').write_bytes(simple)
        assert 'KHR_materials_'+feature not in extensions(simple)
        if name=='glass':
            assert material(simple)['alphaMode']=='BLEND'
            assert abs(material(simple)['pbrMetallicRoughness']['baseColorFactor'][3]-.2292)<1e-5
        page.tap('#uv-open')
        authored=glb()
        (folder/f'{name}.glb').write_bytes(authored)
        ext=extensions(authored)
        assert 'KHR_materials_'+feature in ext,ext
        if feature=='anisotropy':
            rotation=ext['KHR_materials_anisotropy'].get('anisotropyRotation',0)
            assert abs(rotation-(0 if name=='hair' else 1.57079633))<1e-6
        if name=='glass':assert ext['KHR_materials_ior']['ior']==1.61
        saved=export('scultaproject')
        (folder/f'{name}.scultaproject').write_bytes(base64.b64decode(saved))
        restore(saved)
        page.locator('.scene-item').last.tap()
        assert extensions(glb())==ext
        page.tap('#uv-open')
        page.wait_for_selector('#uv-channel:enabled')
        assert image()==changed
        if name=='skin':
            edit()
            page.select_option('#sg-selection','field')
            assert float(page.input_value('#sg-p-scar'))==.9
            page.select_option('#sg-selection','color')
            assert float(page.input_value('#sg-p-melanin'))==.33
            page.tap('#sg-close')
        print('Verified',name,ext,flush=True)
        base=changed
    assert not errors,errors
    print('PASS authored physical extensions and portable copies after undo, redo and project reopen')
