"""Film people and creatures in motion with the app's own code. Usage: python scripts/film.py out.mp4 cells.json [columns] [seconds] [chromium path]
Each cell: {"person":"Investigator" or a recipe, "motion":"walk|wave|breathing-idle", "cape":{"fabric":"wool"}} or {"monster":"Crawler", "Widow" or options, "clip":"Run"},
plus "view":"body|side|front|back|face|hair", "zoom":1, "label":"...". The floor moves at the clip's own speed, so a foot that slides shows."""
from pathlib import Path
import functools, http.server, json, shutil, subprocess, sys, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        if self.path != '/blank': return super().do_GET()
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers()
        self.wfile.write(b'<!doctype html><body style="margin:0;overflow:hidden"><canvas></canvas>')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
cells = json.loads(sys.argv[2] if sys.argv[2].startswith('[') else Path(sys.argv[2]).read_text())
columns = int(sys.argv[3]) if len(sys.argv) > 3 else len(cells); rows = -(-len(cells) // columns); W, H, FPS = 360, 480, 30
seconds = float(sys.argv[4]) if len(sys.argv) > 4 else 4
setup = """async ([cells,columns,rows,W,H])=>{
  const load=n=>import('/js/'+n+'.mjs'),T=await import('/vendor/three/build/three.module.js'),{clipPose}=await load('springs');
  const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(W*columns,H*rows);renderer.autoClear=false;renderer.setClearColor(0x59616b);renderer.setScissorTest(true);
  const {monster,monsterPresets}=await load('monster'),{PEOPLE}=await load('people'),{createCharacter,rigCharacter,animateCharacter}=await load('character-workflow'),{buildCharacterExport}=await load('character-workflow-export'),{prepareHuman}=await load('human'),{humanTextures}=await load('human-skin'),wardrobe=await load('wardrobe'),made=[];
  for(const {person,monster:creature,motion='walk',clip:wanted='Walk',view='body',zoom=1,cape} of cells){
    let root,clip;
    if(person){const spec=typeof person==='string'?PEOPLE[person]:person;await prepareHuman(spec);const c=animateCharacter(rigCharacter(createCharacter(spec)),{preset:motion});({root,clips:[clip]}=buildCharacterExport(c,await humanTextures(c.spec,c.meshes)));}
    else{const spec=monsterPresets[creature]??(typeof creature==='string'?{kind:creature}:creature),m=await monster({size:100,bulk:100,detail:'game',...spec});root=m.root;clip=m.clips.find(c=>c.name===wanted);}
    const body=root.getObjectByName('Body'),pose=clipPose(root,clip),speed=clip.userData.speed??0,scene=new T.Scene(),floor=new T.GridHelper(16,32,0x7f8791,0x737b86),key=new T.DirectionalLight(0xffffff,2.2),rim=new T.DirectionalLight(0xbfd0ff,.9);
    key.position.set(-2,3,3.4);rim.position.set(3,2,-2);scene.add(root,floor,key,rim,new T.HemisphereLight(0xdfe6f0,0x6a5a50,1.25));
    // The camera stands still and holds the whole clip.
    const box=new T.Box3();for(let k=0;k<6;k++){pose(clip.duration*k/6);root.updateMatrixWorld(true);root.traverse(m=>{if(m.isSkinnedMesh){m.skeleton.update();m.computeBoundingBox();box.union(m.boundingBox.clone().applyMatrix4(m.matrixWorld));}});}
    const size=box.getSize(new T.Vector3()),middle=box.getCenter(new T.Vector3()),head=root.getObjectByName(person?'head':'Head').getWorldPosition(new T.Vector3()),near=['face','hair'].includes(view),camera=new T.PerspectiveCamera(26,W/H,.05,60);
    const dir=new T.Vector3(...{body:[.75,.22,1],side:[1,.1,.02],front:[.02,.12,1],back:[-.45,.25,-1],face:[.35,.05,1],hair:[-.8,.15,-.6]}[view]).normalize(),target=near?head.add(new T.Vector3(0,.04,0)):middle;
    camera.position.copy(target).addScaledVector(dir,(near?1.5:Math.max(size.y,1.33*Math.hypot(size.x*Math.abs(dir.z),size.z*Math.abs(dir.x)))*2.5)/zoom);camera.lookAt(target);
    pose(0);root.updateMatrixWorld(true);const state=cape&&wardrobe.fit(body,{...wardrobe.defaults,hair:'none',...cape});
    made.push({root,clip,pose,speed,scene,floor,camera,body,state});
  }
  // Loops play twice before the film starts, so loose cloth is in its swing.
  const show=(m,t)=>{m.pose(m.clip.userData.loop===false?Math.min(m.clip.duration,t%(m.clip.duration+.5)):t%m.clip.duration);m.root.updateMatrixWorld(true);};
  for(const m of made) if(m.state) for(let t=-2*m.clip.duration;t<0;t+=1/60){show(m,t+2*m.clip.duration);wardrobe.advance(m.body,m.state,1/60,true);}
  let last=0;window.frame=t=>{for(const [n,m] of made.entries()){show(m,t);if(m.state) for(let k=0;k<Math.round((t-last)*60);k++) wardrobe.advance(m.body,m.state,1/60,true);m.floor.position.z=-(m.speed*t)%.5;const area=[n%columns*W,(rows-1-Math.floor(n/columns))*H,W,H];renderer.setViewport(...area);renderer.setScissor(...area);renderer.clear();renderer.render(m.scene,m.camera);}last=t;};
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=sys.argv[5] if len(sys.argv) > 5 else shutil.which('chromium') or '/opt/pw-browsers/chromium', args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': W * columns, 'height': H * rows}); page.set_default_timeout(600000); page.on('pageerror', lambda e: print('ERROR', e))
    page.goto(f'http://127.0.0.1:{server.server_port}/blank'); page.evaluate(setup, [cells, columns, rows, W, H])
    page.evaluate("""([l,c,W,H])=>l.forEach((t,n)=>{if(!t)return;const e=document.createElement('div');e.textContent=t;e.style.cssText=`position:absolute;left:${n%c*W+8}px;top:${Math.floor(n/c)*H+6}px;font:600 15px sans-serif;color:#fff;text-shadow:0 1px 3px #000`;document.body.append(e);})""", [[c.get('label') for c in cells], columns, W, H])
    film = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', str(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'slow', '-movflags', '+faststart', sys.argv[1]], stdin=subprocess.PIPE)
    for k in range(round(seconds * FPS)):
        page.evaluate('t=>window.frame(t)', k / FPS); film.stdin.write(page.screenshot(type='jpeg', quality=93))
    film.stdin.close(); film.wait(); browser.close()
