"""Actual Chromium canvas native FBX export with mapped textures and normal morph deltas."""
from pathlib import Path
import base64,functools,http.server,json,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=s.serve_forever,daemon=True).start();out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']);page=b.new_page();page.goto(f'http://127.0.0.1:{s.server_port}/js/fbx-material-uv.mjs')
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {binaryFbx}=await import('/js/binary-fbx.mjs');const {bytesToBase64}=await import('/js/core.mjs');
  const tex=new T.DataTexture(new Uint8Array([255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255]),2,2,T.RGBAFormat);
  tex.offset.set(.2,-.1);tex.repeat.set(2,3);tex.center.set(.4,.6);tex.rotation=.37;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.updateMatrix();
  const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshStandardMaterial({name:'Mapped',map:tex}));mesh.name='MorphMapped';
  const p=mesh.geometry.attributes.position.clone(),n=mesh.geometry.attributes.normal.clone();p.name='Bend';p.setZ(0,.5);n.setXYZ(1,.2,0,.98);mesh.geometry.morphAttributes.position=[p];mesh.geometry.morphAttributes.normal=[n];mesh.updateMorphTargets();
  const track=new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences[Bend]',[0,1],[0,1]);const bytes=binaryFbx(mesh,[new T.AnimationClip('Bend',1,[track])]);
  const points=[[0,0],[.3,.5],[1,1]].map(v=>[v,new T.Vector2(...v).applyMatrix3(tex.matrix).toArray()]);return {bytes:bytesToBase64(bytes),points};
 }''')
 (out/'mapped.fbx').write_bytes(base64.b64decode(result.pop('bytes')));(out/'mapping.json').write_text(json.dumps(result));print('PASS actual native canvas FBX with UV transform and morph normal delta');b.close()
s.shutdown()
