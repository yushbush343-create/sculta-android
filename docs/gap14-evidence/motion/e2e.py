import os,base64,functools,http.server,json,shutil,threading,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
S=Path(__file__).parent; out=S/'out'
import urllib.request,urllib.error
WPORT=int(os.environ['WPORT'])
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def forward(self):
        body=self.rfile.read(int(self.headers.get('Content-Length') or 0)) or None
        h={k:v for k,v in self.headers.items() if k.lower() in ('authorization','content-type','content-range','range','x-content-sha256','x-chunk-sha256','upload-offset')}
        req=urllib.request.Request(f'http://127.0.0.1:{WPORT}'+self.path[len('/ai-worker'):],data=body,headers=h,method=self.command)
        try: r=urllib.request.urlopen(req,timeout=120)
        except urllib.error.HTTPError as e: r=e
        data=r.read();self.send_response(r.status)
        for k,v in r.headers.items():
            if k.lower() not in ('content-length','server','date','connection','transfer-encoding'):self.send_header(k,v)
        self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
    def do_GET(self):
        return self.forward() if self.path.startswith('/ai-worker/') else super().do_GET()
    def do_POST(self):self.forward()
    def do_PUT(self):self.forward()
    def do_DELETE(self):self.forward()
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=str(S/'app')))
threading.Thread(target=srv.serve_forever,daemon=True).start()
# track dump from real editor state; NaN count and local rotation angles
TRACKS="""()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject);const o=[...s.tracks.values()].map(t=>[t.objectId,t.keyframes.map(k=>[k.time,k.transform.position,k.transform.quaternion])]);o.sort((a,b)=>a[0]<b[0]?-1:1);return o}"""
PROMPTS={'walk':'a person walks forward','wave':'waves with the right hand'};results={};import os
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
        wa=panel.locator('details').filter(has=page.locator('summary',has_text='Worker & automation')).first;openit(wa)
        wa.get_by_placeholder('Worker token').fill(os.environ['TOKEN']);wa.get_by_label('Allow files to be processed by this exact worker').check()
        wa.get_by_role('button',name='Connect worker').tap();page.wait_for_timeout(1500)
        openit(mo)
        page.evaluate("()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid);}")
        mo.get_by_label('Local motion prompt').fill(PROMPTS[name]);mo.get_by_label('Worker motion seed').fill('1')
        mo.get_by_role('button',name='Generate motion on worker').tap()
        page.wait_for_function("()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>/workerArtifact|rror|Cancel|no available|failed/.test(p.textContent))",timeout=180000)
        print('apply',mo.locator('pre').text_content()[:900] if 'workerArtifact' not in mo.locator('pre').text_content() else json.loads(mo.locator('pre').text_content())['workerArtifact'])
        r={'apply':mo.locator('pre').text_content()}
        applied=page.evaluate(TRACKS)
        hist=page.evaluate("()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject);const n=s.tracks.size;v.stepHistory('undo');const u=s.tracks.size;v.stepHistory('redo');return [n,u,s.tracks.size]}")
        r['history']=hist
        mo.get_by_role('button',name='Check combined rig deformation').tap()
        page.wait_for_function("()=>/vertices/.test([...document.querySelectorAll('#gap14-root pre')].map(p=>p.textContent).join())")
        r['diagnose']=mo.locator('pre').text_content()
        # frames from the real viewport
        dur=page.evaluate("()=>Math.max(...[...window.__gap14.view().riggedMeshes.values()][0].tracks.values().map(t=>t.keyframes.at(-1).time))")
        r['duration']=dur
        page.evaluate("()=>{document.querySelector('#gap14-panel').open=false;window.scrollTo(0,0)}")
        print('cam',page.evaluate("()=>{const v=window.__gap14.view(),c=v.camera,o=v.controls;if(!c||!o)return false;o.target.set(0,.8,1.2);c.position.set(6.5,2.2,1.2);c.lookAt(o.target);o.update();v.requestRender?.();return true}"))
        for i in range(8):
            page.evaluate("t=>window.__gap14.view().seekAnimation(t)",dur*i/7);page.wait_for_timeout(400)
            page.locator('canvas').first.screenshot(path=str(out/f'{name}_worker_f{i}.png'))
        # edit one keyframe through the approved MCP tools, then undo
        page.evaluate('()=>window.__gap14.view().seekAnimation(0)')
        page.select_option('#mcp-access','review')
        def call(n,args):
            page.evaluate("([n,a])=>{window.reply=null;window.__scultaMcpDispatch('sculta_'+n,a,'t')}",[n,args])
            page.wait_for_function("()=>window.reply||document.querySelector('#mcp-review').open")
            if page.evaluate('!window.reply'):page.tap('#mcp-approve')
            page.wait_for_function('()=>window.reply!==null');x=page.evaluate('window.reply');assert x['ok'],x;return x.get('result')
        bone=page.evaluate("()=>{const s=[...window.__gap14.view().riggedMeshes.values()][0];const b=s.rig.bones.find(b=>/forearm|elbow|lower.?arm/i.test(b.id+' '+b.name))||s.rig.bones[5];console.log(s.rig.bones.map(x=>x.id+':'+x.name).join());return b.id}")
        t=round(dur/2,2)
        page.evaluate('t=>window.__gap14.view().seekAnimation(t)',t)
        before=page.evaluate(TRACKS)
        call('pose',{'bone':bone,'x':0,'y':0,'z':40});call('keyframe',{'target':'bone','time':t})
        edited=page.evaluate(TRACKS);r['edit_changed']=edited!=before
        try: page.evaluate("()=>window.__gap14.view().stepHistory('undo')");r['main_undo_after_key_edit']='applied'
        except Exception as ex: r['main_undo_after_key_edit']=str(ex).splitlines()[0]
        r['edit_survives_main_undo']=page.evaluate(TRACKS)==edited
        call('rollback',{})
        page.evaluate("()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid)}")
        und=page.evaluate(TRACKS);r['rollback_restored']=und==before
        def near(x,y):return [a[0] for a in x]==[a[0] for a in y] and max((abs(u-w) for a,c in zip(x,y) for k,l in zip(a[1],c[1]) for u,w in zip([k[0],*k[1],*k[2]],[l[0],*l[1],*l[2]])),default=0)
        r['rollback_maxDelta']=near(und,before)
        page.evaluate('t=>window.__gap14.view().seekAnimation(t)',t)
        call('pose',{'bone':bone,'x':0,'y':0,'z':40});call('keyframe',{'target':'bone','time':t});edited=page.evaluate(TRACKS)
        # persistence: project export then re-import
        page.evaluate('window.lastExport=null');page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport')
        data=page.evaluate('window.lastExport.data')
        page.evaluate("b=>window.onNativeImport('m.scultaproject','application/octet-stream',b)",data)
        page.wait_for_timeout(3000);page.wait_for_function('()=>!window.__gap14.busy()')
        page.evaluate("()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid)}")
        after=page.evaluate(TRACKS)
        maxd=0.0;same=[x[0] for x in after]==[x[0] for x in edited]
        for a,c in zip(after,edited):
            if len(a[1])!=len(c[1]):same=False;continue
            for k,l in zip(a[1],c[1]):
                for u,w in zip([k[0],*k[1],*k[2]],[l[0],*l[1],*l[2]]):maxd=max(maxd,abs(u-w))
        r['reload']={'sameShape':same,'maxDelta':maxd}
        import math
        r['nonfinite']=sum(1 for _,ks in applied for k in ks for v in [k[0],*k[1],*k[2]] if not isinstance(v,(int,float)) or not math.isfinite(v))
        r['tracks']=len(applied);r['errors']=errors
        results[name]=r;page.close();print(name,json.dumps({k:v for k,v in r.items() if k not in('apply','diagnose')}),flush=True)
        (out/f'{name}_worker.result.json').write_text(json.dumps(r,indent=1))
    b.close()
srv.shutdown()
