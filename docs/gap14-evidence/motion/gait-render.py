import base64,functools,http.server,json,shutil,threading,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
S=Path(__file__).parent; out=S/'out'
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=str(S/'app')))
threading.Thread(target=srv.serve_forever,daemon=True).start()
# track dump from real editor state; NaN count and local rotation angles
TRACKS="""()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject);const o=[...s.tracks.values()].map(t=>[t.objectId,t.keyframes.map(k=>[k.time,k.transform.position,k.transform.quaternion])]);o.sort((a,b)=>a[0]<b[0]?-1:1);return o}"""
results={};import os
FEET=bool(os.environ.get('FEET'));JSON=bool(os.environ.get('JSON'));SUF='_feet' if FEET else ''
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium') or '/opt/pw-browsers/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    for name in sys.argv[1:]:
        page=b.new_page(has_touch=True,is_mobile=True,viewport={'width':390,'height':844});page.set_default_timeout(120000)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('console',lambda m:print('BONES',m.text) if 'hips' in m.text.lower() else None);page.on('dialog',lambda d:d.accept())
        page.add_init_script('window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b},completeMcpRequest:(id,result)=>window.reply=JSON.parse(result)}')
        page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
        page.wait_for_function("()=>window.__gap14 && document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/)")
        page.locator('#workspace').select_option('all')
        panel=page.locator('#gap14-panel')
        def openit(el):
            if not el.evaluate('(e)=>e.open'):el.locator('summary').first.tap()
        openit(panel)
        ch=panel.locator('details').filter(has=page.locator('summary',has_text='Characters & cleanup')).first;openit(ch)
        ch.get_by_label('Preset').select_option('Investigator')
        ch.get_by_label('Editable control values').fill('{"surface":"0","height":1.82,"rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}')
        ch.get_by_role('button',name='Create rigged character').tap()
        page.wait_for_function("()=>window.__gap14.view()?.modelRoot?.getObjectByName('Body')?.isSkinnedMesh&&window.__gap14.view().riggedMeshes.size>0&&!window.__gap14.busy()")
        mo=panel.locator('details').filter(has=page.locator('summary',has_text='Rig & motion')).first;openit(mo)
        page.evaluate("()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid);}")
        mo.get_by_label('Review external SprongMotion-format BVH').check()
        if JSON: mo.get_by_label('Review external SprongMotion-format BVH').uncheck()
        if FEET: mo.get_by_label('Lock feet during walk/reference').check()
        mo.get_by_label('Reference BVH, GLB, FBX').set_input_files(str(out/(name+('.json' if JSON else '.bvh'))))
        mo.get_by_role('button',name='Retarget reference motion').tap()
        page.wait_for_function("()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>/external-format-compatible|tracks|rror/.test(p.textContent))")
        T=lambda i:page.evaluate("t=>{const v=window.__gap14.view();v.seekAnimation(t);const s=[...v.riggedMeshes.values()][0];v.modelRoot.updateMatrixWorld(true);return ['hips','foot.L','foot.R','knee.L','knee.R','hip.L','hip.R'].map(n=>{const e=s.bones.get(n).matrixWorld.elements;return [e[12],e[13],e[14]]})}",i/20)
        rows=[T(i) for i in range(80)]
        json.dump(rows,open(out/(name+'.world.json'),'w'))
        page.evaluate("()=>{document.querySelector('#gap14-panel').open=false;window.scrollTo(0,0)}")
        for k,i in enumerate(range(6,30,2)):
            z=rows[i][0][2]
            page.evaluate("([t,z])=>{const v=window.__gap14.view(),c=v.camera,o=v.controls;v.seekAnimation(t);o.target.set(0,.85,z);c.position.set(3.6,1.2,z);o.update();v.requestRender?.()}",[i/20,z]);page.wait_for_timeout(700)
            page.locator('canvas').first.screenshot(path=str(out/f'{name}_g{k}.png'))
        print('errors',errors);page.close()
    b.close()
srv.shutdown()
