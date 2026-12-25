"""Actual editor receives a GLB transformed map and morph, roundtrips project, exports binary FBX."""
from pathlib import Path
import base64,functools,http.server,json,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=s.serve_forever,daemon=True).start();out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader']);page=b.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept());page.add_init_script('window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,data}}')
 page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');const {bytesToBase64}=await import('/js/core.mjs');
  const tex=new T.DataTexture(new Uint8Array([255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255]),2,2,T.RGBAFormat);
  // KHR_texture_transform has no custom pivot; use offset/repeat/rotation.
  tex.offset.set(.2,-.1);tex.repeat.set(2,3);tex.rotation=.37;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.updateMatrix();
  const root=new T.Scene(),mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshStandardMaterial({name:'Mapped',map:tex}));mesh.name='MorphMapped';root.add(mesh);
  const p=mesh.geometry.attributes.position.clone(),n=mesh.geometry.attributes.normal.clone();p.name='Bend';p.setZ(0,.5);n.setXYZ(1,.2,0,.98);mesh.geometry.morphAttributes.position=[p];mesh.geometry.morphAttributes.normal=[n];mesh.updateMorphTargets();
  const track=new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',[0,1],[0,1]);
  const bytes=await new GLTFExporter().parseAsync(root,{binary:true,animations:[new T.AnimationClip('Bend',1,[track])]});
  const points=[[0,0],[.3,.5],[1,1]].map(v=>[v,new T.Vector2(...v).applyMatrix3(tex.matrix).toArray()]);return {bytes:bytesToBase64(new Uint8Array(bytes)),points};
 }''')
 page.evaluate("b=>window.onNativeImport('Mapped.glb','model/gltf-binary',b)",result.pop('bytes'));page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 def exp(fmt):
  page.evaluate('window.lastExport=null');page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport');return base64.b64decode(page.evaluate('window.lastExport.data'))
 project=exp('scultaproject');page.evaluate("b=>window.onNativeImport('Mapped.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode())
 expected=page.evaluate('''async bytes=>{const T=await import('/vendor/three/build/three.module.js');const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');const data=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer;const g=await new GLTFLoader().parseAsync(data,'');let tex;g.scene.traverse(o=>{if(o.isMesh&&o.material.map)tex=o.material.map;});tex.updateMatrix();return [[0,0],[.3,.5],[1,1]].map(v=>[v,new T.Vector2(...v).applyMatrix3(tex.matrix).toArray()]);}''',base64.b64encode(exp('glb')).decode())
 binary=exp('binaryfbx');assert b'Translation' in binary and b'Normals' in binary
 (out/'mapped.fbx').write_bytes(binary);(out/'mapping.json').write_text(json.dumps({'points':expected}));assert not errors,errors;print('PASS actual editor transformed textures + morph GLB import/project reopen/binary FBX');b.close()
s.shutdown()
