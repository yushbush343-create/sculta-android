"""Render monsters with options. Usage: python scripts/render-creatures.py out.png cells.json columns [chromium path]
Each cell is a preset name or {"spec":{...}, "view":"body|side|back|face", "detail":{"style":"scars","strength":60,"seed":1}, "bones":{"LeftWing":[x,y,z]}}."""
from pathlib import Path
import functools, http.server, json, shutil, sys, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        if self.path != '/blank': return super().do_GET()
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers()
        self.wfile.write(b'<!doctype html><body style="margin:0"><canvas></canvas>')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
cells = json.loads(sys.argv[2] if sys.argv[2].startswith('[') else Path(sys.argv[2]).read_text())
columns = int(sys.argv[3]); rows = -(-len(cells) // columns); W, H = 400, 460
script = """async ([cells,columns,rows,W,H])=>{
  const T=await import('/vendor/three/build/three.module.js'),{monster,monsterPresets}=await import('/js/monster.mjs'),{atlas,withUV,bakeColors,bakeDetail}=await import('/js/atlas.mjs');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true}),out=[];
  renderer.setSize(W*columns,H*rows);renderer.autoClear=false;renderer.setClearColor(0x59616b);renderer.clear();renderer.setScissorTest(true);
  for(const [n,cell] of cells.entries()){
    const {spec,view='body',detail,bones={}}=typeof cell==='string'?{spec:monsterPresets[cell]}:cell,start=performance.now();
    const {root}=await monster({size:100,bulk:100,detail:'game',...spec}),meshes=root.children.filter(m=>m.isSkinnedMesh);
    out.push(JSON.stringify(cell)+' '+Math.round(performance.now()-start)+' ms '+meshes.map(m=>m.name+' '+m.geometry.index.count/3).join(', '));
    if(detail){
      const body=root.getObjectByName('Body'),{uvs}=atlas(meshes),size=1024,color=bakeColors(meshes.map((mesh,i)=>({mesh,uv:uvs[i]})),size),normal=bakeDetail([{mesh:body,uv:uvs[0]}],size,detail,color);
      const map=(data,space)=>{const c=document.createElement('canvas');c.width=c.height=size;c.getContext('2d').putImageData(new ImageData(data,size),0,0);const t=new T.CanvasTexture(c);t.flipY=false;t.colorSpace=space;return t;};
      const texture=map(color,T.SRGBColorSpace);
      meshes.forEach((m,i)=>{m.geometry=withUV(m.geometry,uvs[i]);m.material.vertexColors=false;m.material.map=texture;m.material.color.set(0xffffff);m.material.needsUpdate=true;});
      body.material.normalMap=map(normal,T.NoColorSpace);body.material.normalScale.set(1,-1);
    }
    for(const [name,r] of Object.entries(bones)) root.getObjectByName(name).rotation.set(...r);
    const box=new T.Box3();
    for(const m of meshes) box.union(new T.Box3().setFromBufferAttribute(m.geometry.attributes.position));
    const key=new T.DirectionalLight(0xfff0dc,2.8),rim=new T.DirectionalLight(0x9fc0ff,1.6);key.position.set(3,4,3.5);rim.position.set(-3,2,-3);
    root.add(new T.HemisphereLight(0xdfe8ff,0x30281f,1.3),key,rim);root.updateMatrixWorld(true);
    const head=root.getObjectByName('Head').getWorldPosition(new T.Vector3()),size=box.getSize(new T.Vector3()),near=view==='face',camera=new T.PerspectiveCamera(28,W/H,.05,40);
    const dir=new T.Vector3(...{body:[.75,.22,1],side:[1,.1,.02],back:[-.6,.35,-1],face:[.45,.08,1]}[view]).normalize(),target=near?head.add(new T.Vector3(0,.02,.08)):box.getCenter(new T.Vector3());
    camera.position.copy(target).addScaledVector(dir,near?1.15*(spec.head??100)/100:Math.max(size.y*1.25,size.x*1.25,size.z)*1.85);camera.lookAt(target);
    const area=[n%columns*W,(rows-1-Math.floor(n/columns))*H,W,H];
    renderer.setViewport(...area);renderer.setScissor(...area);renderer.render(root,camera);
  }
  return out;
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[4] if len(sys.argv) > 4 else shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': W * columns, 'height': H * rows})
    page.set_default_timeout(300000)
    page.on('pageerror', lambda e: print('ERROR', e))
    page.goto(f'http://127.0.0.1:{server.server_port}/blank')
    print('\n'.join(page.evaluate(script, [cells, columns, rows, W, H])))
    page.screenshot(path=sys.argv[1])
    browser.close()
