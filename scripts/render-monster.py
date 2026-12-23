"""Render the monsters with one fixed camera and light. Usage: python scripts/render-monster.py out.png [chromium path] [game|high] [two kinds]"""
from pathlib import Path
import functools, http.server, shutil, sys, threading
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
script = """async ([detail,names])=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {monster,monsterKinds}=await import('/js/monster.mjs');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1500,1200);renderer.autoClear=false;renderer.setClearColor(0x59616b);renderer.clear();renderer.setScissorTest(true);
  const kinds=names.length?names:Object.keys(monsterKinds).slice(0,2),out=[];
  // Columns: three-quarter, side, face, posed.
  for(const [row,kind] of kinds.entries()){
    const start=performance.now(),{root}=await monster({kind,size:100,bulk:100,detail});
    out.push(kind+' '+Math.round(performance.now()-start)+' ms '+root.children.filter(m=>m.isSkinnedMesh).map(m=>m.name+' '+m.geometry.index.count/3).join(', '));
    root.add(new T.HemisphereLight(0xdfe8ff,0x30281f,1.3));
    const key=new T.DirectionalLight(0xfff0dc,2.8);key.position.set(3,4,3.5);root.add(key);
    const rim=new T.DirectionalLight(0x9fc0ff,1.6);rim.position.set(-3,2,-3);root.add(rim);
    const tall=!!monsterKinds[kind].upright,mid=tall?1.05:kind==='Hound'?.8:.52,head=root.getObjectByName('Head').getWorldPosition(new T.Vector3());
    for(const [column,view] of [[2.7,.55,2.9,35],[4.2,.15,0,31],[.75,.12,1.5,20],[2.6,.7,3,35]].entries()){
      const turn=(n,x,y=0,z=0)=>root.getObjectByName(n)?.rotation.set(x,y,z);
      if(column===3){turn('LeftUpperArm',-.5);turn('LeftForearm',.35);turn('RightThigh',.45);turn('RightShin',-.3);turn('Head',-.2,.4);turn('Jaw',.25);turn('Spine',0,.18);turn('Chest',-.1,.15);}
      const camera=new T.PerspectiveCamera(view[3],column===2?.9:1,.05,30),target=column===2?head.clone().add(new T.Vector3(0,-.02,.1)):new T.Vector3(0,mid,0);
      if(tall&&column!==2){view[0]*=1.25;view[1]*=.7;view[2]=view[2]?view[2]*1.25:0;}
      camera.position.copy(target).add(new T.Vector3(...view));camera.lookAt(target);camera.aspect=375/600;camera.fov*=column===2?1.1:1.35;camera.updateProjectionMatrix();
      const box=[column*375,(1-row)*600,375,600];
      renderer.setViewport(...box);renderer.setScissor(...box);renderer.render(root,camera);
    }
  }
  return out;
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[2] if len(sys.argv) > 2 else shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': 1500, 'height': 1200})
    page.on('pageerror', lambda e: print('ERROR', e))
    page.goto(f'http://127.0.0.1:{server.server_port}/blank')
    print('\n'.join(page.evaluate(script, [sys.argv[3] if len(sys.argv) > 3 else 'high', sys.argv[4:]])))
    page.screenshot(path=sys.argv[1])
    browser.close()
