"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import base64, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    def press(name):
        page.locator('#q-'+name).tap()
        page.locator('#q-'+name+':enabled').wait_for(state='attached')
        out=page.locator('#q-output').inner_text()
        print(name,out[:160],flush=True)
        return out
    page.locator('#preflight > summary').tap()
    page.locator('#quality > summary').tap()
    page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}")
    assert json.loads(press("pin"))["pinned"]["triangles"]==672
    first=json.loads(press('scan'))
    assert first['resident']['cpu']['geometry'] > 0 and first['resident']['scanMs']['history'] >= 0
    print('resident', first['resident'])
    print('cpuFrames', first['cpuFrames'])
    assert first['cpuFrames']['frames'] > 0 and 'submission' in first['cpuFrames']['meanMs']
    assert page.evaluate('()=>!__gap14.view().qualityFrameProbe')
    print('frameCost', first['frameCost']); assert first['frameCost']['rounds'] >= 3 and first['frameCost']['frameMs'] > 0
    # A known load: 200 textured spheres must raise the geometry share, and the picture must stay the same after measuring.
    live=page.evaluate('''async()=>{const T=await import('./vendor/three/build/three.module.js'),{frameCost}=await import('./js/frame-cost.mjs'),v=__gap14.view(),gl=v.renderer.getContext();
      const picture=()=>{v.studio.render();const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,p=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);return p};
      const light=await frameCost(v),group=new T.Group(),geometry=new T.SphereGeometry(1,64,48),image=new T.DataTexture(new Uint8Array(4*512*512).fill(200),512,512);image.needsUpdate=true;
      const material=new T.MeshStandardMaterial({map:image});for(let i=0;i<200;i++){const m=new T.Mesh(geometry,material);m.position.set(i%10-5,(i/10|0)%5-2,-(i/50|0));group.add(m)}
      const settle=async()=>{for(let i=0;i<9;i++){await new Promise(r=>requestAnimationFrame(r))}},differ=(x,y)=>{let d=0;for(let i=0;i<x.length;i++)if(x[i]!==y[i])d++;return d};
      v.modelRoot.add(group);await settle();const first=picture();await settle();const a=picture(),heavy=await frameCost(v);await settle();const b=picture();
      group.removeFromParent();geometry.dispose();material.dispose();image.dispose();return {light,heavy,unmeasured:differ(first,a),different:differ(a,b)}}''')
    print('known load', live); assert live['different']==0
    assert live['heavy']['frameMs'] > live['light']['frameMs'] and live['heavy']['ms']['geometry'] > .5*live['heavy']['frameMs'], live
    assert first['confidence']=='limited' and first['changes']==[]
    assert not first['blocked'],first
    assert first['delta']['vertices']==0 and 'Selected mesh' not in first['untested']
    page.locator('#q-profile').select_option('layered')
    layered=json.loads(press('scan'))
    assert layered['blocked'] and page.locator('#q-issues option').count() > 0
    expected=page.locator('#q-issues').input_value()
    press('locate')
    assert page.evaluate('()=>__gap14.view().selectedObject.uuid') == expected
    page.locator('#q-profile').select_option('general')
    def capture(label):
        if not folder:
            return
        folder.mkdir(parents=True,exist_ok=True)
        data=page.evaluate("""async()=>{
            const {captureReview,captureTurntable}=await import('./js/ai-inspect.mjs');
            const {bytesToBase64}=await import('./js/core.mjs');
            const h=__gap14,v=h.view(),m=v.selectedObject,g=m.geometry;
            const lights=[];v.scene.traverse(o=>{if(o.isLight)lights.push([o.type,o.color.getHex(),o.intensity,...o.position.toArray()])});
            const hash=async a=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),b=>b.toString(16).padStart(2,'0')).join('');
            return {positions:await hash(g.attributes.position.array),indices:await hash(g.index.array),
                lights,heap:performance.memory?.usedJSHeapSize,
                review:bytesToBase64((await captureReview(h,{size:128})).bytes),
                orbit:bytesToBase64((await captureTurntable(h,{size:128,count:8,fps:8})).bytes),
                glb:bytesToBase64(await h.context.export('glb')),fbx:bytesToBase64(await h.context.export('fbx'))};
        }""")
        for item in ['review','orbit','glb','fbx']:
            ext='png' if item in ('review','orbit') else item
            (folder/f'{label}-{item}.{ext}').write_bytes(base64.b64decode(data.pop(item)))
        data.update(browser=browser.version,viewport=[390,844],scale=2,renderer='SwiftShader',fps=8,frames=8)
        (folder/f'{label}.json').write_text(json.dumps(data,indent=2))
    if folder:
        folder.mkdir(parents=True,exist_ok=True)
        page.locator('#q-overview').evaluate("e=>e.scrollIntoView({block:'center'})")
        page.screenshot(path=str(folder/'dashboard.png'))
        (folder/'scan.json').write_text(json.dumps(first,indent=2))
        capture('baseline')
    page.locator('#quality summary', has_text='Delivery and recovery').tap()
    for name in ['glb','fbx']:
        result=json.loads(press(name))
        assert result['meshes']==[1,1] and result['transforms']=='preserved'
    page.evaluate("""async()=>{
        const T=await import('./vendor/three/build/three.module.js');
        for(const [name,z] of [['Lining',0],['Outer',-.04]]){
            const g=new T.BufferGeometry();
            g.setAttribute('position',new T.Float32BufferAttribute([0,0,z,1,0,0,0,1,0],3));
            g.setIndex([0,1,2]);g.computeVertexNormals();
            const m=new T.Mesh(g,new T.MeshStandardMaterial());m.name=name;__gap14.insertMesh(m);
        }
    }""")
    def z():
        return page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Outer').geometry.attributes.position.getZ(0)")
    old=z()
    capture('before')
    assert json.loads(press('scan'))['delta']['meshes']==2
    press('pin')
    page.locator('#quality details summary').first.tap()
    page.locator('#q-body').select_option(label='Lining')
    page.locator('#q-ids').fill('0')
    assert json.loads(press('fit'))['changed']==1
    press('cancel')
    assert z()==old
    press('fit')
    page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Lining').position.x+=.001")
    assert 'Stale' in press('apply') and z()==old
    page.evaluate("()=>__gap14.view().modelRoot.getObjectByName('Lining').position.x-=.001")
    press('fit')
    assert 'Applied' in press('apply')
    fitted=z()
    press('clear')
    capture('after')
    changes=json.loads(press('scan'))['changes']
    assert len(changes)==1 and changes[0]['name']=='Outer' and 'geometryFingerprint' in changes[0]['fields'],changes
    assert abs(fitted-.001)<1e-6
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert z()==old
    assert json.loads(press('scan'))['changes']==[]
    page.evaluate("()=>__gap14.view().stepHistory('redo')")
    assert z()==fitted
    assert json.loads(press('save'))['bytes']>0
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert 'restored' in press('restore')
    assert abs(z()-fitted)<1e-6
    # The scene is synthetic so a known wrong-side influence and exact history
    # can be checked independently of any production character's bind pose.
    page.evaluate("""async()=>{
      const T=await import('./vendor/three/build/three.module.js');
      const g=new T.BufferGeometry(),v=__gap14.view();
      g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.1,0,0,0,1,0,1,1,0],3));
      g.setIndex([0,1,2,1,3,2]);g.computeVertexNormals();
      g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Array(4).fill([0,1,2,3]).flat(),4));
      g.setAttribute('skinWeight',new T.Float32BufferAttribute([.25,.75,0,0,0,1,0,0,0,0,1,0,0,0,0,1],4));
      const sk=new T.SkinnedMesh(g,new T.MeshStandardMaterial());sk.name='Crossed';
      const bones=['Spine','RightUpperArm','LeftUpperArm','LeftForeArm','LeftHand','Neck','LeftUpperLeg','RightUpperLeg','LeftLowerLeg','RightLowerLeg'].map(name=>{
        const bone=new T.Bone();bone.name=name;sk.add(bone);return bone;
      });
      sk.bind(new T.Skeleton(bones));v.modelRoot.add(sk);v.selectObject(sk.uuid);
    }""")
    poses=json.loads(press('pose'))
    assert len(poses)==6 and all(x.get('samples') for x in poses)
    assert page.evaluate("()=>__gap14.view().selectedObject.skeleton.bones.every(b=>b.quaternion.w===1)")
    if folder:
        (folder/'poses.json').write_text(json.dumps(poses,indent=2))
    page.locator('#q-ids').fill('0')
    page.locator('#q-lock').fill('0')
    page.locator('#q-side').select_option('left')
    preview=json.loads(press('weight'))['examples'][0]
    assert preview['nearest']==1 and preview['regional']==2
    assert 'Applied' in press('apply')
    def weights():
        return page.evaluate("()=>Array.from(__gap14.view().selectedObject.geometry.attributes.skinWeight.array.slice(0,4))")
    assert weights()==[.25,0,.75,0]
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert weights()==[.25,.75,0,0]
    page.evaluate("()=>__gap14.view().stepHistory('redo')")
    assert weights()==[.25,0,.75,0]
    assert not errors,errors
    print(browser.version,first['scanMs'],first['frameIntervalMs'])
