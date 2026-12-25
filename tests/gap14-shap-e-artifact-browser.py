"""Synthetic decoded artifact, real HTTP client and live editor preview/export/reopen.
No model inference. The test-only local endpoint advertises the pinned provider
solely to validate its actual editor route, never as production capability.
"""
import base64, functools, hashlib, http.server, json, os, re, shutil, sys, threading
from pathlib import Path
import numpy as np
from playwright.sync_api import expect, sync_playwright
repo=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(repo/'ai-worker'))
from providers.generation_shap_e import _normalize_mesh, REVISION
assets=repo/'app/src/main/assets'
# Closed octahedron plus an unreferenced outlier; generated via actual
# conversion, not a neural model. Keep fixture clearly labelled.
vertices=np.array([[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[1e4,1e4,1e4]],dtype=np.float32)
faces=np.array([[0,2,4],[2,1,4],[1,3,4],[3,0,4],[2,0,5],[1,2,5],[3,1,5],[0,3,5]],dtype=np.int64)
colors=np.array([[.5,.18,.03],[.5,.18,.03],[.25,.25,.25],[.25,.25,.25],[.03,.5,.18],[.03,.18,.5],[1,1,1]],dtype=np.float32)
doc,metric=_normalize_mesh(vertices,faces,colors,[2,3,4],17)
doc['name']='Synthetic Shap-E artifact fixture'
raw=json.dumps(doc).encode();asset={'name':'asset.mesh.json','kind':'mesh','mime':'application/json','bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
token='local-test-only-token-'+'x'*32
state={'mode':'valid','submitted':None,'downloads':0,'statuses':0}
def status():
    req=state['submitted'];params=req['input']
    o={'provider':'shap-e','model':'openai/shap-e','revision':REVISION,'license':'MIT (model card)','seed':req['seed'],'prompt':params['prompt'],
       'settings':{'weights':REVISION,'device':'cuda','steps':64,'guidance':15,'effectivePrompt':params['prompt']+', '+params['style'],'size':[params[k] for k in ('width','height','depth')]}}
    if state['mode']=='wrong-seed':o['seed']+=1
    return {'id':'fixture-job','state':'succeeded','manifest':{'version':1,'assets':[asset],'provenance':o,'metrics':metric,'warnings':['Synthetic test fixture, not learned inference.']}}
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def json(self,obj,code=200):
        raw=json.dumps(obj).encode();self.send_response(code);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
    def authorize(self):
        if self.headers.get('Authorization')!='Bearer '+token:
            self.json({'error':{'message':'fixture auth required'}},403);return False
        return True
    def do_POST(self):
        if not self.authorize():return
        if self.path!='/ai-worker/v1/jobs':self.send_error(404);return
        req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert req['provider']=='shap-e' and req['operation']=='text-to-3d' and req['consent'] and not req['files']
        state['submitted']=req;self.json({'id':'fixture-job','state':'queued'},202)
    def do_GET(self):
        if not self.path.startswith('/ai-worker/'):return super().do_GET()
        if not self.authorize():return
        if self.path=='/ai-worker/v1/health':
            self.json({'version':1,'providers':[{'id':'shap-e','operations':['text-to-3d'],'available':True,'reason':'synthetic fixture only'}]});return
        if self.path.startswith('/ai-worker/v1/jobs/fixture-job?project='):
            state['statuses']+=1;self.json(status());return
        if self.path.startswith('/ai-worker/v1/jobs/fixture-job/files/asset.mesh.json?project='):
            match=re.fullmatch(r'bytes=(\d+)-(\d+)',self.headers.get('Range',''));assert match
            lo,hi=map(int,match.groups());part=raw[lo:hi+1];state['downloads']+=1
            self.send_response(206);self.send_header('Content-Type','application/json');self.send_header('Content-Range',f'bytes {lo}-{hi}/{len(raw)}');self.send_header('Content-Length',str(len(part)));self.end_headers();self.wfile.write(part);return
        self.send_error(404)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=browser.new_page(is_mobile=True,has_touch=True,viewport={'width':390,'height':844})
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(120000);page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item');page.select_option('#workspace','model')
        page.evaluate('(token)=>window.__gap14.jobs.configure({url:"/ai-worker",token})',token)
        panel=page.locator('#gap14-panel');panel.locator(':scope > summary').tap()
        sec=panel.locator('details').filter(has=page.get_by_text('Create from text',exact=True));sec.locator('summary').tap()
        sec.get_by_role('button',name='Refresh providers').tap();sec.get_by_label('Provider',exact=True).select_option('shap-e')
        sec.get_by_label('Prompt',exact=True).fill('synthetic octahedron')
        for label,val in [('Width','2'),('Height','3'),('Depth','4')]:sec.get_by_label(label,exact=True).fill(val)
        sec.get_by_label('Allow this prompt',exact=False).check()
        start=sec.get_by_role('button',name='Generate preview');apply=sec.get_by_role('button',name='Insert editable mesh')
        before=page.evaluate('window.__gap14.view().modelRoot.children.length')
        state['mode']='wrong-seed';start.tap();expect(sec.locator('output')).to_contain_text('provenance');expect(apply).to_be_disabled()
        assert state['downloads']==0
        state['mode']='valid';start.tap();expect(apply).to_be_enabled()
        expect(sec.locator('output')).to_contain_text('Synthetic test fixture')
        assert page.evaluate('window.__gap14.view().modelRoot.children.length')==before and state['downloads']==1
        apply.tap();expect(sec.locator('output')).to_contain_text('Inserted')
        observe="""()=>{const v=window.__gap14.view(),m=v.modelRoot.children.find(x=>x.userData.scultaProvenance?.prompt==='synthetic octahedron');if(!m)return null;return {p:Array.from(m.geometry.attributes.position.array),colors:Array.from(m.geometry.attributes.color.array),i:Array.from(m.geometry.index.array),origin:m.userData.scultaProvenance,editable:v.topologyByObject.has(m.uuid)};}"""
        inserted=page.evaluate(observe);assert inserted['editable'] and len(inserted['p'])==18 and len(inserted['i'])==24 and inserted['origin']['seed']==17
        assert np.allclose(inserted['colors'],doc['colors'])
        page.evaluate('window.NativeBridge={saveExport:(name,mime,data)=>window.fixtureExport={name,mime,data}}')
        page.select_option('#export-format','scultaproject');page.locator('#export-button').click()
        page.wait_for_function('()=>window.fixtureExport');data=page.evaluate('window.fixtureExport.data')
        old=page.evaluate('window.__gap14.view().modelRoot.uuid')
        page.evaluate("(data)=>window.onNativeImport('synthetic-learned-fixture.scultaproject','',data)",data)
        page.wait_for_function('(old)=>window.__gap14.view().modelRoot.uuid!==old',arg=old)
        page.wait_for_function(observe);restored=page.evaluate(observe);assert restored==inserted,(inserted,restored)
        assert not errors,errors
        print(json.dumps({'inferenceVerified':False,'fixture':'synthetic decoded octahedron','vertices':6,'triangles':8,'actualClientStatusRequests':state['statuses'],'actualAssetDownloads':state['downloads'],'wrongSeedRejectedBeforeDownload':True,'previewInsertedExactlyOnce':True,'projectRoundtripExact':True,'projectBytes':len(base64.b64decode(data))}),flush=True)
        browser.close()
finally:
    server.shutdown();server.server_close()
