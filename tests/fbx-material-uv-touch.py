"""Actual editor GLB -> project reopen -> binary FBX with multi-UV and scalar material."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, sys, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
    glb=page.evaluate('''async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
      const {bytesToBase64}=await import('/js/core.mjs');
      const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,2,0,0,2,2,0,0,2,0],3));
      g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
      for(const [k,uv] of [['uv',[0,0,1,0,1,1,0,1]],['uv1',[.2,.2,.6,.2,.6,.7,.2,.7]],['uv2',[-.1,0,1.1,0,1.1,1,-.1,1]],['uv3',[.1,.15,.9,.15,.9,.85,.1,.85]]])g.setAttribute(k,new T.Float32BufferAttribute(uv,2));
      const mat=new T.MeshStandardMaterial({name:'CopperGlass',roughness:.31,metalness:.74,opacity:.55,transparent:true});mat.color.setRGB(.1,.35,.65);
      const root=new T.Scene(),mesh=new T.Mesh(g,mat);mesh.name='Quad';root.add(mesh);
      return bytesToBase64(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true})));
    }''')
    page.evaluate("b=>window.onNativeImport('UVFixture.glb','model/gltf-binary',b)",glb)
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    assert any('Quad' in x for x in page.locator('.scene-item').all_text_contents()),page.inner_text('#toast')
    def export(fmt):
        page.evaluate('window.lastExport=null');page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport')
        return base64.b64decode(page.evaluate('window.lastExport.data'))
    def verify_glb(data):
        size=int.from_bytes(data[12:16],'little');doc=json.loads(data[20:20+size]);prim=doc['meshes'][0]['primitives'][0]
        for i in range(4):assert f'TEXCOORD_{i}' in prim['attributes'],prim['attributes']
        mat=doc['materials'][prim['material']]['pbrMetallicRoughness']
        assert abs(mat['metallicFactor']-.74)<1e-6 and abs(mat['roughnessFactor']-.31)<1e-6
    verify_glb(export('glb'))
    project=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('UVFixture.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode());verify_glb(export('glb'))
    binary=export('binaryfbx');assert b'UV3' in binary and b'ReflectionFactor' in binary
    (out/'editor-material-uv.fbx').write_bytes(binary)
    assert not errors,errors;print('PASS editor imported four UV channels and PBR scalar material, preserved through save/reopen and binary FBX export');browser.close()
server.shutdown()
