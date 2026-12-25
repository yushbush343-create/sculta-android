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
    page.select_option('#uv-size','512')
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
    import zipfile, io, numpy as np
    from PIL import Image
    def attribute(data,name):
        offset=20+int.from_bytes(data[12:16],'little')
        doc=json.loads(data[20:offset])
        primitive=doc['meshes'][0]['primitives'][0]
        a=doc['accessors'][primitive['attributes'][name]]
        v=doc['bufferViews'][a['bufferView']]
        assert a['componentType']==5126
        return np.frombuffer(data,dtype='<f4',offset=offset+8+v.get('byteOffset',0)+a.get('byteOffset',0),
                             count=a['count']*int(a['type'][-1])).reshape(a['count'],-1)
    def download(name,sz,alpha):
        page.evaluate('window.snapshot=null')
        page.select_option('#uv-budget',str(sz))
        page.tap('[data-uv=studio]')
        try:page.wait_for_function('()=>!!window.snapshot')
        except Exception:
            print('Export status',page.text_content('#uv-studio-status'))
            raise
        data=base64.b64decode(page.evaluate('window.snapshot'))
        (folder/(name+'.zip')).write_bytes(data)
        archive=zipfile.ZipFile(io.BytesIO(data))
        assert archive.testzip() is None and len(archive.namelist())==7
        info=json.loads(archive.read('SurfaceAppearance.json'))
        assert info['size']==sz and info['AlphaMode']==alpha and len(info['maps'])==4
        assert alpha.encode() in archive.read('README.txt')
        maps={}
        for key,f in info['maps'].items():
            im=Image.open(io.BytesIO(archive.read(f)))
            expected=('RGBA' if alpha=='Transparency' else 'RGB') if key=='ColorMap' else 'RGB' if key=='NormalMap' else 'L'
            assert im.mode==expected and im.size==(sz,sz)
            if key=='ColorMap':assert im.info['srgb']==0
            else:assert im.info['gamma']==1
            maps[key]=np.array(im)
        n=maps['NormalMap'].astype(float)/127.5-1
        assert np.max(abs(np.linalg.norm(n,axis=2)-1))<.008
        if alpha=='Transparency':assert (maps['ColorMap'][:,:,3]==58).all()
        geom=archive.read('Mesh.glb')
        t=attribute(geom,'TANGENT')
        assert np.allclose(np.linalg.norm(t[:,:3],axis=1),1) and np.all(abs(t[:,3])==1)
        assert np.max(abs(np.sum(t[:,:3]*attribute(geom,'NORMAL'),axis=1)))<1e-5
        uvs=attribute(geom,'TEXCOORD_0')
        assert np.isfinite(uvs).all() and uvs.min()>=0 and uvs.max()<=1
        print('Verified',name,len(data),info['AlphaMode'],t.shape,flush=True)
        return uvs,maps
    page.set_default_timeout(30000)
    page.tap('#uv-studio summary')
    for name in ['steel','glass']:
        edit()
        page.tap('#sg-library')
        page.select_option('#sg-shelf','@'+name)
        page.tap('#sg-load')
        page.select_option('#sg-channel','all')
        apply()
        before=image()
        uv,maps=download('Studio-'+name,256,'Transparency' if name=='glass' else 'Opaque')
        if name=='steel':
            assert np.min(maps['MetalnessMap'])==255 and np.ptp(maps['RoughnessMap'])>15
            uv2,full=download('Studio-steel-full',512,'Opaque')
            assert np.array_equal(uv,uv2)
            for key,channel in [('ColorMap','map'),('RoughnessMap','roughnessMap'),('MetalnessMap','metalnessMap')]:
                page.select_option('#uv-channel',channel)
                src=np.array(Image.open(io.BytesIO(base64.b64decode(image().split(',')[1]))))
                assert np.array_equal(src[:,:,:3] if key=='ColorMap' else src[:,:,0],full[key])
            page.select_option('#uv-channel','map')
        assert before==image()
        page.tap('#uv-open')
        assert np.array_equal(uv,attribute(glb(),'TEXCOORD_0'))
        page.tap('#uv-open')
        page.wait_for_selector('#uv-channel:enabled')
    assert not errors,errors
    print('PASS Studio ZIP, exact material factors, tangent frames, UVs, glass coverage and independent PNG decoding')
