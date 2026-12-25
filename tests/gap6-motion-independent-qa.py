"""Independent Gap6 acceptance video and FK trace for G6.19/20: bakes start, walk, run, turn and stop on a human and creatures in the app and renders
writes independent FK/contact traces plus sparse actual screenshots by default.
Usage: python3 tests/gap6-motion-independent-qa.py OUT [name...]
SCULTA_TRACE_ONLY=1 skips renders, SCULTA_VIDEO=1 renders/encodes all frames (24fps human, 12fps creature source),
SCULTA_ASSETS overrides input editor root, SCULTA_FPS overrides rendered sampling rate (not baked rig FPS).
PROCEDURAL_GROUND=scene walks a ramp and a block made of ordinary meshes instead."""
import base64, functools, http.server, json, os, shutil, subprocess, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(os.environ.get("SCULTA_ASSETS", Path(__file__).resolve().parents[1] / "app/src/main/assets")).resolve()
out = Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True); names = sys.argv[2:] or ['Human', 'Hound', 'Demon', 'Spider', 'Crawler']
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
TRACE_ONLY = os.environ.get('SCULTA_TRACE_ONLY') == '1'
FULL_VIDEO = os.environ.get('SCULTA_VIDEO') == '1'
# Sparse preview timestamps include prior review findings. Full video remains optional.
TARGETS = [0, .8, 1.25, 1.5, 2.5, 3.0, 3.75, 4.5, 5.5, 6.5, 6.67, 6.83, 7, 7.5, 8, 9, 10, 11.5, 12, 12.75, 14]
GROUND = os.environ.get('PROCEDURAL_GROUND') == 'scene'
TRIP = [{'duration': .8, 'speed': 0}, {'duration': 2.5, 'speed': 1.1}, {'duration': 2.2, 'speed': 3.2}, {'duration': 2, 'speed': 6}, {'duration': 2, 'speed': 1, 'turn': 60},
        {'duration': 1.5, 'speed': 0}, {'duration': 2, 'speed': 0, 'turn': 90}, {'duration': 1, 'speed': 0}]
RENDER = """async([frame,fps,yawView])=>{const v=window.testView,s=[...v.riggedMeshes.values()][0],THREE=await import('./vendor/three/build/three.module.js');
  v.seekAnimation(frame/fps);v.modelRoot.updateMatrixWorld(true);
  const root=[...s.bones.values()][0],p=root.getWorldPosition(new THREE.Vector3());
  if(!window.cam){const box=new THREE.Box3();v.modelRoot.traverse(m=>{if(m.isSkinnedMesh) box.expandByObject(m);});const size=box.getSize(new THREE.Vector3());window.cam={tall:Math.max(size.y,size.z*.7,size.x*.6),mid:(box.min.y+box.max.y)/2,low:box.min.y};
    const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');g.fillStyle='#777';g.fillRect(0,0,256,256);g.fillStyle='#555';g.fillRect(0,0,128,128);g.fillRect(128,128,128,128);
    const tex=new THREE.CanvasTexture(c);tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(100,100);
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(100,100),new THREE.MeshBasicMaterial({map:tex}));floor.rotation.x=-Math.PI/2;window.cam.root=p.y;floor.position.y=box.min.y-.002;v.scene.add(floor);
    v.renderer.setPixelRatio(1);v.renderer.shadowMap.enabled=false;v.renderer.setSize(640,480,false);}
  const c=window.cam,rise=p.y-c.root,cam=new THREE.PerspectiveCamera(35,4/3,.01,200),d=c.tall*2.6;
  cam.position.set(p.x+Math.sin(yawView)*d,rise+c.mid+c.tall*.35,p.z+Math.cos(yawView)*d);cam.lookAt(p.x,rise+c.mid,p.z);
  v.renderer.render(v.scene,cam);return v.renderer.domElement.toDataURL('image/png').split(',')[1];}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    for name in names:
        page = browser.new_page(viewport={'width': 390, 'height': 844})
        page.set_default_timeout(120000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
          ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
        page.select_option('#workspace', 'animate')
        if name == 'Human':
            page.click('#original-character summary')
            page.once('dialog', lambda d: d.accept())
            page.click('#original-create')
        else:
            page.click('#monster summary')
            page.select_option('#monster-kind', name)
            if name == 'Demon':
                page.click('#monster-shape summary'); page.select_option('#monster-wings', 'bat')
            page.once('dialog', lambda d: d.accept())
            page.click('#monster-create')
        page.wait_for_function('()=>window.testView?.riggedMeshes.size>0')
        page.wait_for_timeout(1000)
        # Offline rendering only: avoid double drawing. The animation pose pipeline remains untouched.
        page.evaluate("()=>{const v=window.testView; v.renderingFilm=true; cancelAnimationFrame(v.frameId); if(v.selectionBox)v.selectionBox.visible=false;}")
        if GROUND:
            page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;
              const add=(w,h,d,y,z,tilt,color)=>{const m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color}));m.position.set(0,y,z);m.rotation.x=tilt;v.modelRoot.add(m);};
              add(3,.1,3.2,.2,2.8,-.16,'#668');add(3,.45,2,.23,5.35,0,'#866');add(3,.2,2,.1,7.35,0,'#686');}""")
        info = page.evaluate("""async([segments,ground])=>{const {proceduralMotion}=await import('./js/procedural-motion.mjs'),v=window.testView,s=[...v.riggedMeshes.values()][0];
          const {sceneGround}=await import('./js/procedural-editor.mjs'),{pawSoles}=await import('./js/procedural-feet.mjs'),{findLegs}=await import('./js/procedural-motion.mjs');let mesh;for(const [m,state] of v.riggedMeshes) if(state===s) mesh=m;
          const made=proceduralMotion(s.rig,{segments,seed:1,variation:.2,terrain:{kind:ground?'scene':'flat'}},{height:ground?sceneGround(v.modelRoot,mesh,s):undefined,soles:pawSoles(v.modelRoot,mesh,s,findLegs(s.rig).map(l=>l.bones))});s.tracks.clear();for(const t of made.tracks) s.tracks.set(t.objectId,t);window.qaMotion=made;window.qaRig=s.rig;
          const r=made.report;return {duration:made.duration,legs:r.legs.map(l=>l.at(-1)),steps:r.steps,short:r.short,stepUp:r.stepUp,legHeight:r.legHeight,maxDrop:r.maxDrop,bones:s.rig.bones.map(b=>b.id)};}""", [[{'duration': 9, 'speed': .9}] if GROUND else TRIP, GROUND])
        print(name, json.dumps(info), flush=True)
        folder=out/name;folder.mkdir(parents=True,exist_ok=True)
        metrics=page.evaluate("""async()=>{
          const v=window.testView,s=[...v.riggedMeshes.values()][0],made=window.qaMotion,T=await import('./vendor/three/build/three.module.js');
          const {compileAnimationTrack}=await import('./js/animation-core.mjs');
          const {worldPoseMatrices,transformPoint}=await import('./js/rig-contract.mjs');
          const bones=s.rig.bones, index=s.rig.boneIndexById, samples=new Map(made.tracks.map(track=>[track.objectId,compileAnimationTrack(track)]));
          const poses=[], fps=made.fps, N=Math.round(made.duration*fps);
          for(let i=0;i<=N;i++){
             const t=made.duration*i/N;
             const local=new Map(bones.map(b=>[b.id,samples.get(b.id)?.(t)??b.restTransform]));
             const matrices=worldPoseMatrices(s.rig,local), world={};
             for(const b of bones){const m=matrices[index.get(b.id)];const p=transformPoint(m,[0,0,0]), front=transformPoint(m,[0,0,1]); world[b.id]={p,front:front.map((x,j)=>x-p[j]),q:local.get(b.id).quaternion};}
             poses.push(world);
          }
          // Planner contact points checked against independent FK from baked tracks.
          let worst=0,worstAt=null;
          for(const c of made.report.plants){
            for(let i=Math.ceil(c.from*fps-1e-8);i<=Math.floor(c.to*fps+1e-8);i++){
              const t=Math.min(made.duration*i/N,made.duration),local=new Map(bones.map(b=>[b.id,samples.get(b.id)?.(t)??b.restTransform]));
              const m=worldPoseMatrices(s.rig,local)[index.get(c.bone)],p=transformPoint(m,c.local),d=Math.hypot(...p.map((x,j)=>x-c.at[j]));
              if(d>worst){worst=d;worstAt={bone:c.bone,t};}
            }
          }
          const report={...made.report,plants:undefined};
          return {duration:made.duration,fps:made.fps,report,poseSamples:poses,worstContact:worst,contactAt:worstAt, boneParent:Object.fromEntries(bones.map(b=>[b.id,b.parentId]))};
        }""")
        (folder/'trace.json').write_text(json.dumps(metrics,separators=(',',':')))
        print(name,'contact drift',metrics['worstContact'],metrics['contactAt'],flush=True)
        fps=int(os.environ.get("SCULTA_FPS",24 if name=="Human" else 12))
        if not TRACE_ONLY:
            if FULL_VIDEO:
                frames=list(range(round(info['duration']*fps)+1))
            else:
                frames=sorted(set(round(min(info['duration'],t)*fps) for t in TARGETS))
            for j in range(0,len(frames),8):
                block=frames[j:j+8]
                vals=page.evaluate('async ([frames,fps])=>{const render='+RENDER+';const all=[];for(const f of frames) all.push(await render([f,fps,1.45]));return all;}',[block,fps])
                for f,val in zip(block,vals): (folder/f'{f:04d}.png').write_bytes(base64.b64decode(val))
            if FULL_VIDEO:
                for suffix,rate in (('',fps),('-slow',fps/4)):
                    subprocess.run(['ffmpeg','-y','-loglevel','error','-threads','2','-framerate',str(rate),'-i',str(folder/'%04d.png'),'-r','30','-pix_fmt','yuv420p',str(out/f'{name}{suffix}.mp4')],check=True)
        assert not errors, errors
        page.close()
    browser.close()
