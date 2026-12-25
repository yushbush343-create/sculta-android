"""Actual WebGL2 sculpt dab, native editor/history/GLB and CPU parity."""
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
 # Actual editor control, not a separate disconnected algorithm.
 page.locator('.scene-item').last.tap()
 page.locator('#performance').evaluate('(node)=>node.open=true')
 page.fill('#perf-gpu-radius','5')
 page.tap('#perf-gpu-sculpt-apply')
 page.wait_for_function("()=>document.querySelector('#perf-gpu-sculpt-report').textContent.includes('Undo to restore.')",timeout=60000)
 assert 'WebGL2 sculpt' in page.locator('#perf-gpu-sculpt-report').text_content(),page.locator('#perf-gpu-sculpt-report').text_content()
 print(page.locator('#perf-gpu-sculpt-report').text_content())
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {ScultaViewport}=await import('/js/viewport.mjs');
  const {applySelectedGPUDab}=await import('/js/gap18-live-gpu-sculpt.mjs');
  const {computeSculptDabGPU}=await import('/js/gap18-sculpt-gpu.mjs');
  const {MeshJobPool}=await import('/js/gap18-jobs.mjs');
  const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:200px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
  const mesh=new T.Mesh(new T.PlaneGeometry(8,8,100,100),new T.MeshStandardMaterial({color:0x488f99}));mesh.name='GPUSculptRoundTrip';view.modelRoot.add(mesh);view.prepareEditableMeshes();view.setSelection(mesh);
  const raw=mesh.geometry.attributes.position.array,baseline=raw.slice(),uv=mesh.geometry.attributes.uv.array.slice(),indices=mesh.geometry.index.array.slice();
  const mask=new Float32Array(raw.length/3);for(let i=0;i<mask.length;i++)mask[i]=i%3===0?1:i%3===1?.5:0;
  mesh.userData.scultaMask=mask;
  const input={positions:baseline,vertexMask:mask,center:[0,0,0],normal:[0,0,1],radius:3,strength:.35,pressure:.8,geometryRadius:5.66};
  const expected=(await computeSculptDabGPU(input,{kernel:null})).positions;
  const before=await view.exportEditedGlb({project:true});
  const report=await applySelectedGPUDab(view,input);
  const changed=raw.slice();
  const maxError=Math.max(...changed.map((v,i)=>Math.abs(v-expected[i])));
  assert(report.backend==='webgl2-sculpt','GPU fallback occurred during actual edit');
  assert(maxError<2e-6 && report.changedVertices>0,'CPU/GPU differing position result');
  assert(mask.every((v,i)=>v!==1||equal(raw.subarray(i*3,i*3+3),baseline.subarray(i*3,i*3+3))),'Protected geometry changed');
  assert(equal(uv,mesh.geometry.attributes.uv.array)&&equal(indices,mesh.geometry.index.array),'UV or topology changed');
  const after=await view.exportEditedGlb({project:true});assert(!equal(before,after),'Authored GLB should change');
  assert(view.stepHistory('undo')==='sculpt'&&equal(raw,baseline),'Undo failed');
  assert(equal(await view.exportEditedGlb({project:true}),before),'Undo export not exact');
  assert(view.stepHistory('redo')==='sculpt'&&equal(raw,changed),'Redo failed');
  assert(equal(await view.exportEditedGlb({project:true}),after),'Redo export not exact');
  const gltf=await new GLTFLoader().parseAsync(after.buffer,'');let restored;gltf.scene.traverse(o=>{if(o.isMesh&&o.name==='GPUSculptRoundTrip')restored=o.geometry.attributes.position.array});
  assert(restored&&equal(restored,changed),'Independent GLB reimport positions changed');
  const controller=new AbortController(),pending=applySelectedGPUDab(view,input,{signal:controller.signal});controller.abort();
  await pending.then(()=>{throw Error('Cancelled edit returned');},e=>assert(e.name==='AbortError','Wrong cancel error: '+e.message));
  assert(equal(raw,changed)&&view.sculptUndoHistory.length===1,'Cancellation changed history or mesh');
  const pool=new MeshJobPool({size:1});let timings=[];
  for(const brush of ['draw','crease'])for(const falloff of ['smooth','linear']){
    const trial={...input,brush,falloff},start=performance.now(),cpu=await computeSculptDabGPU(trial,{kernel:null}),cpuMs=performance.now()-start;
    const t=performance.now(),gpu=await pool.submit('sculpt-dab-gpu',trial),gpuMs=performance.now()-t;
    const error=Math.max(...gpu.positions.map((v,i)=>Math.abs(v-cpu.positions[i])));
    assert(gpu.backend==='webgl2-sculpt'&&error<2e-6,'GPU parity failure '+JSON.stringify({brush,falloff,error,backend:gpu.backend}));
    timings.push({brush,falloff,cpuMs,gpuMs,error});
  }
  pool.dispose();view.dispose();container.remove();return {...report,maxError,vertices:mask.length,triangles:indices.length/3,timings,roundtripBytes:after.length};
 }''')
 print(result);assert not errors,errors
 b.close()
server.shutdown()
