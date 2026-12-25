"""Actual mobile editor imports a GLB and exports camera/light-bearing binary FBX via touch."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, sys, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'
out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(url);page.wait_for_selector('#run-button:enabled')
    glb=page.evaluate('''async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
      const {bytesToBase64}=await import('/js/core.mjs');
      const root=new T.Scene(),mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({color:0xB08D57}));
      mesh.name='CameraFixtureBox';root.add(mesh);
      const cam=new T.PerspectiveCamera(50,2,.1,30);cam.name='ImportedCamera';cam.position.set(0,2,5);root.add(cam);
      const lamp=new T.PointLight(0xffffff,.8);lamp.name='ImportedPoint';lamp.position.set(1,3,2);root.add(lamp);
      const spot=new T.SpotLight(0xffffff,.5,0,.4,.25);spot.name='ImportedSpot';spot.position.set(-2,3,2);spot.target.position.set(0,0,-1);spot.add(spot.target);root.add(spot);
      const pan=new T.VectorKeyframeTrack(cam.uuid+'.position',[0,1],[0,2,5,1,2,4]);
      return bytesToBase64(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:[new T.AnimationClip('CameraPan',1,[pan])]})));
    }''')
    page.evaluate("b=>window.onNativeImport('CameraFixture.glb','model/gltf-binary',b)",glb)
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    assert any('CameraFixtureBox' in x for x in page.locator('.scene-item').all_text_contents()),page.inner_text('#toast')
    def export(fmt):
        page.evaluate('window.lastExport=null');page.select_option('#export-format',fmt);page.tap('#export-button')
        page.wait_for_function('()=>!!window.lastExport')
        return base64.b64decode(page.evaluate('window.lastExport.data'))
    before=export('glb')
    def camera_light_count(data):
        size=int.from_bytes(data[12:16],'little');doc=json.loads(data[20:20+size]);return len(doc.get('cameras',[])),len(doc.get('extensions',{}).get('KHR_lights_punctual',{}).get('lights',[]))
    assert camera_light_count(before)==(1,2),camera_light_count(before)
    project=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('CameraFixture.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode())
    assert camera_light_count(export('glb'))==(1,2)
    binary=export('binaryfbx');print(page.inner_text('#export-report'))
    assert b'ImportedCamera\0\x01NodeAttribute' in binary
    assert b'ImportedPoint\0\x01NodeAttribute' in binary
    assert b'ImportedSpot\0\x01NodeAttribute' in binary
    assert b'CameraPan\0\x01AnimStack' in binary
    (out/'editor.fbx').write_bytes(binary)
    page.locator('#viewport').scroll_into_view_if_needed();page.screenshot(path=str(out/'editor.png'))
    assert not errors,errors
    print('PASS editor GLB import, camera/light retention through project save/reopen, and animated FBX export');browser.close()
server.shutdown()
