"""Actual offscreen GPU compute context loss, deterministic fallback and cleanup."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox','--disable-dev-shm-usage'])
 page=b.new_page()
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 # Empty same-origin document: actual compute uses real WebGL, no viewport
 # context or performance assumptions; current app film integration separately tested.
 page.route('**/qa-empty',lambda route:route.fulfill(status=200,content_type='text/html',body='<html><body></body></html>'))
 page.goto(f'http://127.0.0.1:{server.server_port}/qa-empty')
 report=page.evaluate('''async()=>{
 const {createParticleKernel}=await import('/js/gap18-particle-gpu.mjs');
 const {createSystem,preset}=await import('/js/particles-core.mjs');
 const canvas=new OffscreenCanvas(1,1),gl=canvas.getContext('webgl2'),kernel=createParticleKernel({gl});
 const config={...preset('dust','ContextLossDust'),rate:80,max:150,bursts:[{time:0,count:100}],trail:3,seed:43};
 const cpu=createSystem(config),gpu=createSystem(config,{integrate:kernel});
 for(let i=0;i<3;i++){cpu.step(1/48);gpu.step(1/48);}
 if(kernel.metrics().gpuSteps!==3)throw Error('Actual GPU context required.');
 gl.getExtension('WEBGL_lose_context').loseContext();
 for(let i=0;i<5;i++){cpu.step(1/48);gpu.step(1/48);}
 const metrics=kernel.metrics();
 if(metrics.gpuSteps!==3||metrics.cpuSteps!==5)throw Error('Expected five CPU steps after actual loss.');
 const a=cpu.particles(),b=gpu.particles();
 if(a.length!==b.length)throw Error('Lost particles.');
 let error=0;
 for(let i=0;i<a.length;i++){
  if(a[i].alpha!==b[i].alpha||a[i].trail.length!==b[i].trail.length)throw Error('Lifetime/trail data altered.');
  for(let k=0;k<3;k++)error=Math.max(error,Math.abs(a[i].position[k]-b[i].position[k]));
 }
 kernel.dispose();kernel.dispose();
 if(error>2e-5)throw Error('Context fallback parity: '+error);
 return {...metrics,live:a.length,error};
 }''')
 print(report);assert not errors,errors
 b.close()
server.shutdown()
