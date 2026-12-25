"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import base64
import functools
import os
import struct
import shutil
from playwright.sync_api import expect, sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    if os.environ.get('SCULTA_RETOPO_WORKER')=='1':
        page.add_init_script('''window.guideWorkerStarts=0;window.guideWorkerPackets=[];
          const NativeWorker=window.Worker;
          window.Worker=class extends NativeWorker {
            constructor(url,opts){
              super(url,opts);this.guided=String(url).includes('guided-quad-worker');
              if(this.guided)window.guideWorkerStarts++;
            }
            postMessage(...args){
              if(this.guided&&window.pauseGuideWorker){
                window.emitCancelledGuide=()=>this.dispatchEvent(new MessageEvent('message',{data:{error:'Stale worker result'}}));
                return;
              }
              if(this.guided&&args[0]?.positions){
                const {positions,indices}=args[0];
                window.guideWorkerPackets.push({positionBytes:positions.byteLength,indexBytes:indices?.byteLength,indexType:indices?.constructor.name});
              }
              return super.postMessage(...args);
            }
          };''')
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    scene=page.locator('.scene-item')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    scene.last.tap()
    page.tap('[data-view=front]')
    page.tap('#cage-toggle')
    canvas=page.locator('#viewport-canvas')
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(500)
    box=canvas.bounding_box()
    for x,y in [(-30,30),(30,30),(30,-30),(-30,-30)]:
        page.touchscreen.tap(box['x']+box['width']/2+x,box['y']+box['height']/2+y)
    page.tap('[data-cage=face]')
    assert '1/1 quads' in page.inner_text('#cage-report')
    if os.environ.get('SCULTA_CAGE_INSERT_LOOP')=='1':
        off_center=os.environ.get('SCULTA_CAGE_LOOP_PLACEMENT')=='1'
        if off_center:page.select_option('#cage-loop-position','.25')
        page.tap('[data-cage=clear]')
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        box=canvas.bounding_box()
        for x,y in [(-30,30),(30,30)]:
            page.touchscreen.tap(box['x']+box['width']/2+x,box['y']+box['height']/2+y)
        expect(page.locator('#cage-report')).to_contain_text('2 selected')
        page.tap('[data-cage=insert-loop]')
        expect(page.locator('#cage-report')).to_contain_text('2/2 quads')
        expect(page.locator('#cage-report')).to_contain_text('2 selected')
        page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
        page.tap('[data-cage=export]')
        split_obj=page.evaluate('atob(window.data)')
        if off_center:
            from math import dist
            v=[tuple(map(float,line.split()[1:])) for line in split_obj.splitlines() if line.startswith('v ')]
            assert len(v)==6
            expected=[tuple(v[a][k]+.25*(v[b][k]-v[a][k]) for k in range(3)) for a,b in [(0,1),(3,2)]]
            assert all(min(dist(p,q) for q in v[4:])<2e-6 for p in expected),(v,expected)
            page.select_option('#cage-loop-position','.5')
            print('PASS ordered touch selection places the entire loop at 25%')
        if file:=os.environ.get('SCULTA_CAGE_INSERT_LOOP_OBJ'):Path(file).write_text(split_obj)
        page.tap('[data-cage=undo]');expect(page.locator('#cage-report')).to_contain_text('1/1 quads')
        page.tap('[data-cage=redo]');expect(page.locator('#cage-report')).to_contain_text('2/2 quads')
        page.tap('[data-cage=export]');assert page.evaluate('atob(window.data)')==split_obj
        page.tap('[data-cage=undo]');expect(page.locator('#cage-report')).to_contain_text('1/1 quads')
        print('PASS live quad loop selected its new midpoints and undid/redid exactly')
    if os.environ.get('SCULTA_CAGE_PINCH')=='1':
        canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        box=canvas.bounding_box()
        for x,y in [(30,-30),(55,-30),(55,-55),(30,-55)]:
            page.touchscreen.tap(box['x']+box['width']/2+x,box['y']+box['height']/2+y)
        page.tap('[data-cage=face]')
        expect(page.locator('#cage-report')).to_contain_text('2/2 quads')
        expect(page.locator('#cage-report')).to_contain_text('1 pinched')
        page.tap('[data-cage=model]')
        expect(page.locator('#toast')).to_contain_text('pinched vertex')
        assert page.locator('#code-editor').input_value()=='block = box(2,2,2)'
        page.tap('[data-cage=undo]')
        expect(page.locator('#cage-report')).to_contain_text('1/1 quads')
        expect(page.locator('#cage-report')).to_contain_text('0 pinched')
        print('PASS pinched cage remains editable and does not replace the scene')
    page.tap('#cage-panel summary')
    page.select_option('#cage-tool',index=1)
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(300)
    box=canvas.bounding_box()
    page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2+10)
    density=page.inner_text('#cage-density')
    assert '▃' in density,density
    def click(name):
        page.tap(f'[data-cage={name}]')
    page.select_option('#cage-resolution','2')
    click('preview')
    assert '40/40 quads' in page.inner_text('#cage-report')
    click('cancel')
    page.select_option('#cage-resolution','4')
    click('preview')
    page.tap('#cage-bent')
    print(page.inner_text('#cage-strain'))
    assert 'Preview:' in page.inner_text('#cage-strain')
    click('cancel')
    assert '1/1 quads' in page.inner_text('#cage-report')
    click('preview')
    click('apply')
    click('undo')
    assert '1/1 quads' in page.inner_text('#cage-report')
    click('redo')
    assert '160/160 quads' in page.inner_text('#cage-report')
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    click('export')
    obj=page.evaluate('atob(window.data)')
    assert obj.count('\nf ')==160
    Path('/tmp/guide27.obj').write_text(obj)
    if os.environ.get('SCULTA_CAGE_STRESS_MODES')=='1':
        page.tap('#cage-bent')
        page.select_option('#cage-stress-mode','twist')
        page.fill('#cage-stress-angle','0')
        expect(page.locator('#cage-strain')).to_contain_text('0% peak · 0 red edges')
        page.fill('#cage-stress-angle','90')
        expect(page.locator('#cage-stress-angle-value')).to_have_text('90°')
        text=page.locator('#cage-strain').inner_text()
        assert '0% peak · 0 red edges' not in text,text
        click('scan-stress')
        assert int(page.input_value('#cage-stress-angle')) in range(5,121,5)
        assert '0% peak · 0 red edges' not in page.inner_text('#cage-strain')
        click('export');assert page.evaluate('atob(window.data)')==obj
        page.select_option('#cage-stress-mode','bend')
        page.fill('#cage-stress-angle','60')
        page.tap('#cage-bent')
        assert '160/160 quads' in page.inner_text('#cage-report')
        print('PASS adjustable twist and neutral preview without changing the cage OBJ')

    page.evaluate('window.data=null')
    page.tap('#cage-toggle')
    page.select_option('#export-format','scultaproject')
    page.tap('#export-button')
    page.wait_for_function('()=>!!window.data')
    page.evaluate("()=>window.onNativeImport('demo.scultaproject','',window.data)")
    scene.last.tap()
    page.tap('#cage-toggle')
    assert '160/160 quads' in page.inner_text('#cage-report')
    assert page.inner_text('#cage-density')==density and not errors
    if os.environ.get('SCULTA_RETOPO_INSERT')=='1':
        original_code=page.locator('#code-editor').input_value()
        original_project=page.evaluate('window.data')
        expect(page.locator('[data-cage=insert]')).to_be_enabled(timeout=2000)
        click('insert')
        new_mesh=scene.filter(has_text='QuadCage')
        expect(new_mesh).to_have_count(1)
        assert page.locator('#code-editor').input_value()==original_code
        expect(scene.filter(has_text='block')).to_have_count(1)
        page.tap('#undo-button')
        expect(new_mesh).to_have_count(0)
        page.tap('#redo-button')
        expect(new_mesh).to_have_count(1)
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.data')
        page.tap('#undo-button')
        expect(new_mesh).to_have_count(0)
        page.evaluate("()=>window.onNativeImport('Inserted-QuadCage.scultaproject','',window.data)")
        expect(new_mesh).to_have_count(1)
        expect(scene.filter(has_text='block')).to_have_count(1)
        page.evaluate("data=>window.onNativeImport('Source-QuadCage.scultaproject','',data)",original_project)
        expect(new_mesh).to_have_count(0)
        scene.filter(has_text='block').first.tap()
        page.tap('#cage-toggle')
        expect(page.locator('#cage-report')).to_contain_text('160/160 quads')
        print('PASS insert quad cage preserves the source and can be undone and redone')
    page.once('dialog',lambda d:d.dismiss())
    click('model')
    assert '160/160 quads' in page.inner_text('#cage-report')
    page.once('dialog',lambda d:d.accept())
    click('model')
    page.wait_for_function("()=>document.querySelector('#code-editor').value.startsWith('QuadCage =')")
    assert not errors,errors
    print('PASS guided cage')
    if os.environ.get('SCULTA_RETOPO_RIG')=='1':
        page.select_option('#workspace','animate')
        scene.filter(has_text='QuadCage').first.tap()
        page.select_option('#rig-kind','chain')
        page.tap('#rig-auto')
        expect(page.locator('#rigging-status')).to_contain_text('3 BONES')
        page.select_option('#rig-bone','bone-2')
        page.tap('#rig-keyframe')
        page.fill('#animation-time','1')
        page.fill('#rig-rotate-z','32')
        page.tap('#rig-apply-rotation')
        page.tap('#rig-keyframe')
        for format_name in ['scultaproject','binaryfbx','glb']:
            page.evaluate('window.data=null')
            page.select_option('#export-format',format_name)
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.data')
            if format_name=='scultaproject':
                rigged_project=page.evaluate('window.data')
                page.evaluate("()=>window.onNativeImport('Rigged-QuadCage.scultaproject','',window.data)")
                scene.filter(has_text='QuadCage').first.tap()
                expect(page.locator('#rigging-status')).to_contain_text('3 BONES')
            elif format_name=='binaryfbx':
                import base64
                data=base64.b64decode(page.evaluate('window.data'))
                assert b'Skin\0\x01Deformer' in data and b'Timeline\0\x01AnimStack' in data
                Path('/tmp/Sculta-Rigged-QuadCage.fbx').write_bytes(data)
            else:
                import base64,json
                data=base64.b64decode(page.evaluate('window.data'))
                doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
                assert len(doc['skins'][0]['joints'])==3
                assert any(c['target']['path']=='rotation' for a in doc['animations'] for c in a['channels'])
        assert not errors,errors
        print('PASS retopo cage promoted, rigged, keyed, reopened, and exported to animated FBX and GLB')
        if os.environ.get('SCULTA_RETOPO_IMPORTED')=='1':
            # Include an authored GLB animation in the project scene alongside its editable rig state.
            original_length=int.from_bytes(data[12:16],'little')
            doc['animations'][0]['name']='Imported bend'
            header=json.dumps(doc,separators=(',',':')).encode()
            header+=b' '*((-len(header))%4)
            tail=data[20+original_length:]
            animated=struct.pack('<IIIII',0x46546C67,2,20+len(header)+len(tail),len(header),0x4E4F534A)+header+tail
            packed=json.loads(base64.b64decode(rigged_project))
            packed['sceneSnapshot']['data']=base64.b64encode(animated).decode()
            for rig in packed['rigs']: rig['tracks']=[]
            hybrid=base64.b64encode(json.dumps(packed,separators=(',',':')).encode()).decode()
            page.evaluate("data=>window.onNativeImport('Imported-Bend.scultaproject','',data)",hybrid)
            expect(page.locator('#imported-clip')).to_contain_text('Imported bend')
        if os.environ.get('SCULTA_RETOPO_REST_COPY')=='1':
            page.select_option('#workspace','sculpt')
            scene.filter(has_text='QuadCage').first.tap()
            expect(page.locator('#cage-rest-copy')).to_be_enabled(timeout=2000)
            page.tap('#cage-rest-copy')
            rest=scene.filter(has_text='QuadCage-rest-copy')
            expect(rest).to_have_count(1)
            page.tap('#undo-button')
            expect(rest).to_have_count(0)
            page.tap('#redo-button')
            expect(rest).to_have_count(1)
            page.tap('#cage-toggle')
            expect(page.locator('#cage-panel')).to_be_visible()
            page.tap('#cage-toggle')
            page.evaluate('window.data=null')
            page.select_option('#export-format','scultaproject')
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.data')
            page.evaluate("()=>window.onNativeImport('Rest-Cage.scultaproject','',window.data)")
            expect(rest).to_have_count(1)
            page.evaluate('window.data=null')
            page.select_option('#export-format','glb')
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.data')
            data=base64.b64decode(page.evaluate('window.data'))
            doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
            original=next(n for n in doc['nodes'] if n.get('name')=='QuadCage' and 'skin' in n)
            copy=next(n for n in doc['nodes'] if n.get('name')=='QuadCage-rest-copy')
            a=doc['meshes'][original['mesh']]['primitives'][0]
            b=doc['meshes'][copy['mesh']]['primitives'][0]
            assert 'skin' not in copy and 'JOINTS_0' not in b['attributes'] and 'targets' not in b
            import struct
            def read_positions(accessor_id):
                acc=doc['accessors'][accessor_id]
                view=doc['bufferViews'][acc['bufferView']]
                offset=28+int.from_bytes(data[12:16],'little')+view.get('byteOffset',0)+acc.get('byteOffset',0)
                return struct.unpack_from('<'+'f'*(acc['count']*3), data, offset)
            assert read_positions(a['attributes']['POSITION'])==read_positions(b['attributes']['POSITION'])

            assert doc['animations'] and original.get('translation')!=copy.get('translation')
            print('PASS rest copy is independently retopology-ready; original rig and action survive')
            if os.environ.get('SCULTA_RETOPO_SKIN')=='1':
                rest.tap()
                page.tap('#cage-toggle')
                if not page.locator('#cage-panel details').first.evaluate('element=>element.open'):
                    page.tap('#cage-panel details > summary')
                page.select_option('#cage-resolution','2')
                click('preview');click('apply')
                expect(page.locator('[data-cage=insert-rig]')).to_be_enabled(timeout=2000)
                click('insert-rig')
                weighted=scene.filter(has_text='QuadCage-rig')
                expect(weighted).to_have_count(1)
                page.tap('#undo-button')
                expect(weighted).to_have_count(0)
                page.tap('#redo-button')
                expect(weighted).to_have_count(1)
                page.select_option('#workspace','animate')
                weighted.tap()
                expect(page.locator('#rigging-status')).to_contain_text('3 BONES')
                for f in ('scultaproject','binaryfbx','glb'):
                    page.evaluate('window.data=null')
                    page.select_option('#export-format',f)
                    page.tap('#export-button')
                    page.wait_for_function('()=>!!window.data')
                    if f=='scultaproject':
                        if sample:=os.environ.get('SCULTA_RETOPO_SAMPLE'):
                            Path(sample).write_bytes(base64.b64decode(page.evaluate('window.data')))
                        page.evaluate("()=>window.onNativeImport('CopiedRig.scultaproject','',window.data)")
                        expect(weighted).to_have_count(1)
                        if os.environ.get('SCULTA_RETOPO_IMPORTED')=='1':
                            pick=page.locator('#imported-clip')
                            cage_clip=pick.locator('option').filter(has_text='Imported bend · cage')
                            expect(cage_clip).to_have_count(1)
                            pick.select_option(cage_clip.get_attribute('value'))
                            weighted.tap()
                            page.select_option('#rig-bone','bone-2')
                            page.fill('#animation-time','0.75')
                            assert abs(float(page.locator('#rig-rotate-z').input_value()))>15
                        continue
                    if f=='binaryfbx':
                        data=base64.b64decode(page.evaluate('window.data'))
                        assert data.count(b'Skin\0\x01Deformer')==2
                        Path('/tmp/Sculta-Transferred-QuadCage.fbx').write_bytes(data)
                        continue
                    glb=base64.b64decode(page.evaluate('window.data'))
                    gltf=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
                    copied=next(n for n in gltf['nodes'] if n.get('name')=='QuadCage-rig')
                    source_node=next(n for n in gltf['nodes'] if n.get('name')=='QuadCage' and 'skin' in n)
                    clone_bones=set(gltf['skins'][copied['skin']]['joints'])
                    old_bones=set(gltf['skins'][source_node['skin']]['joints'])
                    assert len(clone_bones)==len(old_bones)==3 and clone_bones.isdisjoint(old_bones)
                    keyed={c['target']['node'] for a in gltf['animations'] for c in a['channels'] if c['target']['path']=='rotation'}
                    assert keyed.intersection(clone_bones) and keyed.intersection(old_bones)
                    if os.environ.get('SCULTA_RETOPO_IMPORTED')=='1':
                        clips={a['name']:a for a in gltf['animations']}
                        original={c['target']['node'] for c in clips['Imported bend']['channels']}
                        clone={c['target']['node'] for c in clips['Imported bend · cage']['channels']}
                        assert original and original.issubset(old_bones)
                        assert clone and clone.issubset(clone_bones)
                        assert len(clips['Imported bend']['samplers'])==len(clips['Imported bend · cage']['samplers'])
                        print('PASS imported clip retains its original tracks and gets a selectable copied-rig clip')
                    prim=gltf['meshes'][copied['mesh']]['primitives'][0]
                    acc=gltf['accessors'][prim['attributes']['WEIGHTS_0']]
                    assert acc['count']==42,'40 quads have 42 shared vertices'
                    view=gltf['bufferViews'][acc['bufferView']]
                    offset=28+int.from_bytes(glb[12:16],'little')+view.get('byteOffset',0)+acc.get('byteOffset',0)
                    weight_data=struct.unpack_from('<'+'f'*(acc['count']*4),glb,offset)
                    assert all(abs(sum(weight_data[x:x+4])-1)<1e-5 for x in range(0,len(weight_data),4))
                assert not errors,errors
                print('PASS transferred cage uses normalized weights, independent bones and copied editable keys')


    if os.environ.get('SCULTA_RETOPO_BOUNDARY')=='1' or os.environ.get('SCULTA_RETOPO_DENSE')=='1':
        await_load = '''async dense=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const geometry=new T.SphereGeometry(1,dense?112:32,dense?96:24);
          if(!dense){const indices=Array.from(geometry.index.array);indices.splice(17*3,3);geometry.setIndex(indices);}
          const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());mesh.name='CageHole';
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          await window.onNativeImport('CageHole.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
        }'''
        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        dense=os.environ.get('SCULTA_RETOPO_DENSE')=='1'
        page.evaluate(await_load,dense)
        expect(page.locator('#code-editor')).to_have_value('CageHole = load("CageHole.glb")\n')
        page.tap('#run-button')
        scene.filter(has_text='CageHole').first.tap()
        if not page.locator('#cage-panel').is_visible():
            page.tap('#cage-toggle')
        expect(page.locator('#cage-panel')).to_be_visible()
        if not page.locator('#cage-panel details').first.evaluate('element=>element.open'):
            page.tap('#cage-panel details > summary')
        page.select_option('#cage-resolution','6' if dense else '2')
        before=page.inner_text('#cage-report')
        if dense and os.environ.get('SCULTA_RETOPO_WORKER')=='1':
            page.evaluate('window.pauseGuideWorker=true')
            click('preview')
            expect(page.locator('#cage-report')).to_contain_text('Projecting quads')
            click('cancel')
            page.evaluate('window.emitCancelledGuide()')
            assert page.inner_text('#cage-report')==before
            expect(page.locator('#toast')).not_to_contain_text('Stale worker result')
            page.evaluate('window.pauseGuideWorker=false')
        click('preview')
        if dense:
            expect(page.locator('#cage-report')).to_contain_text('360/360 quads')
            if os.environ.get('SCULTA_RETOPO_WORKER')=='1':
                assert page.evaluate('window.guideWorkerStarts')>0,'Dense guided projection must run in its own worker'
                if os.environ.get('SCULTA_RETOPO_GUIDED_PACKED')=='1':
                    packet=page.evaluate('guideWorkerPackets.at(-1)')
                    assert packet['indexType']=='Uint16Array' and packet['indexBytes']==127680,packet
                    print('PASS dense guided worker keeps the owned 16-bit index transfer')

            click('cancel')
            print('PASS dense source yields a guided 360-quad preview in the editor')
        else:
            expect(page.locator('#toast')).to_contain_text('closed source without boundary edges')
            expect(page.locator('[data-cage=apply]')).to_be_disabled()
            print('PASS guided preview rejects a hole between rays without changing the cage')
        assert page.inner_text('#cage-report')==before,(before,page.inner_text('#cage-report'))
        assert not errors,errors

    if os.environ.get('SCULTA_RETOPO_SHARP_FEATURES')=='1':
        from math import dist
        page.once('dialog',lambda d:d.accept())
        page.evaluate('''async ()=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const mesh=new T.Mesh(new T.BoxGeometry(2,2,2),new T.MeshStandardMaterial({color:'#65808e'}));mesh.name='CornerBox';
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          await onNativeImport('CornerBox.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
        }''')
        page.tap('#run-button');scene.filter(has_text='CornerBox').first.tap()
        if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):page.tap('#cage-panel details > summary')
        def corner_export():
            click('apply');click('export')
            data=page.evaluate('atob(window.data)')
            points=[tuple(map(float,line.split()[1:])) for line in data.splitlines() if line.startswith('v ')]
            faces=[line for line in data.splitlines() if line.startswith('f ')]
            return data,faces,min(dist(p,(1,1,1)) for p in points)
        click('voxel');expect(page.locator('#cage-report')).to_contain_text('1536/1536 quads')
        base,faces,old_error=corner_export()
        page.check('#cage-voxel-relax')
        page.check('#cage-voxel-features')
        assert not page.locator('#cage-voxel-relax').is_checked()
        click('voxel');expect(page.locator('#toast')).to_contain_text('183 feature vertices fitted')
        data,next_faces,new_error=corner_export()
        assert next_faces==faces and new_error<old_error*.1,(old_error,new_error)
        click('undo');click('export');assert page.evaluate('atob(window.data)')==base
        click('redo');click('export');assert page.evaluate('atob(window.data)')==data
        if file:=os.environ.get('SCULTA_SHARP_FEATURE_OBJ'):Path(file).write_text(data)
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject');page.tap('#export-button')
        page.wait_for_function('()=>!!window.data')
        page.evaluate("()=>window.onNativeImport('Sharp-Features.scultaproject','',window.data)")
        scene.filter(has_text='CornerBox').first.tap()
        if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
        click('export');assert page.evaluate('atob(window.data)')==data
        assert not errors,errors
        print(f'PASS feature fit improves cube corner error {old_error:.4f} to {new_error:.4f} with 1536 quads, exact history and reopening')
    if os.environ.get('SCULTA_RETOPO_PAIR')=='1' or os.environ.get('SCULTA_RETOPO_VOXEL')=='1':
        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        with_uv=os.environ.get('SCULTA_RETOPO_PAIR_UV')=='1'
        with_sets=os.environ.get('SCULTA_RETOPO_PAIR_SETS')=='1'
        with_materials=os.environ.get('SCULTA_RETOPO_PAIR_MATERIALS')=='1'
        if with_sets or with_materials:
            page.evaluate("""async({withSets,withMaterials})=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const {regions}=await import('/js/regions.mjs');
              const select=ScultaViewport.prototype.setSelection;
              window.pairRegions=regions;
              ScultaViewport.prototype.setSelection=function(object,...args){
                window.pairView=this;
                if(object?.name==='TorusQA'&&!window.pairInjected){
                  window.pairInjected=true;
                  const g=object.geometry;
                  if(withMaterials){
                    const alternate=object.material.clone();
                    alternate.color.set('#74d0ab');
                    alternate.map=object.material.map.clone();
                    alternate.map.channel=0;
                    object.material=[object.material,alternate];
                    g.clearGroups();g.addGroup(0,g.index.count/2,0);
                    g.addGroup(g.index.count/2,g.index.count/2,1);
                  }
                  if(withSets){
                  const ids=Uint8Array.from({length:g.index.count/3},(_,i)=>3+((i>>1)%2)*4);
                  const mask=Float32Array.from({length:g.attributes.position.count},(_,i)=>Math.abs(g.attributes.position.getX(i))/3);
                  regions.set(g,{ids,selected:3,only:false,hidden:new Set()});
                  object.userData.scultaMask=mask;
                  this.updateSculptMaskDisplay(object);
                  }
                }
                return select.call(this,object,...args);
              };
            }""",{'withSets':with_sets,'withMaterials':with_materials})
        capsule=os.environ.get('SCULTA_RETOPO_VOXEL_CAPSULE')=='1'
        wanted_quads=552 if capsule else 658
        page.evaluate('''async ({withUv,capsule})=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const geometry=capsule?new T.CapsuleGeometry(.5,1,6,24):new T.TorusGeometry(2,.6,12,16),material=new T.MeshStandardMaterial();
          if(capsule){const p=geometry.attributes.position.array;for(let i=0;i<p.length;i++)if(Math.abs(p[i])<1e-7)p[i]=0;}
          if(withUv){
            const atlas=document.createElement('canvas');atlas.width=atlas.height=8;
            const ctx=atlas.getContext('2d');ctx.fillStyle='#9b66c7';ctx.fillRect(0,0,8,8);
            material.map=new T.CanvasTexture(atlas);material.map.channel=1;
            const uv1=geometry.attributes.uv.clone();
            for(let i=0;i<uv1.count;i++)uv1.setX(i,.28+.44*uv1.getX(i));
            geometry.setAttribute('uv1',uv1);
          }
          const mesh=new T.Mesh(geometry,material);mesh.name='TorusQA';
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          window.quadSource=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
          await window.onNativeImport('TorusQA.glb','model/gltf-binary',quadSource);
        }''',{'withUv':with_uv,'capsule':capsule})
        if file:=os.environ.get('SCULTA_VOXEL_SOURCE_GLB'):
            import base64
            Path(file).write_bytes(base64.b64decode(page.evaluate('quadSource')))
        page.tap('#run-button')
        scene.filter(has_text='TorusQA').first.tap()
        if not page.locator('#cage-panel').is_visible():
            page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):
            page.tap('#cage-panel details > summary')
        if os.environ.get('SCULTA_RETOPO_VOXEL')=='1':
            if os.environ.get('SCULTA_VOXEL_SURFACE_FIT')=='1':
                page.check('#cage-voxel-surface')
                assert not page.locator('#cage-voxel-relax').is_checked()
                assert not page.locator('#cage-voxel-features').is_checked()
            click('voxel')
            expect(page.locator('#cage-report')).to_contain_text(f'{wanted_quads}/{wanted_quads} quads')
            if os.environ.get('SCULTA_RETOPO_WORKER')=='1':
                assert page.evaluate('guideWorkerStarts')>=1
            if screenshot:=os.environ.get('SCULTA_VOXEL_SCREENSHOT'):
                canvas=page.locator('#viewport-canvas')
                canvas.screenshot(path=screenshot)
            click('cancel')
            expect(page.locator('#cage-report')).to_contain_text('0/0 quads')
            click('voxel')
            expect(page.locator('#cage-report')).to_contain_text(f'{wanted_quads}/{wanted_quads} quads')
            click('apply');click('export')
            assert page.evaluate("atob(window.data).split(String.fromCharCode(10)).filter(s=>s.startsWith('f ')).length")==wanted_quads
            if file:=os.environ.get('SCULTA_VOXEL_OBJ'):
                Path(file).write_text(page.evaluate('atob(window.data)'))
            click('undo')
            expect(page.locator('#cage-report')).to_contain_text('0/0 quads')
            click('redo')
            expect(page.locator('#cage-report')).to_contain_text(f'{wanted_quads}/{wanted_quads} quads')
            page.evaluate('window.data=null')
            page.select_option('#export-format','scultaproject')
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.data')
            page.evaluate("()=>window.onNativeImport('Voxel-Quad-Cage.scultaproject','',window.data)")
            scene.filter(has_text='TorusQA').first.tap()
            if not page.locator('#cage-panel').is_visible():
                page.tap('#cage-toggle')
            if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):
                page.tap('#cage-panel details > summary')
            expect(page.locator('#cage-report')).to_contain_text(f'{wanted_quads}/{wanted_quads} quads')
            assert not errors,errors
            print('PASS fresh voxel cage on '+('capsule with exact coincident poles' if capsule else 'concave torus')+': worker, cancel, exact quad count, undo/redo and reopening')
            if os.environ.get('SCULTA_RETOPO_VOXEL_DENSITIES')=='1':
                page.select_option('#cage-voxel-density','12')
                click('voxel');expect(page.locator('#cage-report')).to_contain_text('302/302 quads')
                assert page.locator('#cage-voxel-density').is_disabled()
                click('cancel')
                expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                page.select_option('#cage-voxel-density','24')
                click('voxel');expect(page.locator('#cage-report')).to_contain_text('1346/1346 quads')
                click('apply');click('export')
                if file:=os.environ.get('SCULTA_FINE_VOXEL_OBJ'):
                    Path(file).write_text(page.evaluate('atob(window.data)'))
                click('undo')
                expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                page.select_option('#cage-voxel-density','16')
                print('PASS 12, 16 and 24 cell cages, including safe grid alignment retry without lowering density')
            if os.environ.get('SCULTA_RETOPO_VOXEL_AUTO')=='1':
                page.select_option('#cage-voxel-density','64')
                click('voxel');expect(page.locator('#toast')).to_contain_text('Voxel quad budget exceeded')
                expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                assert page.locator('#cage-voxel-density option[value=auto]').count()==1,'Expose explicit Auto density.'
                page.select_option('#cage-voxel-density','auto')
                if os.environ.get('SCULTA_RETOPO_VOXEL_PROGRESS')=='1':
                    page.evaluate('''()=>{
                      const report=document.querySelector('#cage-report');
                      window.autoProgress=[];window.cancelFirstAuto=true;
                      window.autoObserver=new MutationObserver(()=>{
                        const value=report.textContent;
                        if(!value.startsWith('Testing '))return;
                        window.autoProgress.push(value);
                        if(window.cancelFirstAuto){
                          window.cancelFirstAuto=false;
                          document.querySelector('[data-cage=cancel]').click();
                        }
                      });
                      autoObserver.observe(report,{childList:true,characterData:true,subtree:true});
                    }''')
                    click('voxel')
                    page.wait_for_function('()=>autoProgress.length>0',timeout=4000)
                    assert '64 cells (1/5)' in page.evaluate('autoProgress[0]')
                    expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                    expect(page.locator('[data-cage=apply]')).to_be_disabled()
                    page.evaluate('window.autoProgress=[]')
                click('voxel')
                expect(page.locator('#cage-report')).to_contain_text('1346/1346 quads')
                if os.environ.get('SCULTA_RETOPO_VOXEL_PROGRESS')=='1':
                    assert page.evaluate('autoProgress.map(t=>t.split(" ")[1])')==['64','36','24']
                    page.evaluate('autoObserver.disconnect()')
                    print('PASS actual Auto density progress and early cancellation without changing the cage')
                expect(page.locator('#cage-report')).to_contain_text('Auto used 24 cells')
                click('cancel')
                expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                click('voxel');expect(page.locator('#cage-report')).to_contain_text('Auto used 24 cells')
                click('apply');click('export')
                if file:=os.environ.get('SCULTA_AUTO_VOXEL_OBJ'):Path(file).write_text(page.evaluate('atob(window.data)'))
                click('undo');expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                page.fill('#cage-voxel-budget','700')
                click('voxel');expect(page.locator('#cage-report')).to_contain_text('Auto used 16 cells')
                assert page.locator('#cage-voxel-budget').is_disabled()
                click('apply');click('export')
                if file:=os.environ.get('SCULTA_LIMITED_VOXEL_OBJ'):Path(file).write_text(page.evaluate('atob(window.data)'))
                click('undo');page.fill('#cage-voxel-budget','2500')
                page.select_option('#cage-voxel-density','16')
                print('PASS explicit auto density chooses 24 cells, discloses the result, and preserves manual limits')
            if os.environ.get('SCULTA_RETOPO_VOXEL_MIRROR')=='1':
                page.check('#cage-voxel-mirror')
                click('voxel')
                expect(page.locator('#cage-report')).to_contain_text('650/650 quads')
                expect(page.locator('#cage-report')).to_contain_text('0 unmatched X')
                click('apply');click('export')
                mirrored_obj=page.evaluate('atob(window.data)')
                if file:=os.environ.get('SCULTA_MIRRORED_VOXEL_OBJ'):
                    Path(file).write_text(page.evaluate('atob(window.data)'))
                click('undo')
                expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                page.uncheck('#cage-voxel-mirror')
                print('PASS exact reflected voxel cage from the touch editor')
                if os.environ.get('SCULTA_VOXEL_SURFACE_FIT_MIRROR')=='1':
                    page.check('#cage-voxel-mirror')
                    page.check('#cage-voxel-surface')
                    click('voxel')
                    expect(page.locator('#cage-report')).to_contain_text('650/650 quads')
                    expect(page.locator('#cage-report')).to_contain_text('0 unmatched X')
                    click('apply');click('export')
                    fitted=page.evaluate('atob(window.data)')
                    def subset(obj,prefix):
                        return [line for line in obj.splitlines() if line.startswith(prefix)]
                    assert subset(fitted,'f ')==subset(mirrored_obj,'f ')
                    assert subset(fitted,'v ')!=subset(mirrored_obj,'v ')
                    if file:=os.environ.get('SCULTA_FITTED_MIRRORED_OBJ'):
                        Path(file).write_text(fitted)
                    click('undo')
                    expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                    page.uncheck('#cage-voxel-surface')
                    page.uncheck('#cage-voxel-mirror')
                    print('PASS fitted concave voxel cage keeps all 650 faces and X symmetry')
                if os.environ.get('SCULTA_RETOPO_VOXEL_RELAX')=='1':
                    page.check('#cage-voxel-mirror')
                    page.check('#cage-voxel-relax')
                    click('voxel')
                    expect(page.locator('#cage-report')).to_contain_text('650/650 quads')
                    expect(page.locator('#cage-report')).to_contain_text('0 unmatched X')
                    click('apply');click('export')
                    relaxed=page.evaluate('atob(window.data)')
                    def rows(obj,prefix):
                        return [line for line in obj.splitlines() if line.startswith(prefix)]
                    assert rows(relaxed,'f ')==rows(mirrored_obj,'f ')
                    assert rows(relaxed,'v ')!=rows(mirrored_obj,'v ')
                    if file:=os.environ.get('SCULTA_RELAXED_VOXEL_OBJ'):
                        Path(file).write_text(relaxed)
                    click('undo')
                    expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                    print('PASS relaxed voxel cage moves vertices without changing faces or X symmetry')



            if os.environ.get('SCULTA_RETOPO_VOXEL_MIRROR_XYZ')=='1':
                toggles=['#cage-voxel-mirror','#cage-voxel-mirror-y','#cage-voxel-mirror-z']
                for toggle in toggles:page.check(toggle)
                page.check('#cage-voxel-relax')
                click('voxel')
                expect(page.locator('#cage-report')).to_contain_text('552/552 quads')
                for toggle in toggles:assert page.locator(toggle).is_disabled()
                click('apply');click('export')
                data=page.evaluate('atob(window.data)')
                points=[tuple(map(float,line.split()[1:])) for line in data.splitlines() if line.startswith('v ')]
                faces={tuple(sorted(map(int,line.split()[1:]))) for line in data.splitlines() if line.startswith('f ')}
                assert len(faces)==len(points)==552
                mapping={point:i for i,point in enumerate(points,1)}
                for axis in range(3):
                    mirrored={i:mapping[tuple(-v if k==axis else v for k,v in enumerate(point))]
                              for i,point in enumerate(points,1)}
                    assert all(tuple(sorted(mirrored[i] for i in face)) in faces for face in faces)
                if file:=os.environ.get('SCULTA_XYZ_MIRRORED_VOXEL_OBJ'):Path(file).write_text(data)
                click('undo');expect(page.locator('#cage-report')).to_contain_text('658/658 quads')
                click('redo');expect(page.locator('#cage-report')).to_contain_text('552/552 quads')
                page.evaluate('window.data=null')
                page.select_option('#export-format','scultaproject');page.tap('#export-button')
                page.wait_for_function('()=>!!window.data')
                page.evaluate("()=>window.onNativeImport('XYZ-Quad-Cage.scultaproject','',window.data)")
                scene.filter(has_text='TorusQA').first.tap()
                if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
                if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):
                    page.tap('#cage-panel details > summary')
                expect(page.locator('#cage-report')).to_contain_text('552/552 quads')
                click('export');assert page.evaluate('atob(window.data)')==data
                assert not errors,errors
                print('PASS exact X/Y/Z mirrored voxel cage, relaxation, history and exact OBJ after reopening')

            if os.environ.get('SCULTA_PROMOTED_QUAD_OBJ')=='1':
                click('insert')
                sibling=scene.filter(has_text='QuadCage')
                expect(sibling).to_have_count(1)
                expect(scene.filter(has_text='TorusQA')).to_have_count(1)
                sibling.tap()
                page.evaluate('window.data=null')
                page.select_option('#export-format','quadobj')
                page.tap('#export-button');page.wait_for_function('()=>!!window.data')
                exported=page.evaluate('atob(window.data)')
                quads=[line for line in exported.splitlines() if line.startswith('f ')]
                assert len(quads)==658 and all(len(f.split())==5 for f in quads)
                if file:=os.environ.get('SCULTA_PROMOTED_QUAD_OBJ_PATH'):
                    Path(file).write_text(exported)
                scene.filter(has_text='TorusQA').tap()
                page.evaluate('window.data=null')
                page.tap('#export-button')
                expect(page.locator('#toast')).to_contain_text('Select a static mesh made from a quad cage')
                assert page.evaluate('window.data===null')
                sibling.tap()
                page.select_option('#export-format','scultaproject')
                page.tap('#export-button');page.wait_for_function('()=>!!window.data')
                page.evaluate("()=>window.onNativeImport('Promoted-Quad-OBJ.scultaproject','',window.data)")
                expect(sibling).to_have_count(1)
                sibling.tap()
                page.evaluate('window.data=null')
                page.select_option('#export-format','quadobj')
                page.tap('#export-button');page.wait_for_function('()=>!!window.data')
                assert page.evaluate('atob(window.data)')==exported
                print('PASS inserted quad mesh exports true OBJ faces, excludes source, and survives project reopen')
        if os.environ.get('SCULTA_RETOPO_PAIR')=='1':
            click('preview')
            expect(page.locator('#toast')).to_contain_text('Multiple surfaces')
            click('pair')
            expect(page.locator('#cage-report')).to_contain_text('192/192 quads')
            if with_uv:
                if with_sets:
                    page.evaluate("()=>pairRegions.get(pairView.selectedObject.geometry).ids[0]=7")
                    click('pair-textured')
                    expect(page.locator('#toast')).to_contain_text('Source face sets changed')
                    expect(scene.filter(has_text='TorusQA-paired')).to_have_count(0)
                    page.evaluate("()=>pairRegions.get(pairView.selectedObject.geometry).ids[0]=3")
                    click('pair')
                if with_materials:
                    page.evaluate("()=>pairView.selectedObject.geometry.groups.forEach(g=>g.materialIndex=1-g.materialIndex)")
                    click('pair-textured')
                    expect(page.locator('#toast')).to_contain_text('Source material groups changed')
                    page.evaluate("()=>pairView.selectedObject.geometry.groups.forEach(g=>g.materialIndex=1-g.materialIndex)")
                    click('pair')
                click('pair-textured')
                paired=scene.filter(has_text='TorusQA-paired')
                expect(paired).to_have_count(1)
                page.tap('#undo-button')
                expect(paired).to_have_count(0)
                expect(scene.filter(has_text='TorusQA')).to_have_count(1)
                page.tap('#redo-button')
                expect(paired).to_have_count(1)
                page.evaluate('window.data=null')
                page.select_option('#export-format','scultaproject')
                page.tap('#export-button')
                page.wait_for_function('()=>!!window.data')
                page.evaluate("()=>window.onNativeImport('Paired-UV.scultaproject','',window.data)")
                expect(paired).to_have_count(1)
                if with_sets:
                    assert page.evaluate('''()=>{
                      const a=pairView.modelRoot.getObjectByName('TorusQA'),b=pairView.modelRoot.getObjectByName('TorusQA-paired');
                      const src=pairRegions.get(a.geometry)?.ids,dst=pairRegions.get(b.geometry)?.ids;
                      if(!src||!dst||src.length!==384||dst.length!==384||new Set(dst).size!==2)return false;
                      const key=(g,i)=>Array.from({length:3},(_,k)=>{
                        const idx=g.index.getX(i*3+k),p=g.attributes.position;
                        return [p.getX(idx),p.getY(idx),p.getZ(idx)].join(',');
                      }).sort().join(';');
                      const labels=new Map(Array.from(src,(id,i)=>[key(a.geometry,i),id]));
                      return dst.every((id,i)=>id===labels.get(key(b.geometry,i)))&&
                        a.userData.scultaMask?.length===b.userData.scultaMask?.length&&
                        b.userData.scultaMask?.every((w,i)=>w===a.userData.scultaMask[i]);
                    }'''), 'The paired copy lost or reassigned authored masks/face sets.'
                    print('PASS paired copy preserves exact authored face sets and masks, including after reopen')
                page.evaluate('window.data=null')
                page.select_option('#export-format','glb')
                page.tap('#export-button')
                page.wait_for_function('()=>!!window.data')
                import base64,json
                raw=base64.b64decode(page.evaluate('window.data'))
                doc=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')])
                src=next(n for n in doc['nodes'] if n.get('name')=='TorusQA')
                dst=next(n for n in doc['nodes'] if n.get('name')=='TorusQA-paired')
                for node in (src,dst):
                    prims=doc['meshes'][node['mesh']]['primitives']
                    assert len(prims)==(2 if with_materials else 1)
                    assert sum(doc['accessors'][prim['indices']]['count'] for prim in prims)==192*6
                    for prim,channel in zip(prims,[1,0] if with_materials else [1]):
                        assert prim['attributes']['TEXCOORD_0']>=0 and prim['attributes']['TEXCOORD_1']>=0
                        tex=doc['materials'][prim['material']]['pbrMetallicRoughness']['baseColorTexture']
                        assert tex.get('texCoord',0)==channel
                if with_materials:
                    assert page.evaluate("""()=>{
                      const a=pairView.modelRoot.getObjectByName('TorusQA'),b=pairView.modelRoot.getObjectByName('TorusQA-paired');
                      const mats=m=>m.material.map(x=>[x.color.getHexString(),x.map.channel]);
                      const groups=m=>m.geometry.groups.map(g=>[g.start,g.count,g.materialIndex]);
                      return a.isMesh&&b.isMesh&&JSON.stringify(mats(a))===JSON.stringify(mats(b))&&
                        JSON.stringify(groups(a))===JSON.stringify(groups(b));
                    }""")
                    print('PASS two material slots and both UV sets survive paired copy, editing history and project reopen')
                if file:=os.environ.get('SCULTA_PAIRED_GLB'):
                    Path(file).write_bytes(raw)
                assert not errors,errors
                print('PASS paired torus retains both UV sets and UV1 material without touching the source')
                if os.environ.get('SCULTA_PAIRED_QUAD_OBJ')=='1':
                    paired.tap()
                    page.evaluate('window.data=null')
                    page.select_option('#export-format','quadobj')
                    page.tap('#export-button');page.wait_for_function('()=>!!window.data')
                    lines=page.evaluate('atob(window.data)').splitlines()
                    uv=[float(line.split()[1]) for line in lines if line.startswith('vt ')]
                    faces=[line for line in lines if line.startswith('f ')]
                    assert len(faces)==192 and all(len(f.split())==5 and f.count('/')==4 for f in faces)
                    if with_materials:
                        vertex_count=sum(line.startswith('v ') for line in lines)
                        assert len(uv)==vertex_count*2
                        assert abs(min(uv[:vertex_count])-.28)<1e-6 and abs(max(uv[:vertex_count])-.72)<1e-6
                        assert min(uv[vertex_count:])==0 and max(uv[vertex_count:])==1
                        slot=None
                        for line in lines:
                            if line.startswith('usemtl '):
                                slot=line.split()[-1]
                                assert slot in ('Sculta_Material_1','Sculta_Material_2')
                            if line.startswith('f '):
                                assert slot
                                assert all((int(c.split('/')[-1])<=vertex_count)==(slot=='Sculta_Material_1') for c in line.split()[1:])
                        if file:=os.environ.get('SCULTA_PAIRED_MATERIAL_OBJ'):Path(file).write_text('\n'.join(lines)+'\n')
                        print('PASS grouped Quad OBJ uses UV0 and UV1 on the correct named material slots')
                    else:
                        assert abs(min(uv)-.28)<1e-6 and abs(max(uv)-.72)<1e-6
                        print('PASS Quad OBJ exports UV1 when it is the base texture coordinate set')

            else:
                click('apply');click('export')
                assert page.evaluate("atob(window.data).split(String.fromCharCode(10)).filter(s=>s.startsWith('f ')).length")==192
                if file:=os.environ.get('SCULTA_PAIRED_OBJ'):
                    Path(file).write_text(page.evaluate('atob(window.data)'))
                click('undo')
                previous='658/658 quads' if os.environ.get('SCULTA_RETOPO_VOXEL')=='1' else '0/0 quads'
                expect(page.locator('#cage-report')).to_contain_text(previous)
                print('PASS paired a non-convex torus into quads without filling its hole')
    pair_five=os.environ.get('SCULTA_RETOPO_PAIR_FIVE')=='1'
    if os.environ.get('SCULTA_RETOPO_PAIR_RECLAIM')=='1' or pair_five:
        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        page.evaluate('''async (five)=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const geometry=new T.BufferGeometry();
          if(five){
           let x=0;const p=[];
           for(const [i,gap] of [0,1,1,2,1,2,1,1].entries()){x+=gap;p.push(x,i%2,0);}
           geometry.setAttribute('position',new T.Float32BufferAttribute(p,3));
           geometry.setIndex(Array.from({length:6},(_,i)=>i%2?[i,i+1,i+2]:[i+1,i,i+2]).flat());
          }else{
          geometry.setAttribute('position',new T.Float32BufferAttribute([
            .89,.46,0,-.06,1,0,-.72,.7,0,-.92,-.38,0,.03,-1,0,.88,-.48,0
          ],3));
          geometry.setIndex([0,1,2,0,2,3,0,3,4,0,4,5]);
          }
          const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({side:T.DoubleSide}));
          mesh.name='PatchQA';
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          await window.onNativeImport('PatchQA.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
        }''',pair_five)
        page.tap('#run-button')
        scene.filter(has_text='PatchQA').first.tap()
        if not page.locator('#cage-panel').is_visible():
            page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):
            page.tap('#cage-panel details > summary')
        click('pair')
        count=3 if pair_five else 2
        expect(page.locator('#cage-report')).to_contain_text(f'{count}/{count} quads')
        click('apply');click('export')
        assert page.evaluate("atob(window.data).split(String.fromCharCode(10)).filter(s=>s.startsWith('f ')).length")==count
        if file:=os.environ.get('SCULTA_PAIRED_PATCH_OBJ'):
            Path(file).write_text(page.evaluate('atob(window.data)'))
        click('undo')
        expect(page.locator('#cage-report')).to_contain_text('0/0 quads')
        assert not errors,errors
        print(f'PASS paired {count*2} triangles into {count} quads via local reassignment')
    if os.environ.get('SCULTA_TEXTURED_VOXEL_CAGE')=='1' or os.environ.get('SCULTA_UNTEXTURED_CAGE_PAINT')=='1':
        paint_only=os.environ.get('SCULTA_UNTEXTURED_CAGE_PAINT')=='1'
        new_name='UVAtlasBox-painted-quads' if paint_only else 'UVAtlasBox-textured-quads'
        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        with_rgba=os.environ.get('SCULTA_CAGE_VERTEX_COLORS')=='1'
        with_mask=os.environ.get('SCULTA_CAGE_PROJECT_MASK')=='1'
        with_sets=os.environ.get('SCULTA_CAGE_PROJECT_SETS')=='1'
        render_packet=os.environ.get('SCULTA_CAGE_RENDER_PACKET')=='1'
        project_materials=os.environ.get('SCULTA_CAGE_PROJECT_MATERIALS')=='1'
        if render_packet:
            page.evaluate('''async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const {BufferGeometry}=await import('/vendor/three/build/three.module.js');
              const make=ScultaViewport.prototype.makeProjectedQuadCage;
              ScultaViewport.prototype.makeProjectedQuadCage=function(source,data,...args){
                const methods=['computeVertexNormals','computeBoundingBox','computeBoundingSphere'];
                const old=methods.map(name=>BufferGeometry.prototype[name]);
                let mainCalls=0;
                methods.forEach((name,i)=>BufferGeometry.prototype[name]=function(...params){
                  if(this.attributes.position?.array===data.positions)mainCalls++;
                  return old[i].apply(this,params);
                });
                try{
                  const mesh=make.call(this,source,data,...args),geom=mesh.geometry;
                  window.cageRenderPacket={mainCalls,index:geom.index.array.constructor.name,
                    normals:geom.attributes.normal.array===data.normals,hasBounds:!!geom.boundingBox&&!!geom.boundingSphere};
                  return mesh;
                }finally{methods.forEach((name,i)=>BufferGeometry.prototype[name]=old[i]);}
              };
            }''')
        if with_mask or with_sets or project_materials:
            page.evaluate('''async({withMask,withSets,paintOnly,newName,projectMaterials})=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const {regions}=await import('/js/regions.mjs');
              window.qaCageRegions=regions;
              window.qaCageProjectionName=newName;
              const method=paintOnly?'captureQuadCagePaint':'captureQuadCageTexture';
              const original=ScultaViewport.prototype[method];
              ScultaViewport.prototype[method]=function(mesh,...args){
                window.qaCageView=this;
                const p=mesh.geometry.attributes.position;
                if(projectMaterials){
                  if(!Array.isArray(mesh.material)){
                    const alternate=mesh.material.clone();alternate.color.set('#57a090');
                    if(alternate.map){alternate.map=alternate.map.clone();alternate.map.channel=0;}
                    mesh.material.color.set('#c87d42');mesh.material=[mesh.material,alternate];
                  }
                  const g=mesh.geometry;g.clearGroups();
                  g.addGroup(0,g.index.count/2,0);g.addGroup(g.index.count/2,g.index.count/2,1);
                  if(mesh.material[1].map)mesh.material[1].map.channel=0;
                }
                if(withMask)mesh.userData.scultaMask=Float32Array.from({length:p.count},(_,i)=>(p.getX(i)+1)/2);
                if(withSets)regions.set(mesh.geometry,{ids:Uint8Array.from({length:mesh.geometry.index.count/3},(_,i)=>1+Math.floor(i/2)),
                  selected:2,hidden:new Set([6]),only:false});
                const captured=original.call(this,mesh,...args);
                if(window.qaCageStale==='mask')mesh.userData.scultaMask[0]=.123;
                if(window.qaCageStale==='sets')regions.get(mesh.geometry).ids[0]=42;
                if(window.qaCageStale==='materials')mesh.geometry.groups.forEach(g=>g.materialIndex=1-g.materialIndex);
                if(window.qaCageStale==='channel')mesh.material[1].map.channel=1;
                return captured;
              };
            }''',{'withMask':with_mask,'withSets':with_sets,'paintOnly':paint_only,'newName':new_name,'projectMaterials':project_materials})
        page.evaluate('''async({rgba,paintOnly})=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const geometry=new T.BoxGeometry(2,2,2),material=new T.MeshStandardMaterial();
          const atlas=document.createElement('canvas');atlas.width=48;atlas.height=8;
          const ctx=atlas.getContext('2d');
          const uv1=geometry.attributes.uv.clone();
          for(const [i,color] of ['#aa4747','#b8ad53','#44745c','#435494','#604182','#b77844'].entries()){
            ctx.fillStyle=color;ctx.fillRect(8*i,0,8,8);
            for(let v=4*i;v<4*(i+1);v++)uv1.setX(v,(i+.08+.84*uv1.getX(v))/6);
          }
          if(!paintOnly){geometry.setAttribute('uv1',uv1);material.map=new T.CanvasTexture(atlas);material.map.channel=1;}
          if(rgba){
            const p=geometry.attributes.position,colors=[];
            for(let i=0;i<p.count;i++)colors.push((p.getX(i)+1)*.5,(p.getY(i)+1)*.5,.35,.2+(p.getZ(i)+1)*.25);
            geometry.setAttribute('color',new T.Float32BufferAttribute(colors,4));
            material.vertexColors=true;material.transparent=true;
          }
          const mesh=new T.Mesh(geometry,material);mesh.name='UVAtlasBox';
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          await window.onNativeImport('UVAtlasBox.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
        }''',{'rgba':with_rgba,'paintOnly':paint_only})
        page.tap('#run-button');scene.filter(has_text='UVAtlasBox').first.tap()
        if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):page.tap('#cage-panel details > summary')
        click('voxel')
        expect(page.locator('#cage-report')).to_contain_text('1536/1536 quads')
        click('apply')
        new=scene.filter(has_text=new_name)
        project_action='paint' if paint_only else 'texture'
        for stale in (['mask'] if with_mask else [])+(['sets'] if with_sets else [])+(['materials'] if project_materials else [])+(['channel'] if project_materials and not paint_only else []):
            page.evaluate('stale=>window.qaCageStale=stale',stale)
            click(project_action)
            expect(page.locator('#toast')).to_contain_text('Source attributes changed')
            expect(new).to_have_count(0)
        page.evaluate('window.qaCageStale=null')
        click(project_action)
        expect(new).to_have_count(1)
        if render_packet:
            packet=page.evaluate('window.cageRenderPacket')
            assert packet=={'mainCalls':0,'index':'Uint16Array','normals':True,'hasBounds':True},packet
            print('PASS projected cage uses worker normals, bounds and compact indices without a main-thread geometry pass')
        expect(scene.filter(has_text='UVAtlasBox')).to_have_count(2)
        page.tap('#undo-button');expect(new).to_have_count(0)
        page.tap('#redo-button');expect(new).to_have_count(1)
        if with_sets:
            read_sets='''()=>{
              const mesh=qaCageView.modelRoot.getObjectByName(window.qaCageProjectionName);
              const {ids,selected,hidden,only}=qaCageRegions.get(mesh.geometry);
              return {ids:Array.from(ids),selected,hidden:Array.from(hidden),only};
            }'''
            face_sets=page.evaluate(read_sets)
            ids=face_sets['ids']
            assert len(ids)==1536*2 and set(ids)==set(range(1,7))
            assert ids[::2]==ids[1::2] and face_sets['selected']==2
            assert not face_sets['hidden'] and not face_sets['only']
        if with_mask:
            read_mask='''()=>{
              const mesh=qaCageView.modelRoot.getObjectByName(window.qaCageProjectionName);
              const p=mesh.geometry.attributes.position,mask=mesh.userData.scultaMask;
              const color=mesh.geometry.attributes.color;
              return {mask:Array.from(mask),expected:Array.from({length:p.count},(_,i)=>(p.getX(i)+1)*.5),
                projectedColor:color&&Array.from({length:p.count},(_,i)=>color.getX(i))};
            }'''
            masks=page.evaluate(read_mask)
            assert len(masks['mask'])==len(masks['expected'])>1500
            error=max(abs(x-y) for x,y in zip(masks['mask'],masks['expected']))
            assert min(masks['mask'])==0 and max(masks['mask'])==1
            assert error<.076,error # Projection is onto the source, not the rounded cage coordinate.
            assert sum(abs(x-y)<.005 for x,y in zip(masks['mask'],masks['expected']))>1000
            if with_rgba:assert masks['mask']==masks['projectedColor']
        if project_materials:
            read_projected_materials="""()=>{
              const m=qaCageView.modelRoot.getObjectByName(window.qaCageProjectionName);
              return {materials:m.material.map(x=>x.color.getHexString()),groups:m.geometry.groups,
                indices:Array.from(m.geometry.index.array)};
            }"""
            projected_materials=page.evaluate(read_projected_materials)
            assert projected_materials['materials']==['c87d42','57a090']
            assert [g['materialIndex'] for g in projected_materials['groups']]==[0,1]
            assert sum(g['count'] for g in projected_materials['groups'])==1536*6
            assert all(g['count']%6==0 for g in projected_materials['groups'])
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        page.evaluate("()=>window.onNativeImport('Textured-Quad-Box.scultaproject','',window.data)")
        expect(new).to_have_count(1)
        if project_materials:
            assert page.evaluate(read_projected_materials)==projected_materials
            print('PASS projected cage keeps two whole-panel materials and exact project reopening')
        if with_sets:
            assert page.evaluate(read_sets)==face_sets
            print('PASS cage face sets retain whole quad labels, reject stale labels, and reopen exactly')
        if with_mask:
            assert page.evaluate(read_mask)==masks
            print('PASS cage mask projection, stale mask refusal, undo/redo and exact reopening')
        page.evaluate('window.data=null')
        page.select_option('#export-format','glb')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        import base64,json
        raw=base64.b64decode(page.evaluate('window.data'))
        doc=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')])
        dst=next(n for n in doc['nodes'] if n.get('name')==new_name)
        primitives=doc['meshes'][dst['mesh']]['primitives']
        assert len(primitives)==(2 if project_materials else 1)
        prim=primitives[0]
        if paint_only:
            assert not any(key.startswith('TEXCOORD') for key in prim['attributes'])
            assert 'baseColorTexture' not in doc['materials'][prim['material']]['pbrMetallicRoughness']
        else:
            assert prim['attributes']['TEXCOORD_0']>=0 and prim['attributes']['TEXCOORD_1']>=0
            channels=[doc['materials'][p['material']]['pbrMetallicRoughness']['baseColorTexture'].get('texCoord',0) for p in primitives]
            assert channels==([1,0] if project_materials else [1])
        assert sum(doc['accessors'][p['indices']]['count'] for p in primitives)==1536*6
        if with_rgba:
            assert doc['accessors'][prim['attributes']['COLOR_0']]['type']=='VEC4'
            assert doc['materials'][prim['material']]['alphaMode']=='BLEND'
        if file:=os.environ.get('SCULTA_TEXTURED_CAGE_GLB'):
            Path(file).write_bytes(raw)
        new.tap()
        page.evaluate('window.data=null')
        page.select_option('#export-format','quadobj')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        assert page.evaluate("atob(window.data).split(String.fromCharCode(10)).filter(s=>s.startsWith('f ')&&s.split(' ').length===5).length")==1536
        assert not errors,errors
        print('PASS '+('untextured paint' if paint_only else 'projected UV1 atlas')+' on a new editable voxel cage, with undo/redo, reopen and GLB/Quad OBJ export')
    thumbs=os.environ.get('SCULTA_RETOPO_THUMB_DETAIL')=='1'
    heavy=thumbs and os.environ.get('SCULTA_RETOPO_THUMB_HEAVY')=='1'
    high_detail=thumbs or os.environ.get('SCULTA_RETOPO_HIGH_DETAIL_BODY')=='1'
    if os.environ.get('SCULTA_RETOPO_DETAIL_BODY')=='1' or high_detail:
        density,quad_count=('64',2404 if heavy else 2198) if thumbs else ('64',2306) if high_detail else ('36',684)
        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        page.evaluate('''async ({thumbs,bodyType})=>{
          const T=await import('/vendor/three/build/three.module.js');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const {createCharacter}=await import('/js/character-workflow.mjs');
          const b=createCharacter({bodyType,detailHands:thumbs,facialDetails:false,hair:{strands:2}}).meshes[0];
          const geometry=new T.BufferGeometry();
          geometry.setAttribute('position',new T.BufferAttribute(b.positions,3));
          geometry.setIndex(new T.BufferAttribute(b.indices,1));
          geometry.computeVertexNormals();
          const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color:'#687f91'}));mesh.name='DetailHumanoid';
          const data=new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true}));
          const encoded=btoa(Array.from(data,b=>String.fromCharCode(b)).join(''));
          if(thumbs)window.thumbSource=encoded;
          await window.onNativeImport('DetailHumanoid.glb','model/gltf-binary',encoded);
        }''',{'thumbs':thumbs,'bodyType':'heavy' if heavy else 'average'})
        if thumbs and (file:=os.environ.get('SCULTA_RETOPO_THUMB_SOURCE')):
            Path(file).write_bytes(base64.b64decode(page.evaluate('window.thumbSource')))
        page.tap('#run-button')
        scene.filter(has_text='DetailHumanoid').first.tap()
        if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):page.tap('#cage-panel details > summary')
        page.select_option('#cage-voxel-density',density)
        click('voxel')
        expect(page.locator('#cage-report')).to_contain_text(f'{quad_count}/{quad_count} quads')
        if file:=os.environ.get('SCULTA_DETAIL_BODY_SCREENSHOT'):
            page.tap('[data-view=front]')
            page.locator('#viewport-canvas').screenshot(path=file)
        click('apply');click('export')
        data=page.evaluate('atob(window.data)')
        assert len([line for line in data.splitlines() if line.startswith('f ')])==quad_count
        if file:=os.environ.get('SCULTA_DETAIL_BODY_OBJ'):
            Path(file).write_text(data)
        click('insert')
        expect(scene.filter(has_text='QuadCage')).to_have_count(1)
        expect(scene.filter(has_text='DetailHumanoid')).to_have_count(1)
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        if file:=os.environ.get('SCULTA_DETAIL_BODY_PROJECT'):
            import base64
            Path(file).write_bytes(base64.b64decode(page.evaluate('window.data')))
        page.evaluate("()=>window.onNativeImport('Detail-Body-Quads.scultaproject','',window.data)")
        expect(scene.filter(has_text='QuadCage')).to_have_count(1)
        assert not errors,errors
        print(f'PASS {density}-cell grid created {quad_count} editable quads on an intact thin-limbed humanoid'+(' with modeled thumbs' if thumbs else ''))
    thumb_rig=os.environ.get('SCULTA_RETOPO_THUMB_RIG')=='1'
    athletic_fit=os.environ.get('SCULTA_DETAIL_RIG_ATHLETIC_FIT')=='1'
    high_rig=athletic_fit or thumb_rig or os.environ.get('SCULTA_RETOPO_HIGH_DETAIL_BODY_RIG')=='1'
    if os.environ.get('SCULTA_DETAIL_BODY_RIG')=='1' or high_rig:
        density,quad_count=('64',2198) if thumb_rig else ('64',2074) if athletic_fit else ('64',2306) if high_rig else ('36',684)
        if os.environ.get('SCULTA_DETAIL_RIG_PROFILE')=='1':
            page.evaluate("""async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const prepare=ScultaViewport.prototype.captureRetopoRig;
              ScultaViewport.prototype.captureRetopoRig=function(...args){
                const begin=performance.now();
                try{return prepare.apply(this,args);}
                finally{window.cageBindMainTime=performance.now()-begin;}
              };
            }""")

        page.wait_for_selector('#run-button:enabled')
        page.once('dialog',lambda d:d.accept())
        page.evaluate('''async ({thumbs,athletic})=>{
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const {createCharacter,rigCharacter,animateCharacter}=await import('/js/character-workflow.mjs');
          const {buildCharacterExport}=await import('/js/character-workflow-export.mjs');
          const {root,clips}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({
            name:'RiggedDetail',bodyType:athletic?'athletic':'average',detailHands:thumbs,facialDetails:false,hair:{strands:2}
          }))));
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:clips}));
          await window.onNativeImport('Rigged-Detail.glb','model/gltf-binary',btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
        }''',{'thumbs':thumb_rig,'athletic':athletic_fit})
        page.tap('#run-button')
        scene.filter(has_text='Body').first.tap()
        page.select_option('#workspace','sculpt')
        expect(page.locator('#cage-rest-copy')).to_be_enabled()
        page.tap('#cage-rest-copy')
        rest=scene.filter(has_text='Body-rest-copy')
        expect(rest).to_have_count(1)
        rest.tap()
        if not page.locator('#cage-panel').is_visible():page.tap('#cage-toggle')
        if not page.locator('#cage-panel details').first.evaluate('e=>e.open'):page.tap('#cage-panel details > summary')
        page.select_option('#cage-voxel-density',density)
        if os.environ.get('SCULTA_DETAIL_RIG_SURFACE_FIT')=='1':
            page.check('#cage-voxel-surface')
        click('voxel')
        expect(page.locator('#cage-report')).to_contain_text(f'{quad_count}/{quad_count} quads')
        if os.environ.get('SCULTA_DETAIL_RIG_SURFACE_FIT')=='1':
            expect(page.locator('#toast')).to_contain_text('Cage fitted closer')
        click('apply')
        expect(page.locator('[data-cage=insert-rig]')).to_be_enabled()
        worker_skin=os.environ.get('SCULTA_DETAIL_RIG_WORKER')=='1'
        if worker_skin:
            page.evaluate("""async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const capture=ScultaViewport.prototype.captureRetopoRig;
              ScultaViewport.prototype.captureRetopoRig=function(mesh,...args){
                const result=capture.call(this,mesh,...args);
                if(window.cageSkinMode==='stale')this.retopoRigSource(mesh)[0].geometry.attributes.skinWeight.needsUpdate=true;
                return result;
              };
              window.cageSkinJobs=0;
              const post=Worker.prototype.postMessage;
              Worker.prototype.postMessage=function(data,...args){
                if(data?.skin){
                  window.cageSkinJobs++;
                  if(window.cageSkinMode==='malformed'){
                    queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{skin:{skinWeights:new Float32Array(4)}}})));
                    return;
                  }
                }
                return post.call(this,data,...args);
              };
            }""")
            for mode,text in [('malformed','Invalid projected skin weights'),('stale','Source attributes changed')]:
                page.evaluate('mode=>window.cageSkinMode=mode',mode)
                click('insert-rig')
                expect(page.locator('#toast')).to_contain_text(text)
                expect(scene.filter(has_text='QuadCage-rig')).to_have_count(0)
            page.evaluate('window.cageSkinMode=null')
        click('insert-rig')
        copy=scene.filter(has_text='QuadCage-rig')
        if os.environ.get('SCULTA_DETAIL_RIG_PROFILE')=='1':
            print('High-detail bind main-thread capture (ms):',page.evaluate('cageBindMainTime'),flush=True)
        expect(copy).to_have_count(1)
        if worker_skin:
            assert page.evaluate('cageSkinJobs')==3,'Reject two bad replies and run a fresh dense-weight job.'
            print('PASS worker rejects malformed and stale skin transfers atomically',flush=True)
        page.select_option('#workspace','animate')
        copy.tap()
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')
        page.evaluate('window.data=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        import base64,json
        if file:=os.environ.get('SCULTA_DETAIL_RIG_PROJECT'):
            Path(file).write_bytes(base64.b64decode(page.evaluate('window.data')))
        page.evaluate("()=>window.onNativeImport('Rigged-Detail-Quads.scultaproject','',window.data)")
        expect(copy).to_have_count(1)
        copy.tap()
        pick=page.locator('#imported-clip')
        cage_clip=pick.locator('option').filter(has_text='wave · cage')
        expect(cage_clip).to_have_count(1)
        pick.select_option(cage_clip.get_attribute('value'))
        page.select_option('#rig-bone','shoulder.L')
        page.fill('#animation-time','0.6')
        assert abs(float(page.locator('#rig-rotate-z').input_value()))>30
        if os.environ.get('SCULTA_DETAIL_RIG_COMPRESSED_FACES')=='1':
            if not page.locator("#character").evaluate("e=>e.open"):page.tap("#character > summary")
            page.evaluate("""async()=>{
              const {ScultaViewport}=await import('/js/viewport.mjs');
              const describe=ScultaViewport.prototype.describeRig;
              ScultaViewport.prototype.describeRig=function(...args){
                if(this.selectedObject?.name==='QuadCage-rig')window.cagePoseView=this;
                return describe.apply(this,args);
              };
            }""")
            page.select_option('#rig-bone','elbow.L')
            page.evaluate("""()=>{
              const view=window.cagePoseView,mesh=view?.selectedObject;
              if(!mesh)throw Error('Fitted cage was not selected.');
              const elbow=mesh.skeleton.bones.find(b=>b.userData.scultaBoneId==='elbow.L'||b.name==='elbow.L');
              if(!elbow)throw Error('No left elbow on fitted cage.');
              window.cageDiagnosticElbow=elbow;window.cageDiagnosticRotation=elbow.quaternion.clone();
              elbow.rotation.z+=100*Math.PI/180;
            }""")
            page.tap('[data-joint=inspect]')
            import re
            expect(page.locator('#joint-info')).to_have_text(re.compile(r'[1-9]\d* compressed faces.*[1-9]\d* marked vertices'))
            page.evaluate('()=>cageDiagnosticElbow.quaternion.copy(cageDiagnosticRotation)')
            print('PASS fitted cage pose audit flags strongly compressed faces on the live rig',flush=True)
        if os.environ.get('SCULTA_DETAIL_RIG_COMPRESSED_CLIP')=='1':
            import re
            if not page.locator('#character').evaluate('e=>e.open'):page.tap('#character > summary')
            old=page.input_value('#animation-time')
            page.tap('[data-joint=scan]')
            expect(page.locator('#joint-scan-info')).to_have_text(re.compile(r'Peak at.*\d+ compressed faces.*no edits made'))
            assert page.input_value('#animation-time')==old
            info=page.locator('#joint-scan-info').text_content()
            peak=float(re.search(r'Peak at ([0-9.]+) s',info)[1])
            page.tap('[data-joint=scan-peak]')
            assert abs(float(page.input_value('#animation-time'))-peak)<.012
            expect(page.locator('#joint-info')).to_contain_text('compressed faces')
            if os.environ.get('SCULTA_DETAIL_RIG_STALE_CLIP')=='1':
                page.evaluate("""async()=>{
                  const {ScultaViewport}=await import('/js/viewport.mjs');
                  const describe=ScultaViewport.prototype.describeRig;
                  ScultaViewport.prototype.describeRig=function(...args){
                    if(this.selectedObject?.name==='QuadCage-rig')window.staleCageView=this;
                    return describe.apply(this,args);
                  };
                }""")
                page.select_option('#rig-bone','elbow.L')
                page.fill('#animation-time','0.44')
                unchanged=page.input_value('#animation-time')
                page.evaluate("""()=>{
                  const view=window.staleCageView;
                  if(!view)throw Error('Fitted cage not captured.');
                  view.selectedObject.geometry.attributes.skinWeight.needsUpdate=true;
                  document.querySelector('[data-joint=scan-peak]').click();
                }""")
                assert page.input_value('#animation-time')==unchanged,'A stale peak must not move the playhead.'
                expect(page.locator('[data-joint=scan-peak]')).to_be_hidden()
                page.tap('[data-joint=scan]')
                page.evaluate("""()=>window.staleCageView.selectedObject.geometry.attributes.skinWeight.needsUpdate=true""")
                expect(page.locator('#joint-scan-info')).to_contain_text('rig changed')
                expect(page.locator('[data-joint=scan-peak]')).to_be_hidden()
                print('PASS cage scan cancels on weight edits and refuses stale peak seeks',flush=True)
            if os.environ.get('SCULTA_DETAIL_RIG_STALE_CHANNEL')=='1':
                page.evaluate("""async()=>{
                  const {ScultaViewport}=await import('/js/viewport.mjs'),old=ScultaViewport.prototype.describeRig;
                  ScultaViewport.prototype.describeRig=function(...args){
                    if(this.selectedObject?.name==='QuadCage-rig')window.channelView=this;
                    return old.apply(this,args);
                  };
                }""")
                page.select_option('#rig-bone','elbow.R')
                page.fill('#animation-time','0.44')
                unchanged=page.input_value('#animation-time')
                page.evaluate("""()=>{
                  const track=window.channelView.importedAction.getClip().tracks[0];
                  const old=track.values[0];track.values[0]+=0.02;
                  document.querySelector('[data-joint=scan-peak]').click();
                  track.values[0]=old;
                }""")
                assert page.input_value('#animation-time')==unchanged,'An edited animation channel must invalidate the old peak.'
                expect(page.locator('[data-joint=scan-peak]')).to_be_hidden()
                page.tap('[data-joint=scan]')
                expect(page.locator('[data-joint=scan-peak]')).to_be_visible()
                print('PASS edits to imported channel values invalidate the old peak and allow rescanning',flush=True)
            print('PASS fitted wave audit reports compression and seeks only when requested',flush=True)
        page.evaluate('window.data=null')
        page.select_option('#export-format','glb')
        page.tap('#export-button');page.wait_for_function('()=>!!window.data')
        data=base64.b64decode(page.evaluate('window.data'))
        doc=json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
        cages=next(n for n in doc['nodes'] if n.get('name')=='QuadCage-rig')
        assert sum(doc['accessors'][p['indices']]['count'] for p in doc['meshes'][cages['mesh']]['primitives'])==quad_count*6
        original=next(n for n in doc['nodes'] if n.get('name')=='Body' and 'skin' in n)
        a=set(doc['skins'][original['skin']]['joints'])
        b=set(doc['skins'][cages['skin']]['joints'])
        assert len(a)==len(b)==17 and a.isdisjoint(b)
        assert {c['target']['node'] for c in next(a for a in doc['animations'] if a['name']=='wave · cage')['channels']}<=b
        assert {c['target']['node'] for c in next(a for a in doc['animations'] if a['name']=='wave')['channels']}<=a
        if file:=os.environ.get('SCULTA_DETAIL_RIG_GLB'):Path(file).write_bytes(data)
        if file:=os.environ.get('SCULTA_DETAIL_RIG_FBX'):
            page.fill('#animation-time','0')
            page.evaluate('window.data=null')
            page.select_option('#export-format','binaryfbx')
            page.tap('#export-button');page.wait_for_function('()=>!!window.data')
            fbx=base64.b64decode(page.evaluate('window.data'))
            assert fbx.count(b'Skin\0\x01Deformer')==2
            Path(file).write_bytes(fbx)

        assert not errors,errors
        print(f'PASS {quad_count}-quadrilateral humanoid cage retains independent 17-bone skin and a scrubbed copy of the wave'+(' with modeled thumbs' if thumb_rig else ''))
