"""Actual WebGL2 transform-feedback, worker fallback/parity and WASM boundary benchmark."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 result=page.evaluate('''async()=>{
  const {MeshJobPool,runMeshJob}=await import('/js/gap18-jobs.mjs');
  const {computeGeometryNormals}=await import('/js/gap18-gpu.mjs');
  const {loadSculta}=await import('/engine/sculta-edge.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const n=100,p=new Float32Array((n+1)**2*3),i=new Uint32Array(n*n*6);
  for(let y=0;y<=n;y++)for(let x=0;x<=n;x++)p.set([x/n,y/n,.035*Math.sin(x/n*5)*Math.cos(y/n*8)],3*(y*(n+1)+x));
  for(let y=0,k=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+1,d=c+1;i.set([a,b,d,a,d,c],k);k+=6;}
  const pool=new MeshJobPool({size:1});const input={positions:p,indices:i},cpu=runMeshJob('normals',input);
  let gpu,elapsed=[];for(let j=0;j<3;j++){const start=performance.now();gpu=await pool.submit('normals-gpu',input);elapsed.push(performance.now()-start);}
  let maxError=0;for(let k=0;k<cpu.normals.length;k++)maxError=Math.max(maxError,Math.abs(cpu.normals[k]-gpu.normals[k]));
  assert(gpu.backend==='webgl2-hybrid','GPU fell back; actual kernel required');
  assert(maxError<1e-5&&gpu.radius===cpu.radius&&p.byteLength>0&&i.byteLength>0,'GPU/CPU result mismatch');
  const fallback=await computeGeometryNormals(input,{kernel:null});assert(fallback.backend==='cpu'&&fallback.normals.every((v,k)=>v===cpu.normals[k]),'CPU fallback parity');
  const control=new AbortController(),pending=pool.submit('normals-gpu',input,{signal:control.signal});control.abort();
  try{await pending;throw Error('Cancelled GPU result was published');}catch(e){assert(e.name==='AbortError','Cancellation mismatch');}pool.dispose();
  const engine=await loadSculta(await fetch('/engine/sculta.wasm')),code=Array.from({length:30},(_,j)=>'part'+j+' = box(1,1,1) | move('+(j*2)+',0,0)');
  function run(batch){const session=engine.createSession();const start=performance.now();let last,bytes;
    try{for(const entry of batch?[code.join('\\n')]:code){last=session.eval(entry,{strict:true});assert(last.parts,'Engine result missing');}
      const inspect=session.inspect();const evalMs=performance.now()-start;const exportStart=performance.now();
      bytes=session.exportSceneBytes('glb');return {evalMs,exportMs:performance.now()-exportStart,parts:Object.keys(inspect.parts).length,bytes:bytes.length};}
    finally{session.free();}}
  run(true);run(false);
  const batched=[],individual=[];for(let j=0;j<5;j++){const a=run(true),b=run(false);assert(a.parts===30&&b.parts===30&&a.bytes===b.bytes,'WASM batch geometry diverged');batched.push(a);individual.push(b);}
  const median=(list,key)=>list.map(x=>x[key]).sort((a,b)=>a-b)[2];
  return {faces:i.length/3,vertices:p.length/3,gpuBackend:gpu.backend,maxError,gpuWorkerMedianMs:elapsed.sort((a,b)=>a-b)[1],
    wasm:{operations:30,individualCalls:30,batchCalls:1,batchedEvalMs:median(batched,'evalMs'),individualEvalMs:median(individual,'evalMs'),batchExportMs:median(batched,'exportMs'),individualExportMs:median(individual,'exportMs'),bytes:batched[0].bytes}};
 }''')
 # Exercise the actual user-facing control on an authored static mesh.
 page.locator('.scene-item').last.tap()
 page.locator('#performance').evaluate('(node)=>node.open=true')
 page.locator('#perf-geometry-compute').tap()
 page.wait_for_function("()=>document.querySelector('#perf-geometry-compute-report').textContent.includes('Original geometry unchanged.')",timeout=30000)
 report=page.locator('#perf-geometry-compute-report').text_content()
 assert 'WebGL2 hybrid' in report,report
 print(result,report);assert not errors,errors
 b.close()
server.shutdown()
