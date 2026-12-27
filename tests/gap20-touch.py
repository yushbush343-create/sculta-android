"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import base64, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    def press(name):
        page.locator('#q-'+name).tap()
        page.locator('#q-'+name+':enabled').wait_for(state='attached')
        out=page.locator('#q-output').inner_text()
        print(name,out[:160],flush=True)
        return out
    page.locator('#preflight > summary').tap()
    page.locator('#quality > summary').tap()
    page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}")
    assert json.loads(press("pin"))["pinned"]["triangles"]==672
    first=json.loads(press('scan'))
    assert not first['blocked'],first
    assert first['delta']['vertices']==0 and 'Selected mesh' not in first['untested']
    def capture(label):
        if not folder:
            return
        folder.mkdir(parents=True,exist_ok=True)
        data=page.evaluate("""async()=>{
            const {captureReview,captureTurntable}=await import('./js/ai-inspect.mjs');
            const {bytesToBase64}=await import('./js/core.mjs');
            const h=__gap14,v=h.view(),m=v.selectedObject,g=m.geometry;
            const lights=[];v.scene.traverse(o=>{if(o.isLight)lights.push([o.type,o.color.getHex(),o.intensity,...o.position.toArray()])});
            const hash=async a=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),b=>b.toString(16).padStart(2,'0')).join('');
            return {positions:await hash(g.attributes.position.array),indices:await hash(g.index.array),
                lights,heap:performance.memory?.usedJSHeapSize,
                review:bytesToBase64((await captureReview(h,{size:128})).bytes),
                orbit:bytesToBase64((await captureTurntable(h,{size:128,count:8,fps:8})).bytes),
                glb:bytesToBase64(await h.context.export('glb')),fbx:bytesToBase64(await h.context.export('fbx'))};
        }""")
        for item in ['review','orbit','glb','fbx']:
            ext='png' if item in ('review','orbit') else item
            (folder/f'{label}-{item}.{ext}').write_bytes(base64.b64decode(data.pop(item)))
        data.update(browser=browser.version,viewport=[390,844],scale=2,renderer='SwiftShader',fps=8,frames=8)
        (folder/f'{label}.json').write_text(json.dumps(data,indent=2))
    if folder:
        folder.mkdir(parents=True,exist_ok=True)
        page.locator('#q-overview').evaluate("e=>e.scrollIntoView({block:'center'})")
        page.screenshot(path=str(folder/'dashboard.png'))
        (folder/'scan.json').write_text(json.dumps(first,indent=2))
        capture('baseline')
    page.locator('#quality details summary').last.tap()
    for name in ['glb','fbx']:
        result=json.loads(press(name))
        assert result['meshes']==[1,1] and result['transforms']=='preserved'
    page.evaluate("""async()=>{
        const T=await import('./vendor/three/build/three.module.js');
        for(const [name,z] of [['Lining',0],['Outer',-.04]]){
            const g=new T.BufferGeometry();
            g.setAttribute('position',new T.Float32BufferAttribute([0,0,z,1,0,0,0,1,0],3));
            g.setIndex([0,1,2]);g.computeVertexNormals();
            const m=new T.Mesh(g,new T.MeshStandardMaterial());m.name=name;__gap14.insertMesh(m);
        }
    }""")
    def z():
        return page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Outer').geometry.attributes.position.getZ(0)")
    old=z()
    capture('before')
    assert json.loads(press('scan'))['delta']['meshes']==2
    page.locator('#quality details summary').first.tap()
    page.locator('#q-body').select_option(label='Lining')
    page.locator('#q-ids').fill('0')
    assert json.loads(press('fit'))['changed']==1
    press('cancel')
    assert z()==old
    press('fit')
    page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Lining').position.x+=.001")
    assert 'Stale' in press('apply') and z()==old
    page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Lining').position.x-=.001")
    press('fit')
    assert 'Applied' in press('apply')
    fitted=z()
    press('clear')
    capture('after')
    assert abs(fitted-.001)<1e-6
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert z()==old
    page.evaluate("()=>__gap14.view().stepHistory('redo')")
    assert z()==fitted
    assert json.loads(press('save'))['bytes']>0
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert 'restored' in press('restore')
    assert abs(z()-fitted)<1e-6
    assert not errors,errors
    print(browser.version,first['scanMs'],first['frameIntervalMs'])
