"""Actual browser canvas encoder for linear packed FBX material textures (no viewport needed)."""
from pathlib import Path
import base64,functools,http.server,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
out=Path(sys.argv[-1])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
    page=b.new_page();page.goto(f'http://127.0.0.1:{server.server_port}/js/fbx-material-uv.mjs')
    report=page.evaluate('''async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {binaryFbx}=await import('/js/binary-fbx.mjs');const {bytesToBase64}=await import('/js/core.mjs');
      const data=new Uint8Array([11,65,200,255,22,128,13,255,33,255,99,255,44,4,245,255]);
      const tex=new T.DataTexture(data,2,2,T.RGBAFormat,T.UnsignedByteType);const root=new T.Group();
      const primary=new T.MeshStandardMaterial({name:'PackedA',metalness:.5,roughness:.8,metalnessMap:tex,roughnessMap:tex});
      const shared=primary.clone();shared.name='PackedB';
      const other=primary.clone();other.name='PackedC';other.roughness=.4;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=2;canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data),2,2),0,0);
      const canvasTex=new T.CanvasTexture(canvas);canvasTex.flipY=false;
      const canvasMat=primary.clone();canvasMat.name='PackedCanvas';canvasMat.metalnessMap=canvasTex;canvasMat.roughnessMap=canvasTex;
      for(const [i,material] of [primary,shared,other,canvasMat].entries()){
        const m=new T.Mesh(new T.PlaneGeometry(),material);m.name='Mesh'+i;m.position.x=i*2;root.add(m);
      }
      const bytes=binaryFbx(root,[]),text=new TextDecoder('latin1').decode(bytes);
      const videos=(text.match(/\\0\\x01Video/g)||[]).length;
      return {bytes:bytesToBase64(bytes),videos,source:[...tex.image.data],factors:[primary.metalness,primary.roughness,other.roughness]};
    }''')
    assert report['videos']==5,report['videos'] # two shared + one alternate factor + two canvas
    assert report['source']==[11,65,200,255,22,128,13,255,33,255,99,255,44,4,245,255]
    assert report['factors']==[.5,.8,.4]
    out.write_bytes(base64.b64decode(report['bytes']));print('PASS actual browser canvas/native FBX encoder: five embedded maps, channel/factor dedup and source untouched');b.close()
server.shutdown()
