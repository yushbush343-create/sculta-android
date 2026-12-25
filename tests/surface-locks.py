"""Render a static CC0 hairpiece on the material preview's actual mesh path.
The optional reference checkout must contain the pinned asset snapshot. This
only reads the compressed data, never imports or runs character code.
"""
import base64, functools, http.server, json, os, shutil, subprocess, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np

rev='51b4c66b8bd0ed70be3d6751f7c006f0585c8247'
root=Path(__file__).resolve().parents[1]
out=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))/'locks'
out.mkdir(parents=True,exist_ok=True)
def source(filename):
    return subprocess.check_output(['git','show',f'{rev}:app/src/main/assets/human/{filename}'],
                                   cwd=os.environ.get('SCULTA_REFERENCE_REPO',root))

def read(name):
    b=source(name+'.bin')
    assert b[:4]==b'SHUM'
    start=8+int.from_bytes(b[4:8],'little')
    header=json.loads(b[8:start])
    return header,{k:np.frombuffer(b,a['type'],a['length'],start+a['offset']) for k,a in header['arrays'].items()}

# Rest-space triangle attachment with the file's unscaled, local offsets.
head,hair=read('wear/hair-braid')
base=read('base')[1]['points'].reshape(-1,3)
points=(base[hair['pins']].reshape(-1,3,3)*hair['weights'].reshape(-1,3,1)/4096).sum(axis=1)
points+=hair['offsets'].reshape(-1,3)*head['scale']
uv=hair['uv'].reshape(-1,2)/65535.
index=hair['index'].reshape(-1,3)
q=uv[index]
assert len(q)==4200 and abs(np.linalg.det(q[:,1:]-q[:,:1])).min()>1e-10
fixture=dict(positions=points.ravel().tolist(),uv=uv.ravel().tolist(),indices=index.ravel().tolist())
fixture['ref']='data:image/webp;base64,'+base64.b64encode(source('tex/hair-braid.webp')).decode()

handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root/'app/src/main/assets'))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page()
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    frames=page.evaluate("""async ({positions,uv,indices,ref})=>{
      const T=await import('./vendor/three/build/three.module.js');
      const {physicalStudio,finishFor}=await import('./js/surface-physical.mjs');
      const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');
      const {SampleLight}=await import('./js/surface-light.mjs');
      const g=new T.BufferGeometry();
      g.setIndex(indices);g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      const subject=new T.Mesh(g);
      const graph=physicalStudio.hairAcross(),optics=finishFor(graph);
      const lit=new SampleLight(448),r=new SurfaceRenderer(),frames={};
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      const snap=(canvas,key)=>frames[key]=canvas.toDataURL().split(',')[1];
      function inspect(tag){
        for(const turn of [-125,35,145]){
          lit.subject(subject,turn);
          lit.render(35);snap(lit.canvas,tag+turn);
        }
        lit.render(-65);snap(lit.canvas,tag+'side');
      }
      const img=new Image();img.src=ref;await img.decode();
      c.width=c.height=512;ctx.drawImage(img,0,0,512,512);
      // The source image is a neutral detail multiplier. Match the approximate tint
      // in sRGB before comparing the two materials in the same lights.
      const original=ctx.getImageData(0,0,512,512);
      for(let i=0;i<original.data.length;i+=4){
        for(let j=0;j<3;j++)original.data[i+j]*=[.34,.19,.13][j];
      }
      lit.set({map:original},optics);
      inspect('reference');
      for(const size of [256,512]){
        const layers={};
        for(const key of Object.keys(graph.nodes.find(n=>n.type==='surface').links)){
          layers[key]=new ImageData(await r.render(graph,key,size),size);
        }
        c.width=c.height=size;ctx.putImageData(layers.map,0,0);snap(c,'albedo'+size);
        lit.set(layers,optics);inspect('hair'+size+'-');
        lit.subject(null);lit.render(35);snap(lit.canvas,'sphere'+size);
      }
      graph.nodes.find(n=>n.id==='field').params.scale=105;
      const dense={};
      for(const key of Object.keys(graph.nodes.find(n=>n.type==='surface').links)){
        dense[key]=new ImageData(await r.render(graph,key,512),512);
      }
      lit.set(dense,optics);inspect('fine');
      lit.dispose();r.dispose();subject.material.dispose();g.dispose();
      return frames;
    }""",fixture)
    b.close()
server.shutdown()
for k,data in frames.items():
    (out/(k+'.png')).write_bytes(base64.b64decode(data))
def pixels(k):
    return np.asarray(Image.open(out/(k+'.png')).convert('RGB'),float)
assert abs(pixels('fine145')-pixels('hair512-145')).mean()>.25
for key in ['reference','hair256-','hair512-','fine']:
    assert abs(pixels(key+'145')-pixels(key+'side')).mean()>1
    assert abs(pixels(key+'145')-pixels(key+'35')).mean()>1
def linear(k):
    v=pixels(k)/255
    return np.where(v<.04045,v/12.92,((v+.055)/1.055)**2.4)
high=linear('albedo512').reshape(256,2,256,2,3).mean((1,3))
low=linear('albedo256')
error=np.mean(abs(high-low))/high.mean()
print('4200 triangles, relative linear reconstruction error',round(float(error),4))
assert error<.065
