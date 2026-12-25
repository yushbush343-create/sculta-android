"""Replay real finished worker jobs through the editor's Create from text UI.

Usage: editor-import.py RESULTS_DIR OUT_DIR NAME...  (RESULTS_DIR/NAME holds status.json and the asset).
The local endpoint replays the real job's manifest and bytes; no inference happens here.
"""
import functools,http.server,json,os,re,shutil,sys,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[3]/'app/src/main/assets'
results,out,names=Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3:]
jobs={n:json.loads((results/n/'status.json').read_text()) for n in names}
current={}
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def send(self,raw,code=200,extra=()):
        self.send_response(code);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)))
        for k,v in extra:self.send_header(k,v)
        self.end_headers();self.wfile.write(raw)
    def job(self):return jobs[current['name']]
    def do_POST(self):
        req=json.loads(self.rfile.read(int(self.headers['Content-Length'])));o=self.job()['manifest']['provenance']
        assert req['provider']=='shap-e' and req['input']['prompt']==o['prompt'] and req['seed']==o['seed']
        self.send(json.dumps({'id':self.job()['id'],'state':'queued'}).encode(),202)
    def do_GET(self):
        if not self.path.startswith('/ai-worker/'):return super().do_GET()
        if self.path=='/ai-worker/v1/health':
            return self.send(json.dumps({'version':1,'providers':[{'id':'shap-e','operations':['text-to-3d'],'available':True,'reason':'replay'}]}).encode())
        if '/files/' in self.path:
            raw=(results/current['name']/'asset.mesh.json').read_bytes()
            lo,hi=map(int,re.fullmatch(r'bytes=(\d+)-(\d+)',self.headers['Range']).groups());part=raw[lo:hi+1]
            return self.send(part,206,[('Content-Range',f'bytes {lo}-{lo+len(part)-1}/{len(raw)}')])
        self.send(json.dumps(self.job()).encode())
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    for name in names:
        current['name']=name;o=jobs[name]['manifest']['provenance'];doc=json.loads((results/name/'asset.mesh.json').read_text())
        page=browser.new_page(viewport={'width':1280,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(240000);page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
        page.wait_for_selector('.scene-item');page.select_option('#workspace','model')
        page.evaluate('()=>window.__gap14.jobs.configure({url:"/ai-worker",token:"replay-token-"+"x".repeat(32)})')
        panel=page.locator('#gap14-panel');panel.locator(':scope > summary').click()
        sec=panel.locator('details').filter(has=page.get_by_text('Create from text',exact=True));sec.locator('summary').click()
        sec.get_by_role('button',name='Refresh providers').click();sec.get_by_label('Provider',exact=True).select_option('shap-e')
        sec.get_by_label('Prompt',exact=True).fill(o['prompt']);sec.get_by_label('Seed').first.fill(str(o['seed']))
        for label,v in zip(('Width','Height','Depth'),o['settings']['size']):sec.get_by_label(label,exact=True).fill(str(v))
        sec.get_by_label('Allow this prompt',exact=False).check()
        sec.get_by_role('button',name='Generate preview').click()
        apply=sec.get_by_role('button',name='Insert editable mesh');expect(apply).to_be_enabled();apply.click();expect(sec.locator('output')).to_contain_text('Inserted')
        r=page.evaluate("""(q)=>{const v=window.__gap14.view(),m=v.modelRoot.children.find(x=>x.userData.scultaProvenance?.prompt===q);
          return {vertices:m.geometry.attributes.position.count,triangles:m.geometry.index.count/3,editable:v.topologyByObject.has(m.uuid)}}""",o['prompt'])
        assert r['editable'] and r['vertices']==len(doc['positions'])//3 and r['triangles']==len(doc['indices'])//3 and not errors,(r,errors)
        page.screenshot(path=str(out/f'editor-{name}.png'));print(name,json.dumps(r),flush=True);page.close()
    browser.close()
server.shutdown()
