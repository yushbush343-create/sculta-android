"""G6.22: a baked walk moves a generated person's skirt (the existing bone chains) and their cape (the existing wardrobe cloth, stepped
baked at 30 keys a second, played by the editor), and both are in the GLB. usage: python3 tests/procedural-cloth.py [picture.png]"""
import base64, functools, http.server, json, os, shutil, struct, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=str(assets)))
threading.Thread(target=srv.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(viewport={'width':390,'height':844});page.set_default_timeout(400000);errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),o=ScultaViewport.prototype.setSelection;ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return o.apply(this,a);};}""")
    page.select_option('#workspace','animate');page.click('#original-character summary')
    page.evaluate("""()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='Student'));s.value='Student';s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));return s.id;}""")
    page.once('dialog',lambda d:d.accept());page.click('#original-create')
    page.wait_for_function('()=>window.testView?.riggedMeshes.size>0');page.wait_for_timeout(4000)
    assert page.evaluate("()=>!![...window.testView.riggedMeshes.values()][0].springs"), 'no loose chains on this person'
    page.click('#procedural-panel > summary')
    page.select_option('[name=preset]','walk')
    page.click('#procedural-panel [data-do=bake]')
    page.wait_for_function("()=>document.querySelector('#procedural-panel output').textContent.includes('Baked')")
    skirt="""()=>{const v=window.testView,s=[...v.riggedMeshes.values()].find(s=>s.springs),bones=s.springs.chains.flatMap(c=>c.bones).filter(b=>/Skirt/.test(b.userData.scultaBoneId??b.name));
      const sample=t=>{v.seekAnimation(t);return bones.map(b=>b.quaternion.toArray());},a=sample(0),out=[];for(const t of [1,2,3]){const q=sample(t);out.push(Math.max(...q.map((x,i)=>2*Math.acos(Math.min(1,Math.abs(x.reduce((n,c,k)=>n+c*a[i][k],0))))*180/Math.PI)));}return [bones.length,out];}"""
    count,turns=page.evaluate(skirt)
    assert count and min(turns)>10, (count,turns)
    # cape from the wardrobe panel
    page.evaluate("()=>{const d=document.querySelector('#wardrobe');d.open=true;for(let a=d;a;a=a.parentElement) if(a.tagName==='DETAILS') a.open=true;}")
    page.evaluate("()=>window.testView.seekAnimation(0)")
    page.check('#wear-cape');page.select_option('#wear-hair','none');page.select_option('#wear-fabric','cotton')
    page.click('[data-wear=fit]');page.wait_for_timeout(5000)
    page.evaluate("()=>window.testView.seekAnimation(0)")
    # World places of the cape's vertices as the editor draws them now.
    page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;
      window.capeNow=()=>{v.modelRoot.updateMatrixWorld(true);const out=[],q=new T.Vector3();v.modelRoot.traverse(m=>{if(m.name==='Cape'){const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++) out.push(...q.fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld).toArray());}});return out;};
      window.far=(a,b)=>{let m=0;for(let i=0;i<a.length;i+=3) m=Math.max(m,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));return a.length===b.length?m:Infinity;};}""")
    # Play through the panel. Headless software drawing manages only a few frames a second, the case where the live cape streamed behind.
    page.click('#animation-play')
    page.wait_for_function('()=>window.testView.animationPlaying&&window.testView.animationCurrentTime>2',timeout=600000)
    drawn=page.evaluate("""async()=>{const v=window.testView;let n=0;const start=performance.now();await new Promise(done=>{const f=()=>{n++;performance.now()-start<3000?requestAnimationFrame(f):done();};requestAnimationFrame(f);});
      v.animationPlaying=false;const t=v.animationCurrentTime;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const left=capeNow();v.seekAnimation(0);const other=capeNow();v.seekAnimation(t);
      const h=[...v.riggedMeshes.values()][0].bones.values().next().value.matrixWorld.elements,a=capeNow();let z=0;for(let i=2;i<a.length;i+=3) z+=a[i];
      return {fps:n/3,t,same:far(left,a),moved:far(a,other),lag:h[14]-z/(a.length/3)};}""")
    print('played',drawn)
    assert drawn['same']<1e-6 and drawn['moved']>.05, drawn   # what playback left is what the playhead shows
    assert 0<drawn['lag']<.25, drawn                          # the cape trails the hips and stays on the shoulders
    if len(sys.argv)>1:
        png=page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;v.seekAnimation(1.5);
          const h=new T.Vector3().setFromMatrixPosition([...v.riggedMeshes.values()][0].bones.values().next().value.matrixWorld),c=new T.PerspectiveCamera(35,4/3,.01,100);c.position.set(h.x+3.2,h.y+.4,h.z-1.2);c.lookAt(h.x,h.y,h.z);v.renderer.setSize(640,480,false);v.renderer.render(v.scene,c);return v.renderer.domElement.toDataURL('image/png').split(',')[1];}""")
        Path(sys.argv[1]).write_bytes(base64.b64decode(png))
    page.evaluate("()=>{window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}}")
    # The person's own wave is switched off, so that bones the walk does not key are at rest here and in the file.
    page.evaluate("()=>{const v=window.testView;v.selectImportedClip(v.importedClips.length);v.seekAnimation(0);}")
    page.select_option('#export-format','glb');page.click('#export-button');page.wait_for_function('()=>!!window.bytes')
    raw=base64.b64decode(page.evaluate('window.bytes'));doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
    skirted={doc['nodes'][c['target']['node']]['name'] for a in doc['animations'] for c in a['channels'] if 'Skirt' in doc['nodes'][c['target']['node']]['name']}
    assert skirted, [a.get('name') for a in doc['animations']]
    # Read the file back and compare the moving cape with the editor at its own keys.
    again=page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),{GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js'),v=window.testView;
      (await import('./js/cloth-bake.mjs')).playCloth(v,true);
      const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(window.bytes),c=>c.charCodeAt(0)).buffer,'');
      const capes=[];gltf.scene.traverse(m=>{if(m.name.startsWith('Cape')&&m.isMesh) capes.push(m);});
      const clip=gltf.animations.find(c=>c.name==='Timeline'),mixer=new T.AnimationMixer(gltf.scene);
      const action=mixer.clipAction(clip).setLoop(T.LoopOnce);action.clampWhenFinished=true;action.play();
      const worst=[];for(const k of [0,17,45,90,clip.duration*30|0]){const t=Math.fround(clip.duration*k/Math.round(clip.duration*30));mixer.setTime(t);gltf.scene.updateMatrixWorld(true);
        const got=[],q=new T.Vector3();for(const m of capes){const p=m.geometry.attributes.position,d=m.geometry.morphAttributes.position;for(let i=0;i<p.count;i++){q.fromBufferAttribute(p,i);m.morphTargetInfluences.forEach((w,n)=>{if(w) q.addScaledVector(new T.Vector3().fromBufferAttribute(d[n],i),w);});got.push(...q.applyMatrix4(m.matrixWorld).toArray());}}
        v.seekAnimation(t);worst.push(far(got,capeNow()));}
      return {worst,duration:clip.duration,targets:capes[0].geometry.morphAttributes.position.length,live:capeNow().length/3};}""")
    print('glb',len(raw),'bytes',[a['name'] for a in doc['animations']],again)
    assert max(again['worst'])<=1e-4, again
    # A second export uses the same bake; the live cape is still there afterwards.
    assert page.evaluate("()=>capeNow().length")==again['live']*3
    # What the first Play after an edit costs here: a replaced track makes the bake stale.
    stall=page.evaluate("""async()=>{const {playCloth}=await import('./js/cloth-bake.mjs'),v=window.testView,s=[...v.riggedMeshes.values()][0],[id,t]=s.tracks.entries().next().value;
      s.tracks.set(id,{...t});const from=performance.now();playCloth(v,true);return Math.round(performance.now()-from);}""")
    print('bake of the 6 s walk took',stall,'ms')
    assert not errs, errs
    b.close()
    print('PASS skirt turns',[round(t) for t in turns],'skirt bones in GLB',len(skirted))
