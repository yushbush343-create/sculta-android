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
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.tap('#reset-button')
    page.fill('#code-editor','bracket = box(2,2,2) | move(-2,0,0)\nlens = box(1,1,1) | move(2,0,0)\nunused = box(1,1,1) | move(0,2,0)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name,args=None,review=None,ok=True):
        page.evaluate("""([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}""",[name,args or {}])
        if review:
            page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open")
            assert page.is_visible('#mcp-review'),page.evaluate('window.result')
            assert name in page.inner_text('#mcp-review-title')
            if review=='disconnect':
                page.evaluate("onMcpStatus({state:'stopped'})")
            else:
                page.tap('#mcp-'+review)
        page.wait_for_function('()=>window.result!==null')
        reply=page.evaluate('window.result')
        print(name,reply['ok'],reply.get('error',''),flush=True)
        assert reply['ok']==ok,reply.get('error')
        return reply.get('result')
    assert call('capabilities')['access']=='read'
    import base64, json, os, zipfile, io
    import numpy as np
    from PIL import Image
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    page.evaluate('window.NativeBridge.saveExport=(n,m,data)=>window.archive={n,m,data}')
    page.select_option('#mcp-access','review')
    def review(n,args):return call(n,args,'approve')
    def objects():
        items=call('scene')['items']
        print('objects',[x['name'] for x in items],flush=True)
        return [x['id'] for x in items]
    ids=objects()
    assert len(ids)==3
    for i,preset in enumerate(['steel','glass']):
        review('select',{'id':ids[i]})
        review('surface_uv',{'mode':'unwrap','size':'256'})
        review('surface_apply',{'preset':preset})
        if not i:review('surface_uv',{'mode':'close'})
    page.tap('#uv-studio summary')
    page.select_option('#uv-budget','256')
    def package(label):
        page.evaluate('window.archive=null')
        page.tap('[data-uv=studio-parts]')
        try:page.wait_for_function('()=>!!window.archive')
        except Exception:
            print('Studio status',page.inner_text('#uv-studio-status'))
            raise
        item=page.evaluate('window.archive')
        assert item['n']=='Sculta-Parts.zip' and item['m']=='application/zip'
        (folder/(label+'.zip')).write_bytes(base64.b64decode(item['data']))
        return inspect(item)
    def inspect(item):
        archive=zipfile.ZipFile(io.BytesIO(base64.b64decode(item['data'])))
        assert archive.testzip() is None and len(archive.namelist())==11,archive.namelist()
        manifest=json.loads(archive.read('SurfaceAppearance.json'))
        parts=manifest['parts']
        assert len(parts)==2 and {p['node'] for p in parts}=={'PartA','PartB'}
        assert {p['AlphaMode'] for p in parts}=={'Opaque','Transparency'}
        maps={}
        for part in parts:
            for slot,file in part['maps'].items():
                assert file==part['node']+slot+'.png'
                data=archive.read(file)
                maps[file]=data
                img=Image.open(io.BytesIO(data))
                assert img.size==(256,256)
                glass=part['AlphaMode']=='Transparency'
                if slot=='ColorMap':
                    assert img.mode==('RGBA' if glass else 'RGB')
                    if glass:assert img.getextrema()[3]==(58,58)
                if slot=='MetalnessMap':assert img.getextrema()==((0,0) if glass else (255,255))
        return maps
    first=package('assembly')
    page.locator('#uv-studio').screenshot(path=folder/'assembly-controls.png')
    def remote():
        result=call('surface_roblox',{'limit':'256','scope':'painted'})
        assert result['filename']=='Sculta-Parts.zip'
        assert inspect(result)==first
    remote()
    selected=call('surface_roblox',{'limit':'256'})
    assert len(zipfile.ZipFile(io.BytesIO(base64.b64decode(selected['data']))).namelist())==7
    call('surface_roblox',{'scope':'whole-scene'},ok=False)
    saved=call('export',{'format':'scultaproject'})['data']
    (folder/'assembly.scultaproject').write_bytes(base64.b64decode(saved))
    page.evaluate("data=>window.onNativeImport('test.scultaproject','',data)",saved)
    page.wait_for_selector('#uv-map',state='hidden')
    page.locator('.scene-item').last.wait_for()
    review('select',{'id':objects()[0]})
    review('surface_uv',{'mode':'existing'})
    remote()
    # Opening saved paint replaces the GLB texture without a dab.
    # A second save must preserve both full graphs even after this exchange.
    second=call('export',{'format':'scultaproject'})['data']
    project=json.loads(base64.b64decode(second))
    blob=base64.b64decode(project['sceneSnapshot']['data'])
    meta=json.loads(blob[20:20+int.from_bytes(blob[12:16],'little')])
    painted=[n['extras']['scultaPaint']['graph'] for n in meta['nodes'] if 'scultaPaint' in n.get('extras',{})]
    assert len(painted)==2
    assert sorted(next(n for n in g['nodes'] if n['type']=='surface')['params']['transmission'] for g in painted)==[0,.94]
    assert not errors,errors
    print('PASS dual painted part export, one unpainted omission, mobile, MCP and project restore')
