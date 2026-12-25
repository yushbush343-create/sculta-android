# Real app in headless Chromium: its own job client -> real worker -> validation -> surface bake.
import serve,os,sys,json,time,secrets,subprocess,threading,functools,http.server,urllib.request,urllib.error,pathlib,hashlib,base64
from playwright.sync_api import sync_playwright
S=pathlib.Path('/path/to/scratch');wt=pathlib.Path('/path/to/checkout')
token=secrets.token_urlsafe(32)
env=dict(os.environ,SCULTA_AI_TOKEN=token,SCULTA_SDXL_LICENSE_ACCEPTED='1',SCULTA_SDXL_SNAPSHOT=str(S/'dl/snapshot'),SCULTA_AI_ALLOW_CPU='1')
srv=subprocess.Popen([str(S/'venv/bin/python'),str(wt/'ai-worker/server.py'),'--root',str(S/'data'),'--port','8791'],env=env,cwd=str(wt),stdout=open(S/'server-editor.log','w'),stderr=subprocess.STDOUT)
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def translate_path(self,path):return serve.translate(path,super().translate_path(path))
    def forward(self):
        n=int(self.headers.get('Content-Length') or 0)
        head={k:v for k,v in self.headers.items() if k.lower() in('authorization','content-type','content-range','range')}
        r=urllib.request.Request('http://127.0.0.1:8791'+self.path[len('/ai-worker'):],data=self.rfile.read(n) if n else None,method=self.command,headers=head)
        try:x=opener.open(r,timeout=120)
        except urllib.error.HTTPError as e:x=e
        body=x.read();self.send_response(x.status)
        for k in('Content-Type','Content-Range','Content-Length'):
            if x.headers.get(k):self.send_header(k,x.headers[k])
        self.end_headers();self.wfile.write(body)
    def do_GET(self):
        return self.forward() if self.path.startswith('/ai-worker/') else None if serve.route(self) else super().do_GET()
    do_POST=do_PUT=forward
web=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(wt/'app/src/main/assets')));threading.Thread(target=web.serve_forever,daemon=True).start()
try:
    for _ in range(60):
        try:opener.open(urllib.request.Request('http://127.0.0.1:8791/v1/health',headers={'Authorization':'Bearer '+token}),timeout=60);break
        except OSError:time.sleep(1)
    with sync_playwright() as p:
        b=p.chromium.launch(args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=b.new_page(viewport={'width':390,'height':844});page.set_default_timeout(0)
        page.on('console',lambda m:print('console',m.text[:200],flush=True))
        page.goto(f'http://127.0.0.1:{web.server_port}/blank.html')
        t=time.time()
        r=page.evaluate("""async(token)=>{
 const {createAiJobClient}=await import('/js/ai-jobs.mjs'),{workerMaterialPreview}=await import('/js/ai-texture.mjs'),T=await import('/vendor/three/build/three.module.js');
 const {pairedSeamMetrics}=await import('/js/ai-texture-seams.mjs');
 const jobs=createAiJobClient({project:()=>'texture-evidence'});jobs.configure({url:'/ai-worker',token,consent:true});
 const g=new T.BoxGeometry(1,1,1),uv=g.attributes.uv;for(let f=0;f<6;f++)for(let v=0;v<4;v++){const i=f*4+v;uv.setXY(i,(f%3+.04+.92*uv.getX(i))/3,((f/3|0)+.04+.92*uv.getY(i))/2);}
 let id;const set=await workerMaterialPreview({project:()=>'texture-evidence',jobs},{prompt:'weathered red brick wall with grey mortar',seed:7,geometry:g},{consent:true,onJob:x=>id=x,onStatus:s=>{if(s.state==='failed')console.log(s.error)}});
 const bytes=await jobs.download(id,'basecolor.png');
 const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 return {sha256:hex,method:set.method,surface:set.surfaceMetrics,diffuse:set.artifactMetrics,seam:pairedSeamMetrics(g,set).channels.map,provenance:set.provenance};}""",token)
        r['seconds']=round(time.time()-t)
        (S/'out/editor-run.json').write_text(json.dumps(r,indent=1));print(json.dumps(r),flush=True)
        b.close()
finally:srv.terminate();srv.wait(timeout=30)
