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
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    scene=page.locator('.scene-item')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    scene.last.tap()
    page.tap('[data-view=front]')
    page.tap('#uv-open')
    def act(a): page.tap('[data-uv='+a+']')
    act('unwrap')
    page.wait_for_selector('#uv-layer option',state='attached')
    print(page.inner_text('#uv-info'),page.inner_text('#toast'))
    act('add')
    def center(selector):
        c=page.locator(selector)
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(300)
        box=c.bounding_box()
        page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2)
    act('scan')
    assert page.inner_text('#uv-scan').endswith('· 0')
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    def pixel():
        return page.evaluate("()=>Array.from(document.querySelector('#uv-map').getContext('2d').getImageData(256,256,1,1).data).slice(0,3)")
    expected={}
    for name,value in [('roughnessMap',55),('metalnessMap',196),('aoMap',91),('normalMap',None),('emissiveMap',None)]:
        page.select_option('#uv-channel',name)
        act('add')
        if value:
            page.fill('#uv-value',str(value))
        before=pixel()
        center('#uv-map')
        expected[name]=pixel()
        print(name,before,expected[name],flush=True)
        assert expected[name]!=before
        if value: assert pixel()==[value]*3
    # The same 3D point on a split diagonal must reach both UV islands.
    seam=page.evaluate("""async()=>{
        const {project}=await import('./js/texture-editor.mjs');
        const {PlaneGeometry,Vector3}=await import('./vendor/three/build/three.module.js');
        const {unwrap,edgeId}=await import('./js/uv.mjs');
        const g=new PlaneGeometry();
        const {uv}=unwrap(g,[edgeId(g,0,1)]);
        const c=document.createElement('canvas');
        c.width=c.height=512;
        const ctx=c.getContext('2d');
        project(ctx,g,uv,new Vector3(),0.15,512);
        const pixels=ctx.getImageData(0,0,512,512).data;
        const sides=[0,0];
        for(let i=3;i<pixels.length;i+=4) if(pixels[i]) sides[(i>>2)%512<256?0:1]++;
        return sides;
    }""")
    assert min(seam)>100,seam
    page.select_option('#uv-channel','map')
    act('undo')
    assert pixel()==before
    act('redo')
    assert pixel()==expected['emissiveMap']
    page.tap('#uv-open')
    def export(fmt):
        page.evaluate('window.data=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.data')
    export('scultaproject')
    page.evaluate("()=>window.onNativeImport('demo.scultaproject','',window.data)")
    scene.last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    for name,rgb in expected.items():
        page.select_option('#uv-channel',name)
        assert page.locator('#uv-layer option').count()==2
        assert pixel()==rgb,(name,pixel(),rgb)
    page.tap('#uv-open')
    export('glb')
    import base64,struct,json,io
    from PIL import Image
    glb=base64.b64decode(page.evaluate('window.data'))
    Path('/tmp/paint28.glb').write_bytes(glb)
    length=struct.unpack_from('<I',glb,12)[0]
    doc=json.loads(glb[20:20+length])
    assert 'scultaPaint' not in str(doc)
    mat=doc['materials'][0]
    def read(ref):
        image=doc['images'][doc['textures'][ref['index']]['source']]
        view=doc['bufferViews'][image['bufferView']]
        start=28+length+view.get('byteOffset',0)
        return list(Image.open(io.BytesIO(glb[start:start+view['byteLength']])).convert('RGB').getpixel((256,256)))
    mr=read(mat['pbrMetallicRoughness']['metallicRoughnessTexture'])
    print('Packed RGB',mr)
    assert mr[1:]==[55,196]
    assert read(mat['occlusionTexture'])[0]==91
    for key in ['normal','emissive']:
        assert read(mat[key+'Texture'])==expected[key+'Map']
    assert not errors
    print('PASS layered PBR and GLB')
