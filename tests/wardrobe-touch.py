"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import expect, sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.tap('#base-studio summary')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    page.tap('#wardrobe summary')
    def act(op):
        page.tap('[data-wear='+op+']')
        print(op,page.inner_text('#wear-status'),flush=True)
    def shot(name):
        c=page.locator('#viewport-canvas')
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(450)
        return c.screenshot(path='/tmp/wear34'+name+'.png')
    def document(blob):
        return json.loads(blob[20:20+int.from_bytes(blob[12:16],'little')])
    act('fit')
    assert 'Hair cards' in page.inner_text('#wear-status')
    expect(page.locator('#wear-contact')).to_contain_text('simplified proxy')
    page.tap('[data-view=front]')
    shot('front')
    page.fill('#wear-wind','90')
    page.select_option('#wear-hair','curves')
    page.select_option('#wear-fabric','leather')
    act('fit')
    page.tap('[data-view=iso]')
    before=shot('rest')
    act('preview')
    assert shot('wind')!=before
    act('preview')
    act('reset')
    page.tap('#rig-auto')
    act('preview')
    expect(page.locator('#wear-contact')).to_contain_text('posed mesh surface',timeout=4000)
    act('reset')
    page.select_option('#rig-bone','head')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','1')
    page.fill('#rig-rotate-y','30')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','0')
    page.tap('#animation-play')
    page.wait_for_timeout(3200)
    page.tap('#animation-stop')
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('cape.scultaproject','',b)",saved)
    scene.last.tap()
    assert page.input_value('#wear-hair')=='curves'
    assert page.input_value('#wear-wind')=='90'
    assert page.input_value('#wear-fabric')=='leather'
    assert scene.count()==1
    page.fill("#animation-time","0.5")
    glb=base64.b64decode(export('glb'))
    Path('/tmp/Wear34.glb').write_bytes(glb)
    doc=document(glb)
    print([m.get('name') for m in doc['nodes']],flush=True)
    assert len(doc['meshes'])==3
    # The clip makes the cloth leave baked, as morph targets. Half-way through it the head has turned 15 degrees: the hair's
    # pinned vertices turn with it, the cape's stay put.
    turned=page.evaluate("""async data=>{
      const T=await import('./vendor/three/build/three.module.js');
      const {GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js');
      const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer,'');
      const parts=[];let head;
      gltf.scene.traverse(m=>{if(m.isMesh&&/Cape|Swept/.test(m.name)) parts.push(m);if(m.isBone&&m.name==='head') head=m;});
      const mixer=new T.AnimationMixer(gltf.scene);for(const clip of gltf.animations) mixer.clipAction(clip).play();
      const at=t=>{mixer.setTime(t);gltf.scene.updateMatrixWorld(true);return parts.map(m=>{
        const p=m.geometry.attributes.position,d=m.geometry.morphAttributes.position;
        return Array.from({length:p.count},(_,i)=>{const v=new T.Vector3().fromBufferAttribute(p,i);
          m.morphTargetInfluences.forEach((w,n)=>{if(w) v.addScaledVector(new T.Vector3().fromBufferAttribute(d[n],i),w);});
          return v.applyMatrix4(m.matrixWorld);});});};
      const rest=at(0),pivot=new T.Vector3().setFromMatrixPosition(head.matrixWorld),now=at(.5),result={};
      parts.forEach((m,k)=>{
        // Pinned: the first four rings of each hair tube (15 rings of 6), the first row of the cape (17 across).
        const pinned=i=>/Swept/.test(m.name)?i%90<24:i<17;
        let far=0,angle=NaN;
        rest[k].forEach((v,i)=>{
          const a=v.clone().sub(pivot),b=now[k][i].clone().sub(pivot),out=Math.hypot(a.x,a.z);
          if(!pinned(i)||out<=far) return;
          far=out;const turn=Math.atan2(b.x,b.z)-Math.atan2(a.x,a.z);
          angle=Math.atan2(Math.sin(turn),Math.cos(turn))*180/Math.PI;
        });
        result[m.name]=angle;
      });
      return result;
    }""",base64.b64encode(glb).decode())
    assert abs(turned['Swept_curves']-15)<0.1 and abs(turned['Cape'])<0.1, turned
    assert 'componentOverlay' not in str(doc) and 'scultaWardrobe' not in str(doc)
    act('remove')
    assert len(document(base64.b64decode(export('glb')))['meshes'])==1
    assert not errors,errors
    print('PASS outfit fit, playback, rig, reload, export and removal')
