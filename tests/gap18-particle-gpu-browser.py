"""Real GPU film particle integration and Jolt boundary read parity."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 report=page.evaluate('''async()=>{
  const {createParticleKernel}=await import('/js/gap18-particle-gpu.mjs');
  const {createSystem,preset}=await import('/js/particles-core.mjs');
  const J=await (await import('/vendor/jolt/jolt.mjs')).default();
  const {createWorld}=await import('/js/physics-core.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const config={...preset('dust','GroomDust'),max:500,rate:120,trail:3,seed:43,duration:1,gravity:[0,-1,0],drag:.3,bursts:[{time:0,count:250}]};
  const gpu=createParticleKernel(),cpuSystem=createSystem(config),gpuSystem=createSystem(config,{integrate:gpu});
  let maxError=0,cpuMs=0,gpuMs=0;
  function compare(a,b){
    assert(a.length===b.length,'particle count differs');
    for(let i=0;i<a.length;i++){
      assert(a[i].size===b[i].size&&a[i].alpha===b[i].alpha&&a[i].trail.length===b[i].trail.length,'life/trail timing differs');
      for(let k=0;k<3;k++)maxError=Math.max(maxError,Math.abs(a[i].position[k]-b[i].position[k]));
      for(let j=0;j<a[i].trail.length;j++){
       assert(a[i].trail[j].alpha===b[i].trail[j].alpha,'trail alpha differs');
       for(let k=0;k<3;k++)maxError=Math.max(maxError,Math.abs(a[i].trail[j].position[k]-b[i].trail[j].position[k]));
      }
    }
  }
  for(let i=0;i<12;i++){
    let t=performance.now();cpuSystem.step(1/48);cpuMs+=performance.now()-t;
    t=performance.now();gpuSystem.step(1/48);gpuMs+=performance.now()-t;
    compare(cpuSystem.particles(),gpuSystem.particles());
  }
  assert(gpu.metrics().gpuSteps===12&&gpu.metrics().cpuSteps===0&&maxError<2e-5,'GPU parity '+JSON.stringify({maxError,metrics:gpu.metrics()}));
  const metrics=gpu.metrics();gpu.dispose();
  const offscreen=new OffscreenCanvas(1,1),gl=offscreen.getContext('webgl2');
  const lostKernel=createParticleKernel({gl}),lostCPU=createSystem(config),lostGPU=createSystem(config,{integrate:lostKernel});
  lostCPU.step(1/48);lostGPU.step(1/48);
  assert(lostKernel.metrics().gpuSteps===1,'context-loss setup failed');
  gl.getExtension('WEBGL_lose_context').loseContext();
  lostCPU.step(1/48);lostGPU.step(1/48);
  assert(lostKernel.metrics().cpuSteps===1,'lost context did not fall back');
  compare(lostCPU.particles(),lostGPU.particles());lostKernel.dispose();
  assert(maxError<2e-5,'Fallback changed particle simulation');
  const cfg={fps:120,bodies:[{id:'Body',position:[0,3,0]},{id:'Ground',motion:'static',position:[0,-.5,0],size:[20,.5,20]}]};
  function replay(targeted){
   const world=createWorld(J,cfg),positions=[];let readMs=0;
   try{for(let i=0;i<240;i++){world.step();const begin=performance.now();positions.push(targeted?world.transform('Body'):world.transforms().get('Body'));readMs+=performance.now()-begin;}
    return {poses:positions,readMs,metrics:world.readMetrics()};}finally{world.dispose();}
  }
  const a=replay(false),c=replay(true);assert(JSON.stringify(a.poses)===JSON.stringify(c.poses),'Jolt transforms changed');
  assert(a.metrics.wasmCalls===4320&&c.metrics.wasmCalls===2160,'Incorrect boundary calls');
  return {particles:{maxError,cpuMs,gpuMs,live:gpuSystem.count,...metrics},jolt:{all:a.metrics,targeted:c.metrics,allReadMs:a.readMs,targetedReadMs:c.readMs}};
 }''')
 print(report,flush=True)
 # Existing authored film exporter must actually select and execute the GPU
 # backend. No generated soundtrack: no tracks are attached.
 page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b;window.exportName=n;}}")
 page.select_option('#workspace','render')
 page.tap('#effects summary')
 page.select_option('#fx-preset','dust')
 page.select_option('#fx-particleBackend','gpu')
 page.select_option('#fx-collider','box')
 page.fill('#fx-last','2')
 page.locator('#fx-last').blur()
 page.tap('#fx-export')
 page.wait_for_function('()=>!document.querySelector("#render-progress").open&&!!window.bytes',timeout=120000)
 status=page.locator('#fx-status').inner_text()
 assert 'WebGL2 particles' in status and 'GPU / 0 CPU steps' in status and 'Jolt' in status,status
 print(status,flush=True)
 # Real AVI written by editor, not mere read-only metric; inspect RIFF header.
 import base64
 data=base64.b64decode(page.evaluate('window.bytes'))
 assert data[:4]==b'RIFF' and data[8:12]==b'AVI ' and len(data)>4000
 Path('/tmp/sculta-gap18-gpu-particles-test.avi').write_bytes(data)
 assert not errors,errors
 b.close()
server.shutdown()
