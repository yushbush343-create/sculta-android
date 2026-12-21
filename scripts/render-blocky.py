"""Render the blocky styles with one fixed camera and light. Usage: python scripts/render-blocky.py out.png [chromium path]"""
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
script = """async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {blocky,blockyStyles}=await import('/js/blocky.mjs');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1400,1260);renderer.autoClear=false;renderer.setClearColor(0x39424e);renderer.clear();
  renderer.setScissorTest(true);
  const styles=Object.keys(blockyStyles);
  // Rows: front, three-quarter, rear, 90 degree bend pose.
  for(const [column,style] of styles.entries()) for(const [row,angle] of [0,35,215,60].entries()){
    const {root}=blocky({style,scale:100});
    root.add(new T.HemisphereLight(0xffffff,0x667088,1.7));
    const sun=new T.DirectionalLight(0xffffff,2.2);sun.position.set(3,5,4);root.add(sun);
    if(row===3){
      const turn=(n,x,z=0)=>root.getObjectByName(n).rotation.set(x,0,z);
      turn('LeftUpperArm',-.5);turn('LeftLowerArm',-Math.PI/2);turn('RightUpperArm',0,-1.2);turn('RightLowerArm',0,-.6);
      turn('LeftUpperLeg',-Math.PI/2);turn('LeftLowerLeg',Math.PI/2);turn('RightUpperLeg',.4);turn('RightLowerLeg',.5);turn('Head',.15,.12);
    }
    const camera=new T.PerspectiveCamera(24,350/315,.1,20),a=angle*Math.PI/180;
    camera.position.set(4.6*Math.sin(a),.7,4.6*Math.cos(a));camera.lookAt(0,.05,0);
    const box=[column*350,(3-row)*315,350,315];
    renderer.setViewport(...box);renderer.setScissor(...box);renderer.render(root,camera);
  }
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[2] if len(sys.argv) > 2 else shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': 1400, 'height': 1260})
    page.on('pageerror', lambda e: print('ERROR', e))
    page.goto(f'http://127.0.0.1:{server.server_port}/blank')
    page.evaluate(script)
    page.screenshot(path=sys.argv[1])
    browser.close()
