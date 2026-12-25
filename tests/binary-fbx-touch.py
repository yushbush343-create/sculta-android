"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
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
    for axis in ['Y','Z']:
        data=page.evaluate("""async axis=>{
          const T=await import('./vendor/three/build/three.module.js');
          const {binaryFbx}=await import('./js/binary-fbx.mjs');
          const {bytesToBase64}=await import('./js/core.mjs');
          const g=new T.BufferGeometry();
          const attr=(key,data,width)=>g.setAttribute(key,new T.Float32BufferAttribute(data,width));
          attr('position',[-1,0,0,1,0,0,0,2,0],3);
          attr('uv',[0,0,1,0,.5,1],2);
          attr('skinIndex',[0,0,0,0,0,0,0,0,1,0,0,0],4);
          attr('skinWeight',[1,0,0,0,1,0,0,0,1,0,0,0],4);
          g.computeVertexNormals();
          const c=document.createElement('canvas');
          c.width=c.height=4;
          const ctx=c.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,4,4);
          const m=new T.SkinnedMesh(g,new T.MeshStandardMaterial({name:'Enamel',map:new T.CanvasTexture(c)}));
          m.name='Flag';
          const a=new T.Bone(),b=new T.Bone();
          a.name='Root';b.name='Tip';b.position.y=1;
          m.add(a);a.add(b);m.updateMatrixWorld(true);
          m.bind(new T.Skeleton([a,b]));
          const r=Math.SQRT1_2;
          const track=new T.QuaternionKeyframeTrack(b.uuid+'.quaternion',[0,1],[0,0,0,1,0,0,r,r]);
          return bytesToBase64(binaryFbx(m,[new T.AnimationClip('Bend',1,[track])],{axis}));
        }""",axis)
        Path('/tmp/Bend'+axis+'.fbx').write_bytes(base64.b64decode(data))
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.tap('#base-studio summary')
    page.fill('#base-head','119')
    page.fill('#base-legs','94')
    page.fill('#base-width','92')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    page.tap('#wardrobe summary')
    page.fill('#wear-hairColor','#26324d')
    page.fill('#wear-clothColor','#cd4c2e')
    page.fill('#wear-wind','70')
    page.tap('[data-wear=fit]')
    assert 'Cape' in page.inner_text('#wear-status')
    page.tap('#rig-auto')
    page.select_option('#rig-bone','head')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','1')
    page.fill('#rig-rotate-y','45')
    page.tap('#rig-apply-rotation')
    page.tap('#rig-keyframe')
    page.fill('#animation-time','0')
    page.select_option('#export-format','binaryfbx')
    print(page.inner_text('#export-report'),flush=True)
    page.select_option('#studio-clip','Timeline')
    page.fill('#fbx-name','Look')
    page.select_option('#fbx-axis','Z')
    page.fill('#fbx-scale','0.5')
    data=base64.b64decode(export('binaryfbx'))
    assert data.startswith(b'Kaydara FBX Binary') and b'Look\0\x01AnimStack' in data
    Path('/tmp/Rowan36.fbx').write_bytes(data)
    assert not errors,errors
    print('PASS')
