"""Exercise the original-character workflow in a phone-sized Chromium viewport."""
import base64
import json
import struct
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(16000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.wait_for_selector('.scene-item')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.fill('#original-seed','42')
        page.locator('#original-seed').press('Tab')
        page.tap('#original-undo')
        expect(page.locator('#original-seed')).to_have_value('1')
        page.tap('#original-redo')
        expect(page.locator('#original-seed')).to_have_value('42')
        page.select_option('#original-body', 'athletic')
        page.fill('#original-height', '1.8')
        if os.environ.get('SCULTA_HAND_THUMBS')=='1':
            page.locator('#original-thumbs').check()
        if os.environ.get('SCULTA_ANATOMY_GUIDE') == '1':
            page.tap('#original-proportions > summary')
            page.tap('#original-anatomy-guide > summary')
            figure = page.locator('#original-anatomy-diagram')
            expect(figure).to_be_visible(timeout=2000)
            expect(page.locator('#original-anatomy-status')).to_contain_text('1.80 m')
            expect(figure.locator('[data-guide="shoulder"]')).to_have_count(1)
            if os.environ.get('SCULTA_HEAD_GUIDE')=='1':
                head=page.locator('[data-body-proportion="head"]')
                expect(head).to_be_visible(timeout=2000)
                chin=figure.locator('[data-guide="chin"]')
                before=float(chin.get_attribute('y1'))
                head.fill('135')
                assert float(chin.get_attribute('y1'))>before
                page.tap('#original-reset')
                expect(head).to_have_value('94')
                assert float(chin.get_attribute('y1'))==before
                print('PASS live head size changes the guide and resets to the selected preset',flush=True)

            shoulder = figure.locator('[data-guide="shoulder"]').get_attribute('x2')
            page.locator('[data-body-proportion="shoulders"]').fill('125')
            assert float(figure.locator('[data-guide="shoulder"]').get_attribute('x2')) > float(shoulder)
            page.fill('#original-height', '')
            expect(figure).to_be_hidden()
            expect(page.locator('#original-anatomy-status')).to_contain_text('valid height')
            page.fill('#original-height', '1.8')
            page.tap('#original-reset')
            expect(figure).to_be_visible()
            if os.environ.get('SCULTA_GUIDE_SCREENSHOT'):
                expect(page.locator('#toast')).to_have_css('opacity', '0')
                page.locator('#original-anatomy-guide').screenshot(path=os.environ['SCULTA_GUIDE_SCREENSHOT'])
            page.tap('#original-proportions > summary')
            print('PASS live anatomy guide: width, height, invalid-input handling and reset',flush=True)
        # A cold skeleton preview must not publish editable pivots for old proportions.
        page.tap('#original-rig-preview > summary')
        def change_during_fit(route):
            page.select_option('#original-body','heavy')
            route.continue_()
        page.route('**/js/character-workflow.mjs',change_during_fit,times=1)
        page.tap('#original-show-rig')
        expect(page.locator('#original-show-rig')).to_be_enabled()
        expect(page.locator('#original-rig-diagram')).to_be_hidden(timeout=1500)
        expect(page.locator('#original-apply-joint')).to_be_disabled(timeout=1500)
        expect(page.locator('#original-rig-status')).to_contain_text('Settings changed')
        page.tap('#original-rig-preview > summary')
        page.select_option('#original-body', 'athletic')
        page.fill('#original-height', '1.8')
        page.tap('#original-proportions summary')
        shoulder = page.locator('[data-body-proportion="shoulders"]')
        arms = page.locator('[data-body-proportion="arms"]')
        expect(shoulder).to_have_value('112')
        shoulder.fill('120')
        page.tap('#original-reset')
        expect(shoulder).to_have_value('112')
        shoulder.fill('120')
        arms.fill('92')
        expect(shoulder.locator('xpath=following-sibling::output')).to_have_text('120%')
        page.tap('#original-appearance summary')
        page.select_option('#original-skin','deep')
        assert page.locator('#original-lighting-list li').count()==5
        page.tap('#original-appearance > summary')
        page.tap('#original-face > summary')
        page.locator('#original-face-controls summary').filter(has_text='Nose').tap()
        page.get_by_role('slider',name='Nose length').fill('50')
        page.tap('#original-face > summary')
        page.tap('#original-hair-panel > summary')
        page.select_option('#original-hair','')
        page.fill('#original-hair-length','15')
        page.fill('#original-hair-density','28')
        page.get_by_text('Brush hair guides',exact=True).tap()
        page.tap('#original-groom-show')
        canvas=page.locator('#original-groom-preview')
        expect(canvas).to_be_visible()
        canvas.scroll_into_view_if_needed()
        rect=canvas.bounding_box()
        def selected_handle():
            return canvas.evaluate('''c=>{
          const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
            const i=(y*c.width+x)*4;
            if(data[i]===255&&data[i+1]===193&&data[i+2]===104)return [x+3,y+3];
          }
        }''')
        touch=page.context.new_cdp_session(page)
        def move_guide():
            point=selected_handle()
            assert point
            x=rect['x']+point[0]*rect['width']/420
            y=rect['y']+point[1]*rect['height']/220
            for kind, points in [('touchStart',[{'x':x,'y':y}]),('touchMove',[{'x':x+14,'y':y+10}])]:
                touch.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        def release_guide():
            touch.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
        move_guide()
        release_guide()
        expect(page.locator('#original-groom-status')).to_contain_text('1 guide edit')
        # A second control can change view while a touch still holds a guide.
        move_guide()
        page.locator('#original-groom-view').evaluate("e=>{e.value='side';e.dispatchEvent(new Event('change'))}")
        release_guide()
        expect(page.locator('#original-groom-status')).to_contain_text('Drag canceled')
        expect(page.locator('#original-groom-status')).to_contain_text('1 guide edit')
        if screenshot:=os.getenv('SCULTA_GROOM_EDIT_SCREENSHOT'):
            canvas.locator('xpath=..').screenshot(path=screenshot)
        page.tap('#original-hair-panel > summary')

        page.tap('#original-rig-preview > summary')
        page.tap('#original-show-rig')
        expect(page.locator('#original-rig-status')).to_contain_text('17 joints')
        expect(page.locator('#original-rig-diagram')).to_be_visible()
        expect(page.locator('#original-rig-diagram circle')).to_have_count(17)
        page.select_option('#original-joint','hand.L')
        current_hand_x=float(page.locator('#original-joint-x').input_value())
        page.fill('#original-joint-x',str(round(current_hand_x-.02,4)))
        page.tap('#original-apply-joint')
        expect(page.locator('#original-rig-status')).to_contain_text('ready to bind')
        if screenshot:=os.getenv('SCULTA_RIG_SCREENSHOT'):
            page.locator('#original-rig-preview').screenshot(path=screenshot)
        confirmations = []

        def confirm(dialog):
            confirmations.append(dialog.message)
            if len(confirmations) == 1:
                dialog.dismiss()
            else:
                dialog.accept()

        page.on('dialog', confirm)
        page.tap('#original-create')
        page.wait_for_selector('#original-create:enabled')
        assert len(confirmations) == 1
        assert not any('OriginalCharacter' in item for item in page.locator('.scene-item').all_inner_texts())
        page.tap('#original-create')
        expect(page.locator('#imported-clip')).to_contain_text('wave', timeout=16000)
        assert len(confirmations) == 2
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES', timeout=3000)
        if screenshot:=os.environ.get('SCULTA_BODY_PROFILE_SCREENSHOT'):
            page.tap('[data-view=iso]')
            expect(page.locator('#toast')).to_have_css('opacity','0')
            page.locator('#viewport-canvas').screenshot(path=screenshot)

        page.tap('#character summary')
        page.select_option('#rig-bone','elbow.L')
        expect(page.locator('#joint-name')).to_have_value('elbow.L')
        if os.environ.get('SCULTA_CLIP_AUDIT')=='1':
            playhead=page.input_value('#animation-time')
            rotation=page.input_value('#rig-rotate-z')
            scan=page.locator('[data-joint=scan]')
            scan.tap()
            expect(page.locator('#joint-scan-info')).to_have_text(re.compile(r'\d+ of \d+ sampled poses.*Peak at.*no edits made'))
            expect(scan).to_have_text('Check imported clip')
            assert page.input_value('#animation-time')==playhead
            assert page.input_value('#rig-rotate-z')==rotation
            peak=float(re.search(r'Peak at ([0-9.]+) s',page.locator('#joint-scan-info').text_content())[1])
            old=.5 if abs(peak-.25)<.02 else .25
            page.locator('#animation-time').fill(str(old))
            page.locator('[data-joint=scan-peak]').tap()
            assert abs(float(page.input_value('#animation-time'))-peak)<.012
            expect(page.locator('#joint-info')).to_contain_text('stretched edges')
            page.locator('#animation-time').fill(playhead)
            print('PASS imported Wave audit leaves the playhead unchanged until jumping to its sampled pose',flush=True)
        if os.environ.get('SCULTA_CLIP_FLOOR_AUDIT')=='1':
            page.evaluate("""async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const describe=ScultaViewport.prototype.describeRig;
              ScultaViewport.prototype.describeRig=function(...args){
                if(this.selectedObject?.isSkinnedMesh){window.floorAuditView=this;ScultaViewport.prototype.describeRig=describe;}
                return describe.apply(this,args);
              };
            }""")
            page.select_option('#rig-bone','elbow.R')
            page.evaluate("""async()=>{
              const T=await import('/vendor/three/build/three.module.js');
              const view=floorAuditView,root=view.modelRoot,original=view.importedClip,originalTime=view.animationCurrentTime;
              const home=root.position.toArray(),down=[home[0],home[1]-.75,home[2]];
              const clip=new T.AnimationClip('QA root dip',1,[new T.VectorKeyframeTrack(root.uuid+'.position',
                [0,.4,1],[...home,...down,...home],T.InterpolateDiscrete)]);
              view.importedClips=[...view.importedClips,clip];
              view.selectImportedClip(view.importedClips.length-1);
              window.restoreFloorClip=()=>{
                view.selectImportedClip(original);view.importedMixer.uncacheClip(clip);
                view.importedClips=view.importedClips.filter(c=>c!==clip);view.seekAnimation(originalTime);
              };
            }""")
            page.fill('#animation-time','0.1')
            playhead=page.input_value('#animation-time')
            pose=page.evaluate('floorAuditView.modelRoot.position.toArray()')
            page.tap('[data-joint=scan]')
            expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 0.750 units at 0.400 s',timeout=5000)
            assert page.input_value('#animation-time')==playhead
            assert page.evaluate('floorAuditView.modelRoot.position.toArray()')==pose
            if os.environ.get('SCULTA_CLIP_STALE_WORLD')=='1':
                page.evaluate("""() => {
                  const root=floorAuditView.modelRoot,status=document.querySelector('#joint-scan-info');
                  const before=root.rotation.z;
                  const observer=new MutationObserver(()=>{
                    if(!status.textContent.startsWith('Checking'))return;
                    observer.disconnect();
                    root.rotation.z+=.25;
                    window.restoreScanRotation=()=>root.rotation.z=before;
                  });
                  observer.observe(status,{childList:true});
                }""")
                page.tap('[data-joint=scan]')
                expect(page.locator('#joint-scan-info')).to_contain_text('Clip check canceled: the rig changed.')
                expect(page.locator('[data-joint=scan-floor]')).to_be_hidden()
                expect(page.locator('[data-joint=scan-peak]')).to_be_hidden()
                assert page.input_value('#animation-time')==playhead
                page.evaluate('restoreScanRotation()')
                page.tap('[data-joint=scan]')
                expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 0.750 units at 0.400 s')
                print('PASS a world transform edit cancels the scan and the fresh scan succeeds',flush=True)
            if os.environ.get('SCULTA_CLIP_FLOOR_PARENT')=='1':
                page.evaluate("""async()=>{
                    const T=await import('/vendor/three/build/three.module.js');
                    const root=floorAuditView.modelRoot,previous=root.parent,group=new T.Group();
                    previous.add(group);group.add(root);group.scale.y=2;
                    window.restoreFloorParent=()=>{previous.add(root);group.removeFromParent();};
                    window.floorAuditParent=group;
                }""")
                page.tap('[data-joint=scan]')
                expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 1.500 units at 0.400 s')
                assert page.input_value('#animation-time')==playhead
                page.evaluate('floorAuditParent.rotation.z=Math.PI/2')
                page.tap('[data-joint=scan]')
                expect(page.locator('#joint-scan-info')).to_contain_text('no edits made.')
                expect(page.locator('[data-joint=scan-floor]')).to_be_hidden()
                page.evaluate('restoreFloorParent()')
                page.tap('[data-joint=scan]')
                expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 0.750 units at 0.400 s')
                print('PASS nested parent scale and rotation change the world-space floor reading',flush=True)
            if os.environ.get('SCULTA_CLIP_ROOT_SAVE')=='1':
                page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.rootDipSaved=bytes;}}")
                page.select_option('#export-format','scultaproject')
                page.tap('#export-button')
                page.wait_for_function('()=>window.rootDipSaved')
                root_dip_project=page.evaluate('window.rootDipSaved')
                scene=json.loads(base64.b64decode(root_dip_project))['sceneSnapshot']
                snapshot=base64.b64decode(scene['data'])
                length=struct.unpack_from('<I',snapshot,12)[0]
                doc=json.loads(snapshot[20:20+length])
                dip=next(clip for clip in doc['animations'] if clip['name']=='QA root dip')
                assert len(dip['channels'])==1,'Save must preserve animation bound to the top-level group'
            if os.environ.get('SCULTA_CLIP_FLOOR_JUMP')=='1':
                low=page.locator('[data-joint=scan-floor]')
                assert low.count()==1,'Expose a jump to the lowest sampled point.'
                expect(low).to_be_visible()
                low.tap()
                assert abs(float(page.input_value('#animation-time'))-.4)<.012
                observed=page.evaluate('floorAuditView.modelRoot.position.y')
                assert abs((pose[1]-observed)-.75)<1e-5
                expect(page.locator('#joint-info')).to_contain_text('stretched edges')
            if os.environ.get('SCULTA_COMBINED_OBJECT_AUDIT')=='1':
                page.evaluate('''async()=>{
                  const {createAnimationTrack}=await import('/js/animation-core.mjs');
                  const view=floorAuditView,root=view.modelRoot;
                  view.seekAnimation(0);
                  const position=root.position.toArray(),quaternion=root.quaternion.toArray(),scale=root.scale.toArray();
                  const existingId=root.userData.scultaAnimationId,id=view.animationObjectId(root,true);
                  const previous=view.animationTracks.get(id);
                  const key=(time,y)=>({time,transform:{position:[position[0],y,position[2]],quaternion,scale}});
                  view.animationTracks.set(id,createAnimationTrack(id,[key(0,position[1]),key(.45,position[1]-.5),key(1,position[1])],true));
                  view.seekAnimation(.1);
                  window.restoreObjectAudit=()=>{
                    if(previous)view.animationTracks.set(id,previous);else view.animationTracks.delete(id);
                    if(!existingId)delete root.userData.scultaAnimationId;
                    view.seekAnimation(0);
                  };
                }''')
                before=page.input_value('#animation-time')
                page.tap('[data-joint=scan-combined]')
                expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 0.500 units at 0.450 s',timeout=5000)
                expect(page.locator('#joint-scan-info')).to_contain_text('object keys')
                assert page.input_value('#animation-time')==before
                page.tap('[data-joint=scan-floor]')
                assert abs(float(page.input_value('#animation-time'))-.45)<.012
                assert abs((pose[1]-page.evaluate('floorAuditView.modelRoot.position.y'))-.5)<1e-5
                page.evaluate('restoreObjectAudit()')
                print('PASS combined scan matches editable object keys overriding imported root motion',flush=True)
            if os.environ.get('SCULTA_COMBINED_FACE_AUDIT')=='1':
                page.evaluate('''async()=>{
                  const T=await import('/vendor/three/build/three.module.js');
                  const {faces}=await import('/js/morph.mjs');
                  const view=floorAuditView,mesh=view.selectedObject,g=mesh.geometry,prior=faces.get(mesh);
                  const previous=g.morphAttributes.position,relative=g.morphTargetsRelative;
                  const influences=mesh.morphTargetInfluences,dictionary=mesh.morphTargetDictionary;
                  const delta=new Float32Array(g.attributes.position.count*3);delta[0]=3;
                  const shape=new T.BufferAttribute(delta,3);shape.name='Audit cheek';
                  g.morphTargetsRelative=true;
                  g.morphAttributes.position=[...(previous??[]),shape];
                  mesh.updateMorphTargets();
                  const n=mesh.morphTargetInfluences.length,rest=Array(n).fill(0),peak=rest.slice();
                  peak[n-1]=1;
                  faces.set(mesh,{...prior,active:0,clips:[{name:'QA face step',step:true,
                    keyframes:[{time:0,values:rest},{time:.36,values:peak},{time:1,values:rest}]}]});
                  view.seekAnimation(.1);
                  window.restoreFaceAudit=()=>{
                    if(previous)g.morphAttributes.position=previous;else delete g.morphAttributes.position;
                    g.morphTargetsRelative=relative;mesh.morphTargetInfluences=influences;mesh.morphTargetDictionary=dictionary;
                    if(prior)faces.set(mesh,prior);else faces.delete(mesh);
                    view.seekAnimation(0);
                  };
                }''')
                state=page.evaluate('floorAuditView.selectedObject.morphTargetInfluences.slice()')
                before=page.input_value('#animation-time')
                page.tap('[data-joint=scan-combined]')
                expect(page.locator('#joint-scan-info')).to_contain_text('facial keys',timeout=5000)
                expect(page.locator('#joint-scan-info')).to_contain_text('Peak at 0.360 s')
                assert page.input_value('#animation-time')==before
                assert page.evaluate('floorAuditView.selectedObject.morphTargetInfluences.slice()')==state
                page.evaluate('restoreFaceAudit()')
                print('PASS combined scan samples the authored facial pose on its shadow rig',flush=True)
            page.evaluate('restoreFloorClip()')
            page.select_option('#rig-bone','elbow.L')
            if os.environ.get('SCULTA_CLIP_FLOOR_JUMP')=='1':
                expect(low).to_be_hidden()
                print('PASS explicit low-point jump seeks the exact sample and disappears when switching clips',flush=True)
            print('PASS live clip check reports world-space descent without moving the rig or playhead',flush=True)
        if os.environ.get('SCULTA_NATIVE_RIG_AUDIT')=='1':
            page.evaluate("""async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const {createAnimationTrack}=await import('/js/animation-core.mjs');
              const describe=ScultaViewport.prototype.describeRig;
              ScultaViewport.prototype.describeRig=function(...args){
                const s=this.riggedMeshes.get(this.selectedObject);
                if(s?.bones.has('elbow.L')){
                  ScultaViewport.prototype.describeRig=describe;
                  const bone=s.bones.get('elbow.L'),track=s.tracks.get('elbow.L');
                  const position=bone.position.toArray(),quaternion=bone.quaternion.toArray(),scale=bone.scale.toArray();
                  const key=(time,x)=>({time,transform:{position:[position[0]+x,position[1],position[2]],quaternion,scale}});
                  s.tracks.set('elbow.L',createAnimationTrack('elbow.L',[key(0,0),key(.4,1.6),key(.8,0)],true));
                  window.restoreAuditRig=()=>{
                    if(track)s.tracks.set('elbow.L',track);else s.tracks.delete('elbow.L');
                    bone.position.fromArray(position);bone.quaternion.fromArray(quaternion);bone.scale.fromArray(scale);
                    this.seekAnimation(0);
                  };
                }
                return describe.apply(this,args);
              };
            }""")
            page.select_option('#rig-bone','hand.L')
            page.select_option('#rig-bone','elbow.L')
            playhead=page.input_value('#animation-time')
            scan=page.locator('[data-joint=scan-rig]')
            scan.tap()
            expect(page.locator('#joint-scan-info')).to_have_text(re.compile(r'Peak at 0\.400 s: [1-9]\d* stretched.*Authored bone keys only'))
            assert page.input_value('#animation-time')==playhead
            page.tap('[data-joint=scan-peak]')
            assert abs(float(page.input_value('#animation-time'))-.4)<.012
            expect(page.locator('#joint-info')).to_have_text(re.compile(r'[1-9]\d* stretched edges'))
            if os.environ.get('SCULTA_COMBINED_RIG_AUDIT')=='1':
                page.tap('[data-joint=scan-combined]')
                expect(page.locator('#joint-scan-info')).to_have_text(re.compile(r'Peak at [0-9.]+ s: [1-9]\d* stretched.*Imported and authored rig motion'))
                assert abs(float(page.input_value('#animation-time'))-.4)<.012
                print('PASS combined rig audit includes both clip and editor motion without moving the playhead',flush=True)
            page.evaluate('()=>restoreAuditRig()')
            print('PASS authored rig key audit finds the exact off-grid pose and inspects it after explicit seek',flush=True)
        if os.environ.get('SCULTA_POSE_MARKS')=='1':
            await_capture = """async () => {
                const {ScultaViewport}=await import('/js/viewport.mjs');
                const describe=ScultaViewport.prototype.describeRig;
                ScultaViewport.prototype.describeRig=function(...args){
                    const elbow=this.selectedObject?.skeleton?.bones.find(b=>b.userData.scultaBoneId==='elbow.L'||b.name==='elbow.L');
                    if(elbow){
                        window.scultaTestElbow=elbow;
                        ScultaViewport.prototype.describeRig=describe;
                    }
                    return describe.apply(this,args);
                };
            }"""
            page.evaluate(await_capture)
            page.select_option('#rig-bone','elbow.R')
            page.select_option('#rig-bone','elbow.L')
            page.tap('[data-joint=inspect]')
            expect(page.locator('#joint-info')).to_contain_text('marked vertices')
            page.evaluate("""() => {
                const b=window.scultaTestElbow;
                if(!b)throw Error('No elbow sampled');
                window.scultaTestElbowX=b.position.x;
                b.position.x+=1.5;
            }""")
            page.tap('[data-joint=inspect]')
            expect(page.locator('#joint-info')).to_have_text(re.compile(r'[1-9]\d* stretched edges.*[1-9]\d* marked vertices'))
            if screenshot:=os.environ.get('SCULTA_POSE_MARKS_SCREENSHOT'):
                page.locator('#viewport-canvas').screenshot(path=screenshot)
            page.evaluate('() => window.scultaTestElbow.position.x=window.scultaTestElbowX')
            expect(page.locator('#joint-info')).to_contain_text('refresh the markers')
            page.tap('[data-joint=inspect]')
            expect(page.locator('#joint-info')).to_contain_text('0 stretched edges')
            print('PASS real posed-skin strain markers and stale-overlay invalidation',flush=True)
        page.select_option('#rig-bone','hand.L')
        hand_offset=float(page.locator('#joint-x').input_value())
        page.select_option('#rig-bone','hand.R')
        opposite_offset=float(page.locator('#joint-x').input_value())
        assert abs(hand_offset+opposite_offset)<.001
        page.tap('#limb-panel summary')
        page.select_option('#limb-end','hand.L')
        page.tap('[data-joint=ik]')
        expect(page.locator('#limb-info')).to_contain_text('IK matched')
        page.tap('[data-joint=fk]')
        expect(page.locator('#limb-info')).to_contain_text('FK')
        page.select_option('#rig-bone','elbow.L')
        page.fill('#rig-rotate-z','-32')
        page.tap('#rig-apply-rotation')
        page.tap('[data-joint=paint]')
        expect(page.locator('#joint-info')).to_contain_text('blue = zero')
        if screenshot:=os.getenv('SCULTA_WEIGHT_SCREENSHOT'):
            page.locator('#viewport-canvas').screenshot(path=screenshot)
        page.select_option('#joint-mode','replace')
        page.fill('#joint-strength','0')
        expect(page.locator('#joint-strength')).to_have_value('0')
        page.select_option('#rig-bone','hips')
        page.fill('#joint-radius','50')
        page.tap('[data-view=front]')
        painted=page.locator('#viewport-canvas')
        painted.scroll_into_view_if_needed()
        bounds=painted.bounding_box()
        painted.tap(position={'x':bounds['width']*.5,'y':bounds['height']*.48})
        expect(page.locator('#joint-info')).to_contain_text('vertices in brush')
        page.tap('[data-joint=undo]')
        page.tap('[data-joint=paint]')
        page.evaluate("""async()=>{
          const {ScultaViewport}=await import('/js/viewport.mjs');
          const describe=ScultaViewport.prototype.describeRig;
          ScultaViewport.prototype.describeRig=function(...args){
            window.wardrobeView=this;ScultaViewport.prototype.describeRig=describe;
            return describe.apply(this,args);
          };
        }""")
        page.select_option('#rig-bone','hand.R')
        page.select_option('#rig-bone','elbow.L')
        assert abs(float(page.input_value('#rig-rotate-z')) + 32) < .01, 'Leaving weight paint lost the unkeyed elbow pose'
        page.tap('#character summary')
        page.tap('#wardrobe summary')
        page.select_option('#wear-hair','none')
        page.locator('#wear-cape').check()
        # A local autosave exports the scene for a moment; a tap during it must wait, not fail.
        page.evaluate('window.wardrobeView.savingWardrobe=true')
        page.tap('[data-wear=fit]')
        page.wait_for_timeout(300)
        page.evaluate('window.wardrobeView.savingWardrobe=false')
        expect(page.locator('#wear-status')).to_contain_text('Cape')
        page.tap('[data-wear=preview]')
        expect(page.locator('[data-wear=preview]')).to_have_text('Pause preview')
        expect(page.locator('#wear-contact')).to_contain_text('posed mesh surface')
        if screenshot:=os.getenv('SCULTA_AUDIT_SCREENSHOT'):
            page.locator('#viewport-canvas').scroll_into_view_if_needed()
            page.screenshot(path=screenshot)
        page.tap('[data-wear=remove]')
        expect(page.locator('#wear-status')).to_have_text('Outfit removed.')
        page.tap('#wardrobe summary')
        assert page.locator('#animation-play').is_enabled()
        page.tap('#animation-play')
        expect(page.locator('#animation-status')).to_have_text('PLAYING')
        page.tap('#animation-stop')
        page.evaluate("window.NativeBridge={saveExport:(name,type,bytes)=>{window.saved=bytes;}}")

        def export(fmt):
            page.evaluate('window.saved=null')
            page.select_option('#export-format', fmt)
            page.tap('#export-button')
            for _ in range(100):
                if data := page.evaluate('window.saved'):
                    return data
                page.wait_for_timeout(100)
            raise AssertionError(page.locator('#toast').inner_text())

        # Export must leave the temporary rest pose before serializing joints.
        page.tap('#character summary')
        page.select_option('#rig-bone','knee.L')
        page.fill('#rig-rotate-x','23')
        page.tap('#rig-apply-rotation')
        page.tap('[data-joint=paint]')
        glb = base64.b64decode(export('glb'))
        expect(page.locator('[data-joint=paint]')).to_have_text('Paint weights')
        header_size = struct.unpack_from('<I', glb, 12)[0]
        doc = json.loads(glb[20:20 + header_size])
        knee=next(n for n in doc['nodes'] if n.get('extras',{}).get('scultaBoneId')=='knee.L')
        from math import radians, sin
        assert abs(knee['rotation'][0]-sin(radians(23/2))) < 1e-6,knee
        page.tap('#character summary')
        body_node = next(n for n in doc['nodes'] if n.get('name') == 'Body')
        hair_node=next(n for n in doc['nodes'] if n.get('name')=='Hair')
        hair=doc['meshes'][hair_node['mesh']]['primitives'][0]
        assert 'TEXCOORD_0' in hair['attributes']
        assert 'COLOR_0' in hair['attributes']
        assert {'Eyes','Lashes','Teeth'}<={n.get('name') for n in doc['nodes']}
        pos = doc['accessors'][doc['meshes'][body_node['mesh']]['primitives'][0]['attributes']['POSITION']]
        assert abs(pos['max'][1] - 1.8) < .001 and abs(pos['min'][1]) < .001, pos
        assert abs(pos['max'][0] + pos['min'][0]) < .002 and 1.6 < pos['max'][0] - pos['min'][0] < 2, pos
        if os.environ.get('SCULTA_HAND_THUMBS')=='1':
            view=doc['bufferViews'][pos['bufferView']]
            offset=28+header_size+view.get('byteOffset',0)+pos.get('byteOffset',0)
            points=struct.unpack_from('<'+'f'*(pos['count']*3),glb,offset)
            for side in (-1,1):
                tip=pos['max'][0] if side>0 else -pos['min'][0]
                assert sum(side*points[i]>tip-.077*1.8 and abs(points[i+2])>.032*1.8 for i in range(0,len(points),3))>=10

        saved = export('scultaproject')
        page.evaluate("async bytes => window.onNativeImport('Original.scultaproject','',bytes)", saved)
        expect(page.locator('#toast')).to_contain_text('Opened project', timeout=16000)
        assert 'wave' in page.locator('#imported-clip').inner_text()
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES', timeout=3000)
        if not page.locator('#original-character').evaluate('e=>e.open'):page.tap('#original-character summary')
        page.fill('#original-seed','99')
        page.tap('#original-recall')
        expect(page.locator('#original-seed')).to_have_value('42')
        expect(page.locator('#original-hair-density')).to_have_value('28')
        page.tap('#original-undo')
        expect(page.locator('#original-seed')).to_have_value('99')
        page.tap('#original-redo')
        expect(page.locator('#original-seed')).to_have_value('42')
        print('PASS versioned body settings and undo after project reopen',flush=True)
        page.tap('#character summary')
        page.select_option('#rig-bone','hand.L')
        assert abs(float(page.locator('#joint-x').input_value())-hand_offset)<.00001
        page.tap('#character summary')
        fbx = base64.b64decode(export('binaryfbx'))
        assert fbx.startswith(b'Kaydara FBX Binary')
        assert b'wave\0\x01AnimStack' in fbx
        assert b'Skin\0\x01Deformer' in fbx
        # Exercise a real native transform curve after the FBX check for the imported wave.
        page.fill('#animation-time','0')
        page.tap('#animation-keyframe')
        page.fill('#animation-time','1')
        page.tap('#animation-keyframe')
        # Track options should be present in the same event turn as disclosure activation.
        assert page.locator('#motion-panel > summary').evaluate('''summary=>{
            summary.click();
            return [...document.querySelectorAll('#motion-track option')].some(o=>o.textContent==='Body.position');
        }'''), 'The expanded dope sheet initially exposed no Body.position track'
        body_track=page.locator('#motion-track option', has_text='Body.position')
        expect(body_track).to_have_count(1)
        page.select_option('#motion-track',label='Body.position')
        page.select_option('#motion-key','1')
        page.fill('#motion-value','0.4')
        page.tap('[data-motion=apply]')
        page.select_option('#motion-key','0')
        page.fill('#motion-ease-0','0.75')
        page.tap('[data-motion=ease]')
        expect(page.locator('#motion-status')).to_contain_text('Bézier curve applied')
        curved=export('scultaproject')
        if file:=os.getenv('SCULTA_CHARACTER_PROJECT'):
            Path(file).write_bytes(base64.b64decode(curved))
        payload=json.loads(base64.b64decode(curved))
        assert payload['animationTracks'][0]['keyframes'][0]['ease'][0]==.75
        page.evaluate("async bytes => window.onNativeImport('Curved.scultaproject','',bytes)",curved)
        expect(page.locator('#toast')).to_contain_text('Opened project')
        glb=base64.b64decode(export('glb'))
        header_size=struct.unpack_from('<I',glb,12)[0]
        doc=json.loads(glb[20:20+header_size])
        if os.environ.get('SCULTA_CONTINUOUS_BODY') == '1':
            body=next(n for n in doc['nodes'] if n.get('name')=='Body')
            primitive=doc['meshes'][body['mesh']]['primitives'][0]
            def getter(index,fmt,width):
                acc=doc['accessors'][index]
                view=doc['bufferViews'][acc['bufferView']]
                offset=28+header_size+view.get('byteOffset',0)+acc.get('byteOffset',0)
                fmt=fmt or {5123:'H',5125:'I'}[acc['componentType']]
                return struct.unpack_from('<'+fmt*(acc['count']*width),glb,offset)
            xyz=getter(primitive['attributes']['POSITION'],'f',3)
            idx=getter(primitive['indices'],None,1)
            incidence={}
            for a,b,c in zip(idx[::3],idx[1::3],idx[2::3]):
                for u,v in [(a,b),(b,c),(c,a)]:
                    key=tuple(sorted((u,v)))
                    incidence[key]=incidence.get(key,0)+1
            # Inputs were 1.8 m, athletic legs (101%), shoulders 120% and arms 92%.
            height=1.8
            waist=height*(.625+(.01*.08*.9))
            knee=height*(.28+(.01*.08*.5))
            elbow=height*(.115*1.2+.44*.92*.52)
            rings=[(1,waist),(1,knee),(0,elbow),(0,-elbow)]
            if os.environ.get('SCULTA_NECK_TRANSITION')=='1':
                shoulder=height*(.8125+(.01*.08*.9))
                rings.append((1,shoulder))
            if os.environ.get('SCULTA_CONNECTED_FEET')=='1':
                rings.append((1,height*.04))
                soles=[0,0]
                for a,b,c in zip(idx[::3],idx[1::3],idx[2::3]):
                    if all(abs(xyz[3*v+1])<1e-6 for v in (a,b,c)):
                        soles[int(xyz[3*a]>0)]+=1
                assert soles==[10,10],soles
                assert min(xyz[1::3])>=-1e-7
            for axis,where in rings:
                ring=[n for (a,b),n in incidence.items() if abs(xyz[3*a+axis]-where)<1e-6 and abs(xyz[3*b+axis]-where)<1e-6]
                assert len(ring)>=12 and all(n==2 for n in ring),(axis,where,ring)
            if os.environ.get('SCULTA_CONNECTED_JAW')=='1':
                chin=page.evaluate('''async()=>{
                  const {anatomyLandmarks,proportionControls}=await import('/js/anatomy.mjs');
                  return anatomyLandmarks(proportionControls('athletic',{height:100,shoulders:120,arms:92}),1.8).chin[1];
                }''')
                shared={}
                # A genuine jaw rim edge has incident triangle tips above and below the chin plane.
                for a,b,c in zip(idx[::3],idx[1::3],idx[2::3]):
                    for u,v,w in ((a,b,c),(b,c,a),(c,a,b)):
                        if abs(xyz[3*u+1]-chin)<1e-6 and abs(xyz[3*v+1]-chin)<1e-6:
                            shared.setdefault(tuple(sorted((u,v))),[]).append(xyz[3*w+1])
                assert len(shared)==32 and all(len(heights)==2 and min(heights)<chin<max(heights)
                                               for heights in shared.values()), (chin,len(shared))
                print('PASS all 32 jaw rim edges connect the visible head to skin below',flush=True)
            if os.environ.get('SCULTA_CONNECTED_PELVIS')=='1':
                neighbors={}
                for a,b,c in zip(idx[::3],idx[1::3],idx[2::3]):
                    for u,v in ((a,b),(b,c),(c,a)):
                        neighbors.setdefault(u,set()).add(v)
                        neighbors.setdefault(v,set()).add(u)
                root=max(neighbors,key=lambda v:xyz[3*v+1])
                visited={root}
                stack=[root]
                while stack:
                    for neighbor in neighbors[stack.pop()]-visited:
                        visited.add(neighbor)
                        stack.append(neighbor)
                assert all(any(abs(xyz[3*v+1])<1e-6 and xyz[3*v]*sign>0 for v in visited) for sign in [-1,1])
                print('PASS both soles are part of the same reopened skin as the head',flush=True)
                if os.environ.get('SCULTA_CONNECTED_SHOULDERS')=='1':
                    assert max(neighbors,key=lambda v:xyz[3*v]) in visited
                    assert min(neighbors,key=lambda v:xyz[3*v]) in visited
                    print('PASS both hands are part of the same reopened skin as the head and soles',flush=True)
            print('PASS body stations use shared edges in the reopened editor GLB',flush=True)
        timeline=next(a for a in doc['animations'] if a['name']=='Timeline')
        sampler=timeline['samplers'][next(c for c in timeline['channels'] if c['target']['path']=='translation')['sampler']]
        def values(key,width):
            acc=doc['accessors'][sampler[key]]
            view=doc['bufferViews'][acc['bufferView']]
            offset=28+header_size+view.get('byteOffset',0)+acc.get('byteOffset',0)
            return struct.unpack_from('<'+'f'*(acc['count']*width),glb,offset)
        times=values('input',1)
        xpos=values('output',3)[::3]
        position=xpos[min(range(len(times)),key=lambda i:abs(times[i]-.5))]
        assert 0<position<.15,position
        page.tap('#motion-panel > summary')
        page.tap('#facial > summary')
        page.tap('#acting > summary')
        expect(page.locator('#acting-status')).to_contain_text('Landmarks available')
        page.tap('#acting-fit')
        expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
        page.tap('#facial > summary')

        page.tap('#run-button')
        expect(page.locator('#toast')).to_contain_text('GLB',timeout=12000)
        page.locator('.scene-item').filter(has_text='Body').first.tap()
        expect(page.locator('#rigging-status')).to_contain_text('55 BONES', timeout=10000)
        assert not errors, errors
        if os.environ.get('SCULTA_HAND_THUMBS')=='1':
            print('PASS modeled thumbs survive the original-character workflow, project reopen and animated FBX',flush=True)
        if file := os.environ.get('SCULTA_TEST_FBX'):
            Path(file).write_bytes(fbx)
        if os.environ.get('SCULTA_CLIP_FLOOR_AUDIT')=='1' and os.environ.get('SCULTA_CLIP_ROOT_SAVE')=='1':
            page.evaluate("async bytes=>window.onNativeImport('Root-Clip.scultaproject','',bytes)",root_dip_project)
            expect(page.locator('#toast')).to_contain_text('Opened project')
            assert 'QA root dip' in page.locator('#imported-clip option[value="1"]').inner_text()
            page.select_option('#imported-clip',value='1')
            if not page.locator('#character').evaluate('(panel)=>panel.open'):
                page.tap('#character summary')
            page.tap('[data-joint=scan]')
            expect(page.locator('#joint-scan-info')).to_contain_text('Lowest point dropped 0.750 units at 0.400 s')
            print('PASS project preserves top-level animation and its exact sampled drop',flush=True)
        if os.environ.get('SCULTA_CLIP_FLOOR_AUDIT')=='1' and os.environ.get('SCULTA_PROJECT_HIDDEN')=='1':
            if os.environ.get('SCULTA_VISIBLE_BOUNDS')=='1':
                page.tap('[data-view=fit]')
                bounds_before=page.evaluate('floorAuditView.controls.target.toArray()')
            page.evaluate('''async()=>{
                const T=await import('/vendor/three/build/three.module.js');
                const root=floorAuditView.modelRoot,group=new T.Group(),m=new T.Mesh(new T.BoxGeometry());
                group.name='QA-Hidden-Source';
                group.position.set(1000,-100,0);
                m.name='QA-Source-Mesh';
                group.add(m);
                root.add(group);
                group.visible=false;
            }''')
            if os.environ.get('SCULTA_VISIBLE_BOUNDS')=='1':
                page.tap('[data-view=fit]')
                current=page.evaluate('floorAuditView.controls.target.toArray()')
                assert all(abs(a-b)<1e-6 for a,b in zip(bounds_before,current)),(bounds_before,current)
                assert page.evaluate('floorAuditView.studio.floor.position.y')>-.5
                print('PASS Fit and studio floor disregard a far hidden reference',flush=True)
            def decode_glb(raw):
                n=struct.unpack_from('<I',raw,12)[0]
                return json.loads(raw[20:20+n])
            payload=export('scultaproject')
            doc=decode_glb(base64.b64decode(json.loads(base64.b64decode(payload))['sceneSnapshot']['data']))
            hidden=next(n for n in doc['nodes'] if n.get('name')=='QA-Hidden-Source')
            assert hidden['extras']['scultaHidden'] is True
            assert any(n.get('name')=='QA-Source-Mesh' for n in doc['nodes'])
            page.evaluate("async bytes => window.onNativeImport('Hidden.scultaproject','',bytes)",payload)
            expect(page.locator('#toast')).to_contain_text('Opened project')
            assert page.evaluate('floorAuditView.modelRoot.getObjectByName("QA-Hidden-Source").visible') is False
            plain=decode_glb(base64.b64decode(export('glb')))
            assert not any('QA-Hidden-Source'==n.get('name') or 'QA-Source-Mesh'==n.get('name') or
                'scultaHidden' in n.get('extras',{}) for n in plain['nodes'])
            print('PASS hidden source stays in a reopened project but not in an ordinary GLB',flush=True)
        if os.environ.get('SCULTA_CLIP_FLOOR_AUDIT')=='1' and os.environ.get('SCULTA_OUTLINER_RIG')=='1':
            body_row=page.locator('.object-row').filter(has=page.locator('.scene-item span:last-child',has_text=re.compile(r"^Body$")))
            def rig_visibility():
                return page.evaluate('''()=>{
                  const view=floorAuditView,body=view.modelRoot.getObjectByName('Body');
                  return [body.visible,view.riggedMeshes.get(body).helper.visible];
                }''')
            assert rig_visibility()==[True,True]
            body_row.get_by_role('button',name='Hide Body',exact=True).tap()
            assert rig_visibility()==[False,False]
            hidden=export('scultaproject')
            page.evaluate("async bytes => window.onNativeImport('Hidden-Rig.scultaproject','',bytes)",hidden)
            expect(page.locator('#toast')).to_contain_text('Opened project')
            assert rig_visibility()==[False,False]
            body_row.get_by_role('button',name='Show Body',exact=True).tap()
            assert rig_visibility()==[True,True]
            print('PASS hiding and reopening a rig also hides its skeleton helper',flush=True)
        print('PASS: touch appearance, pre-bind correction, editable rig, IK/FK, heat-map, playback, project reopen, rebuild and animated FBX')
        browser.close()
finally:
    server.shutdown()
