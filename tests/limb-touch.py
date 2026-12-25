"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import os
import shutil
from playwright.sync_api import expect, sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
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
    if os.environ.get('SCULTA_BEND_COMPARE_CHILD')=='1':
        page.on("dialog",lambda d:d.accept())
        page.evaluate("""async()=>{
          const {ScultaViewport}=await import('/js/viewport.mjs');
          const describe=ScultaViewport.prototype.describeRig;
          ScultaViewport.prototype.describeRig=function(...args){window.childView=this;return describe.apply(this,args);};
          const {createCharacter,rigCharacter,animateCharacter}=await import('/js/character-workflow.mjs');
          const {buildCharacterExport}=await import('/js/character-workflow-export.mjs');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const {root,clips}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({
            name:'ChildElbowQA',bodyType:'child',facialDetails:false,hair:{strands:2}
          }))));
          const glb=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:clips}));
          await onNativeImport('Child-Elbow-QA.glb','',btoa(Array.from(glb,v=>String.fromCharCode(v)).join('')));
        }""")
        page.tap('#run-button')
        scene.filter(has_text='Body').first.tap()
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')
        if not page.locator('#character').evaluate('e=>e.open'):page.tap('#character > summary')
        if not page.locator('#limb-panel').evaluate('e=>e.open'):page.tap('#limb-panel > summary')
        page.select_option('#limb-end','hand.L')
        page.select_option('#rig-bone','elbow.L')
        page.evaluate("""()=>{
          const mesh=childView.selectedObject,bone=mesh.skeleton.bones.find(b=>b.userData.scultaBoneId==='elbow.L');
          bone.rotation.z+=100*Math.PI/180;
        }""")
        page.tap('[data-joint=suggestVolume]')
        expect(page.locator('#limb-info')).to_contain_text('Suggested')
        assert page.evaluate('()=>!childView.selectedObject.userData.scultaVolume')
        page.fill('#limb-volume','100');page.fill('#limb-volume-spread','150')
        page.tap('[data-joint=previewVolume]')
        expect(page.locator('#limb-info')).to_contain_text('Compressed faces 2 → 1')
        assert page.evaluate('()=>!childView.selectedObject.userData.scultaVolume')
        page.tap('[data-joint=volume]')
        assert page.evaluate('()=>childView.selectedObject.userData.scultaVolume.spread')==1.5
        saved=export('scultaproject')
        page.evaluate("b=>window.onNativeImport('Child-Elbow-QA.scultaproject','',b)",saved)
        scene.filter(has_text='Body').first.tap()
        assert page.evaluate('()=>childView.selectedObject.userData.scultaVolume.spread')==1.5
        assert not errors,errors
        print('PASS child elbow correction compare 2 to 1, explicit apply and exact saved spread',flush=True)
        b.close();s.shutdown()
        raise SystemExit(0)
    page.tap('#base-studio summary')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    page.tap('#rig-auto')
    page.tap('#character summary')
    page.tap('#limb-panel summary')
    def act(a):
        page.tap('[data-joint='+a+']')
        print(a,page.inner_text('#limb-info'),flush=True)
    page.select_option('#limb-end','hand.L')
    page.select_option('#rig-bone','elbow.L')
    act('blend')
    act('undo')
    act('redo')
    wider=os.environ.get('SCULTA_BEND_SPREAD')=='1'
    if wider:page.fill('#limb-volume-spread','150')
    if os.environ.get('SCULTA_BEND_COMPARE')=='1':
        before=page.input_value('#animation-time')
        act('previewVolume')
        expect(page.locator('#limb-info')).to_contain_text('Compressed faces')
        expect(page.locator('#limb-info')).to_contain_text('preview only')
        assert page.input_value('#animation-time')==before
        before_preview=json.loads(base64.b64decode(export('scultaproject')))
        bytes_preview=base64.b64decode(before_preview['sceneSnapshot']['data'])
        manifest_preview=json.loads(bytes_preview[20:20+int.from_bytes(bytes_preview[12:16],'little')])
        assert not any('scultaVolume' in n.get('extras',{}) for n in manifest_preview['nodes'])
        print('PASS corrective compare leaves playhead and saved mesh unchanged',flush=True)
    act('volume')
    assert 'Volume follows' in page.inner_text('#limb-info')
    act('ik')
    act('keychain')
    page.fill('#animation-time','1')
    page.fill('#limb-pole-y','100')
    page.fill('#limb-pole-z','0')
    page.fill('#limb-target-x','70')
    assert 'reached' in page.inner_text('#limb-info'),page.inner_text('#limb-info')
    def angles():
        return [float(page.input_value('#rig-rotate-'+a)) for a in 'xyz']
    bent=angles()
    print('Angles',bent,flush=True)
    assert max(map(abs,bent))>30
    act('fk')
    assert angles()==bent
    act('ik')
    assert angles()==bent
    page.fill('#limb-twist-upper','14')
    page.locator('#limb-twist-upper').press('Tab')
    page.fill('#limb-twist-mid','35')
    page.locator('#limb-twist-mid').press('Tab')
    cdp=page.context.new_cdp_session(page)
    def drag_handle(kind,dx,dy,cancel=False):
        page.locator('#viewport-canvas').scroll_into_view_if_needed()
        marker=page.locator('#viewport-limb-'+kind)
        marker.wait_for(state='visible')
        box=marker.bounding_box()
        x,y=box['x']+box['width']/2,box['y']+box['height']/2
        assert page.evaluate('([x,y])=>document.elementFromPoint(x,y)?.id',[x,y])=='viewport-canvas',(kind,x,y)
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
        for step in range(1,6):
            cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+dx*step/5,'y':y+dy*step/5}]})
        cdp.send('Input.dispatchTouchEvent',{'type':'touchCancel' if cancel else 'touchEnd','touchPoints':[]})
    def values(kind):
        return [float(page.input_value('#limb-'+kind+'-'+a)) for a in 'xyz']
    for kind,dx,dy in [('target',-31,18),('pole',38,-16)]:
        before=values(kind)
        drag_handle(kind,dx,dy)
        assert max(abs(a-b) for a,b in zip(before,values(kind)))>2,kind
    before=angles(),values('target')
    drag_handle('target',-30,12,True)
    assert (angles(),values('target'))==before
    assert 'canceled' in page.inner_text('#limb-info')
    bent=angles()
    act('keychain')
    saved=export('scultaproject')
    if wider or os.environ.get('SCULTA_SWING_CORRECTIVE')=='1':
        project=json.loads(base64.b64decode(saved))
        snapshot=base64.b64decode(project['sceneSnapshot']['data'])
        manifest=json.loads(snapshot[20:20+int.from_bytes(snapshot[12:16],'little')])
        volume=next(n['extras']['scultaVolume'] for n in manifest['nodes'] if 'scultaVolume' in n.get('extras',{}))
        from math import hypot
        assert abs(hypot(*volume['axis'])-1)<1e-5,volume
        if wider:assert volume['spread']==1.5
        print('PASS corrective rest axis persists in the browser-saved project',flush=True)
    page.evaluate("b=>window.onNativeImport('limb.scultaproject','',b)",saved)
    scene.last.tap()
    page.select_option('#rig-bone','elbow.L')
    assert all(abs(x-y)<.01 for x,y in zip(bent,angles())),(bent,angles())
    if wider:
        assert page.input_value('#limb-volume-spread')=='150'
        print('PASS wider corrective persists across project reopening',flush=True)
    assert page.is_enabled('#limb-target-x')
    assert page.input_value('#limb-twist-upper')=='14'
    assert page.input_value('#limb-twist-mid')=='35'
    page.fill('#animation-time','0')
    assert max(map(abs,angles()))<.01,angles()
    page.fill('#animation-time','1')
    if os.environ.get('SCULTA_NATIVE_VOLUME_AUDIT')=='1':
        before=(page.input_value('#animation-time'),angles())
        page.tap('[data-joint=scan-rig]')
        expect(page.locator('#joint-scan-info')).to_contain_text('Authored bone keys and bend corrective')
        assert (page.input_value('#animation-time'),angles())==before
        print('PASS native rig audit samples the bend corrective without moving the live limb',flush=True)
    glb=base64.b64decode(export('glb'))
    Path('/tmp/Limb31.glb').write_bytes(glb)
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert doc['animations'] and doc['meshes'][0]['weights'][0]>.3
    assert any(c["target"]["path"]=="weights" for c in doc["animations"][0]["channels"])
    act('removeVolume')
    assert 'removed' in page.inner_text('#limb-info')
    if os.environ.get('SCULTA_POSE_REPORT')=='1':
        page.tap('[data-joint=inspect]')
        for label in ('stretched edges','collapsed faces','below rest floor'):
            expect(page.locator('#joint-info')).to_contain_text(label)
        print('PASS visible pose report separates stretch, collapse and rest-floor drift')
    # A genuine longer chain must solve through more than the last two segments.
    page.select_option('#limb-segments','4')
    expect(page.locator('#limb-chain')).to_contain_text('hand')
    assert page.locator('#limb-chain').inner_text().count('→') == 4
    act('ik')
    expect(page.locator('#limb-pole-y')).to_be_hidden()
    page.fill('#limb-cone','12')
    page.locator('#limb-cone').press('Tab')
    page.fill('#limb-target-y','85')
    expect(page.locator('#limb-info')).to_contain_text('Limited by reach or joint constraints')
    page.fill('#animation-time','1.4')
    act('keychain')
    expect(page.locator('#limb-info')).to_contain_text('5 bone rotations keyed')
    long_saved=export('scultaproject')
    page.once('dialog',lambda d:d.accept())
    page.evaluate("b=>window.onNativeImport('limb-chain.scultaproject','',b)",long_saved)
    expect(page.locator('#toast')).to_contain_text('Opened project')
    scene.last.tap()
    expect(page.locator('#limb-segments')).to_have_value('4')
    expect(page.locator('#limb-cone')).to_have_value('12')
    expect(page.locator('#limb-target-x')).to_be_enabled()
    if screenshot := os.environ.get('SCULTA_CHAIN_SCREENSHOT'):
        page.locator('#limb-panel').scroll_into_view_if_needed()
        page.screenshot(path=screenshot)
    assert not errors,errors
    print('PASS IK FK, target and pole touch drags and cancellation, twist persistence, corrective, blending, animation, project and GLB')
