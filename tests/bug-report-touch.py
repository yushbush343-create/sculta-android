"""Bug report regressions in the running editor: Reset/Open prompts, hard-edge face moves, rig tools on the real model, engine recovery."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(60000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 dialogs=[];answer={'ok':False}
 def on_dialog(d):
  dialogs.append(d.message);d.accept() if answer['ok'] else d.dismiss()
 page.on('dialog',on_dialog)
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item');page.select_option('#workspace','all')
 fixture=page.evaluate("""async()=>{
  const T=await import('/vendor/three/build/three.module.js'),{GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const {createProject,packProject}=await import('/js/project-core.mjs'),{bytesToBase64}=await import('/js/core.mjs');
  const scene=new T.Scene(),mesh=new T.Mesh(new T.BoxGeometry(1,2,1,2,8,2),new T.MeshStandardMaterial());mesh.name='Block';scene.add(mesh);
  const glb=new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}));return bytesToBase64(packProject(createProject({name:'Bug report',script:'box(1,1,1)'},{id:'bug-report'}),glb));
 }""")
 openit="(data)=>window.onNativeImport('bug.scultaproject','',data)"
 name=lambda:page.evaluate("document.querySelector('#project-name').value")
 page.evaluate(openit,fixture);page.wait_for_function("()=>document.querySelector('#project-name').value==='Bug report'")
 page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
 def call(tool,args=None,ok=True):
  page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}",[tool,args or {}])
  page.wait_for_function('()=>window.result!==null')
  reply=page.evaluate('window.result');print(tool,reply['ok'],str(reply.get('error',''))[:200],flush=True);assert reply['ok']==ok,reply
  return reply.get('result')
 mesh=lambda:[x for x in call('ai_scene_query')['items'] if x['type'] in('Mesh','SkinnedMesh')][0]
 page.select_option('#mcp-access','always')
 # Rig tools with no rig on the model must refuse, not edit a demo rig.
 call('select',{'id':mesh()['id']});call('weight_normalize',ok=False);call('skeleton_solve_order',ok=False)
 call('rig',{'kind':'chain'})
 bones=lambda:[x['name'] for x in call('scene')['rig']['bones']]
 before=bones();print(before)
 call('skeleton_rename_bone',{'boneId':call('scene')['rig']['bones'][1]['id'],'name':'RenamedBone'})
 assert 'RenamedBone' in bones(),bones()
 page.evaluate("document.querySelector('#undo-button').click()");page.wait_for_timeout(300);assert bones()==before,bones()
 call('weight_normalize')
 # Reset asks first; No keeps everything.
 count=lambda:page.locator('.scene-item').count()
 items=count();dialogs.clear();page.evaluate("document.querySelector('#reset-button').click()");page.wait_for_timeout(500)
 assert len(dialogs)==1 and 'lost' in dialogs[0] and count()==items,dialogs
 page.evaluate(openit,fixture);page.wait_for_timeout(500);assert len(dialogs)==2,dialogs
 answer['ok']=True;page.evaluate("document.querySelector('#reset-button').click()");page.wait_for_function("()=>!document.querySelector('.scene-item')")
 dialogs.clear();page.evaluate("document.querySelector('#reset-button').click()");page.wait_for_timeout(300);assert not dialogs,dialogs
 # A trapped engine is replaced, so the next build works.
 page.evaluate("async()=>{const m=await import('/engine/sculta-edge.mjs');const real=m.ScultaSession.prototype.eval;m.ScultaSession.prototype.eval=function(...a){m.ScultaSession.prototype.eval=real;throw new WebAssembly.RuntimeError('unreachable')}}")
 build=lambda:page.evaluate("()=>{const e=document.querySelector('#code-editor');e.value='box(1,1,1)';e.dispatchEvent(new Event('input'));document.querySelector('#run-button').click()}")
 build();page.wait_for_function("()=>document.querySelector('#preview-state').textContent==='BUILD FAILED'")
 page.wait_for_selector('#run-button:enabled');assert 'engine restarted' in page.inner_text('body')
 build();page.wait_for_selector('.scene-item',state='attached')
 # A part turned on several axes, with interleaved vertex data, comes back from FBX in the same place.
 gap=page.evaluate("""async()=>{
  const T=await import('/vendor/three/build/three.module.js'),{FBXLoader}=await import('/vendor/three/examples/jsm/loaders/FBXLoader.js'),{ScultaViewport}=await import('/js/viewport.mjs');
  const canvas=document.createElement('canvas'),container=document.createElement('div');document.body.append(container);container.append(canvas);
  const v=new ScultaViewport({container,canvas}),g=new T.BoxGeometry(1,2,3),p=g.attributes.position,n=g.attributes.normal,data=new Float32Array(p.count*6);
  for(let i=0;i<p.count;i++)data.set([p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getY(i),n.getZ(i)],i*6);
  const buffer=new T.InterleavedBuffer(data,6);g.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));g.setAttribute('normal',new T.InterleavedBufferAttribute(buffer,3,3));
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial());mesh.name='Turned';mesh.rotation.set(.5,.7,.9);mesh.position.set(1,2,3);
  v.modelRoot=new T.Group();v.modelRoot.add(mesh);v.scene.add(v.modelRoot);
  const points=root=>{const out=[];root.updateMatrixWorld(true);root.traverse(o=>{if(o.isMesh){const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++)out.push(new T.Vector3().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));}});return out;};
  const want=points(v.modelRoot),bytes=v.exportFbxBytes(),got=points(new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),''));
  v.dispose();container.remove();
  const near=k=>Math.max(...want.map(a=>Math.min(...got.map(b=>a.distanceTo(b.clone().multiplyScalar(k))))));
  return got.length?Math.min(near(1),near(.01),near(100)):-1;
 }""")
 print('FBX gap',gap);assert 0<=gap<1e-3,gap
 assert not errors,errors
 print('PASS: bug report regressions.')
 b.close()
