"""Render characters in Chromium with the app's own three.js. Usage: python scripts/render-human.py out.png cells.json [columns] [chromium path]
Each cell: {"spec":{...}, "view":"body|front|back|profile|face|side|front_face|eye|mouth|hand|foot|elbow|elbow_tip|knee|knee_front|bust", "label":"...", "wire":true,
"face":[[slot,weight]...], "mix":{"JawDrop":.6}, "bones":{"elbow.L":[x,y,z]}, "wear":["shirt","trousers"], "zoom":2, "look":[x,y,z] moves the target in metres,
"motion":"walk|wave|breathing-idle", "at":.25 (share of the clip), "cape":{"fabric":"cotton"} simulated for two rounds first}"""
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
columns = int(sys.argv[3]) if len(sys.argv) > 3 else len(cells); rows = -(-len(cells) // columns); W, H = 400, 520
script = """async ([cells,columns,rows,W,H])=>{
  const load=n=>import('/js/'+n+'.mjs'),T=await import('/vendor/three/build/three.module.js');
  const {createCharacter,rigCharacter,animateCharacter}=await load('character-workflow'),{buildCharacterExport}=await load('character-workflow-export');
  const {prepareHuman,humanExpressions}=await load('human'),{garment}=await load('garments'),{humanTextures}=await load('human-skin'),{bindFollowers,driveFollowers}=await load('followers'),{clipPose}=await load('springs');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(W*columns,H*rows);renderer.autoClear=false;renderer.setClearColor(0x59616b);renderer.clear();renderer.setScissorTest(true);
  for(const [n,{spec,view='body',zoom=1,look=[0,0,0],face,mix,bones,wire,wear=[],motion,at=0,cape}] of cells.entries()){
    await prepareHuman(spec);
    const c=animateCharacter(rigCharacter(createCharacter(spec)),{preset:motion??'wave'});
    const {root,clips:[clip]}=buildCharacterExport(c,await humanTextures(c.spec,c.meshes)),body=root.getObjectByName('Body'),m=c.marks;
    if(face||mix){const beard=c.meshes.find(m=>m.roots),e=mix?humanExpressions(c.spec,[mix],beard):humanExpressions(c.spec,undefined,beard);root.traverse(o=>{if(!e[o.name])return;const p=o.geometry.attributes.position;for(const [k,w] of mix?[[0,1]]:face)e[o.name][k].forEach((v,i)=>{p.array[i]+=w*v;});});}
    for(const type of wear) root.add(garment(body,{type,damage:0,color:type==='shirt'?'#8a8f86':'#3a4356',seed:2}));
    const byId=new Map(body.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
    for(const [id,r] of Object.entries(bones??{})) byId.get(id).rotation.set(...r);
    driveFollowers(bindFollowers(body));if(motion) clipPose(root,clip)(at*clip.duration);
    if(cape){const W=await load('wardrobe'),pose=motion?clipPose(root,clip):()=>{},end=motion?(2+at)*clip.duration:2;pose(0);root.updateMatrixWorld(true);const state=W.fit(body,{...W.defaults,hair:'none',...cape});for(let t=1/60;t<=end+1e-6;t+=1/60){pose(t%clip.duration);root.updateMatrixWorld(true);W.advance(body,state,1/60,true);}}
    if(wire) root.traverse(o=>{if(o.isMesh) o.material=new T.MeshStandardMaterial({color:0xc58f6a,flatShading:false,wireframe:wire==='lines'});});

    const scene=new T.Scene(),key=new T.DirectionalLight(0xffffff,2.1),rim=new T.DirectionalLight(0xbfd0ff,.7);key.position.set(-2,3,3.4);rim.position.set(3,2,-2);
    if(motion) scene.add(new T.GridHelper(8,32,0x8a919b,0x737b86));scene.add(root,new T.HemisphereLight(0xdfe6f0,0x6a5a50,1.25),key,rim);root.updateMatrixWorld(true);
    const col=n%columns,row=rows-1-Math.floor(n/columns);renderer.setViewport(col*W,row*H,W,H);renderer.setScissor(col*W,row*H,W,H);
    const top=m.crown[1],chin=m.chin[1],headH=top-chin,camera=new T.PerspectiveCamera(24,W/H,.02,30);
    const [dir,target,distance]={body:[[.35,.12,1],[0,top*.5,0],top*2.7],front:[[0,.05,1],[0,top*.5,0],top*2.7],back:[[-.4,.12,-1],[0,top*.5,0],top*2.7],face:[[.42,.06,1],[0,chin+headH*.45,.02],headH*4.6],
      front_face:[[0,0,1],[0,chin+headH*.45,.02],headH*4.6],eye:[[.15,0,1],[-.03,chin+headH*.52,.05],headH*1.7],mouth:[[.2,-.05,1],[0,chin+headH*.2,.05],headH*1.9],bust:[[.5,.06,1],[0,chin-headH*.25,0],headH*8],foot:[[.6,.55,1],[0,.05*top,.04],top*.55],elbow:[[.25,.75,1],[m['shoulder.L'][0]+(m['shoulder.L'][1]-m['elbow.L'][1])-.06*top,m['shoulder.L'][1],.05],top*.55],elbow_tip:[[.8,.5,-1],[m['shoulder.L'][0]+(m['shoulder.L'][1]-m['elbow.L'][1])-.04*top,m['shoulder.L'][1],.03],top*.55],knee_front:[[.5,.15,1],[m['knee.L'][0],m['knee.L'][1],0],top*.8],
      knee:[[1,.1,.35],[m['knee.L'][0],m['knee.L'][1],-.05],top*.8],
      side:[[1,.03,.02],[0,chin+headH*.45,.02],headH*4.6],profile:[[1,.06,.05],[0,top*.5,0],top*2.7],hand:[[.5,1,.8],[m['fingertip.L'][0]+(m['shoulder.L'][1]-m['fingertip.L'][1])-.08*top,m['shoulder.L'][1],0],top*.5]}[view];
    const d=new T.Vector3(...dir).normalize();const aim=target.map((v,i)=>v+look[i]);camera.position.set(...aim).addScaledVector(d,distance/zoom);camera.lookAt(...aim);renderer.render(scene,camera);
  }
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[4] if len(sys.argv) > 4 else shutil.which('chromium') or '/opt/pw-browsers/chromium', args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': W * columns, 'height': H * rows})
    page.set_default_timeout(600000); page.on('pageerror', lambda e: print('ERROR', e))
    page.goto(f'http://127.0.0.1:{server.server_port}/blank')
    page.evaluate(script, [cells, columns, rows, W, H])
    page.evaluate("""([l,c,W,H])=>l.forEach((t,n)=>{if(!t)return;const e=document.createElement('div');e.textContent=t;e.style.cssText=`position:absolute;left:${n%c*W+8}px;top:${Math.floor(n/c)*H+6}px;font:600 15px sans-serif;color:#fff;text-shadow:0 1px 3px #000`;document.body.append(e);})""", [[c.get('label') for c in cells], columns, W, H])
    page.screenshot(path=sys.argv[1]); browser.close()
