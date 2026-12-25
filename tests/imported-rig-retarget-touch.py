"""Actual editor retarget from conventional GLB skin/clip to a different editable rig."""
from pathlib import Path
import base64,functools,http.server,json,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=s.serve_forever,daemon=True).start();out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader']);page=b.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept());page.add_init_script('window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,data},completeMcpRequest:(id,data)=>window.reply=JSON.parse(data)}')
 page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');print('Editor ready',flush=True)
 page.select_option('#mcp-access','review')
 def call(name,args=None,review=None,ok=True):
  page.evaluate("([name,args])=>{window.reply=null;window.__scultaMcpDispatch('sculta_'+name,args,'test')}",[name,args or {}])
  if review:
   page.wait_for_function("()=>window.reply||document.querySelector('#mcp-review').open");assert page.is_visible('#mcp-review'),page.evaluate('window.reply');page.tap('#mcp-'+review)
  page.wait_for_function('()=>window.reply!==null');r=page.evaluate('window.reply');assert r['ok']==ok,r;return r.get('result')
 glb=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');const {bytesToBase64}=await import('/js/core.mjs');
  const root=new T.Scene(),g=new T.BoxGeometry(.5,1,.5,1,4,1),n=g.attributes.position.count,ids=new Uint16Array(n*4),w=new Float32Array(n*4);
  for(let i=0;i<n;i++){ids[i*4]=g.attributes.position.getY(i)>.2?2:g.attributes.position.getY(i)>-.2?1:0;w[i*4]=1;}g.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(w,4));
  const source=new T.SkinnedMesh(g,new T.MeshStandardMaterial());source.name='ThirdParty';root.add(source);
  const hips=new T.Bone(),middle=new T.Bone(),head=new T.Bone();hips.name='root';hips.position.y=-.5;middle.name='bone-2';middle.position.y=.5;head.name='bone-3';head.position.y=.5;source.add(hips);hips.add(middle);middle.add(head);source.updateMatrixWorld(true);source.bind(new T.Skeleton([hips,middle,head]));
  const target=new T.Mesh(new T.BoxGeometry(.5,2,.5,1,4,1),new T.MeshStandardMaterial());target.name='Target';target.position.x=2;root.add(target);
  const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/3);
  const clip=new T.AnimationClip('ThirdPartyWalk',1,[new T.VectorKeyframeTrack(hips.uuid+'.position',[0,1],[0,-.5,0,0,-.5,1]),new T.QuaternionKeyframeTrack(middle.uuid+'.quaternion',[0,1],[0,0,0,1,...q.toArray()])]);
  return bytesToBase64(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]})));
 }''')
 page.evaluate("b=>window.onNativeImport('ThirdParty.glb','model/gltf-binary',b)",glb);page.tap('#run-button');page.wait_for_selector('#run-button:enabled');print('Imported two meshes',flush=True)
 def meshid(name):return next(i['id'] for i in call('scene')['items'] if i['name']==name)
 source=meshid('ThirdParty');call('select',{'id':meshid('Target')},'approve');call('rig',{'kind':'chain'},'approve');print('Target rigged',flush=True)
 args={'sourceMeshId':source,'clipIndex':0,'sampleRate':30};result=call('rig_retarget',args,'approve');assert result['sourceClip']=='ThirdPartyWalk' and result['mappedCount']==3,result;print('Transferred imported clip',flush=True)
 def exp(fmt):
  page.evaluate('window.lastExport=null');page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport');return base64.b64decode(page.evaluate('window.lastExport.data'))
 project=exp('scultaproject');page.evaluate("b=>window.onNativeImport('Retarget.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode())
 data=exp('glb');size=int.from_bytes(data[12:16],'little');doc=json.loads(data[20:20+size]);assert len(doc['skins'])==2 and len(doc['animations'])>=2,[a['name'] for a in doc['animations']];(out/'retarget.glb').write_bytes(data)
 binary=exp('binaryfbx');assert b'ThirdPartyWalk\0\x01AnimStack' in binary and b'Timeline\0\x01AnimStack' in binary;(out/'retarget.fbx').write_bytes(binary)
 assert not errors,errors;print('PASS actual imported conventional skeletal source to editable target, project reopen and two clips GLB/FBX',flush=True);b.close()
s.shutdown()
