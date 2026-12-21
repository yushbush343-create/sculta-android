"""Render the human mouth shapes and dressed characters with fixed cameras. Usage: python scripts/render-character.py mouth.png clothes.png [chromium path]"""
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
script = """async mode=>{
  const load=n=>import('/js/'+n+'.mjs'),T=await import('/vendor/three/build/three.module.js');
  const {createCharacter,rigCharacter,animateCharacter}=await load('character-workflow'),{buildCharacterExport}=await load('character-workflow-export');
  const {deltas,labels}=await load('performance-face'),{fitOriginalFaceDetails}=await load('original-face-motion'),{garment}=await load('garments'),{monster}=await load('monster');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1500,1000);renderer.autoClear=false;renderer.setClearColor(0x59616b);renderer.clear();renderer.setScissorTest(true);
  const stage=root=>{const s=new T.Scene(),k=new T.DirectionalLight(0xffffff,2);k.position.set(2,3,4);s.add(root,new T.HemisphereLight(0xffffff,0x554433,1.6),k);root.updateMatrixWorld(true);return s;};
  const draw=(scene,camera,col,row)=>{const b=[col*300,(1-row)*500,300,500];renderer.setViewport(...b);renderer.setScissor(...b);renderer.render(scene,camera);};
  const human=bodyType=>buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType})))).root;
  if(mode==='mouth') for(const [row,type] of ['average','child'].entries()){
    const root=human(type),scene=stage(root),body=root.getObjectByName('Body'),marks=body.userData.scultaLandmarks,targets=deltas(body.geometry,marks),m=marks.mouth;
    body.geometry.morphAttributes.position=targets;body.geometry.morphTargetsRelative=true;body.updateMorphTargets();fitOriginalFaceDetails(body,marks,targets);
    for(const [col,name] of [null,'AA','OH','Grin','AA'].entries()){
      root.traverse(o=>{if(o.morphTargetInfluences){o.morphTargetInfluences.fill(0);if(name)o.morphTargetInfluences[labels.indexOf(name)]=1;}});
      const camera=new T.PerspectiveCamera(22,.6,.01,10),a=col===4?.7:0;
      camera.position.set(m[0]+Math.sin(a)*.3,m[1]+.03,m[2]+Math.cos(a)*.3);camera.lookAt(m[0],m[1]+.02,m[2]-.03);draw(scene,camera,col,row);
    }
  }else for(const [row,who] of ['human','Demon'].entries()){
    const root=who==='human'?human('average'):(await monster({kind:who,size:100,bulk:100,detail:'game'})).root,scene=stage(root),body=root.getObjectByName('Body');
    for(const [col,damage] of [0,40,75,100,75].entries()){
      const worn=[['trousers','#3a4356',2],['shirt','#8a8f86',5]].map(([type,color,seed])=>garment(body,{type,damage,color,seed}));
      root.add(...worn);
      const pose=(names,x,y,z)=>{const b=body.skeleton.bones.find(b=>names.includes(b.name));b?.rotation.set(x,y,z);};
      if(col===4){pose(['shoulder.L','LeftUpperArm'],0,0,-.9);pose(['elbow.L','LeftForearm'],0,-1.1,0);pose(['hip.L','LeftThigh'],-.8,0,0);pose(['knee.L','LeftShin'],1,0,0);}
      root.updateMatrixWorld(true);
      const camera=new T.PerspectiveCamera(30,.6,.05,30),y=who==='human'?.92:1.1;
      camera.position.set(1.7,y+.3,who==='human'?4.1:4.8);camera.lookAt(0,y,0);draw(scene,camera,col,row);
      root.remove(...worn);body.skeleton.bones.forEach(b=>col===4&&b.rotation.set(0,0,0));
    }
  }
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[3] if len(sys.argv) > 3 else shutil.which('chromium'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': 1500, 'height': 1000})
    page.on('pageerror', lambda e: print('ERROR', e))
    for path, mode in zip(sys.argv[1:3], ['mouth', 'clothes']):
        page.goto(f'http://127.0.0.1:{server.server_port}/blank')
        page.evaluate(script, mode)
        page.screenshot(path=path)
    browser.close()
