"""Actual two editable rigs, approved MCP retarget, project reopen, FBX export."""
from pathlib import Path
import base64,functools,http.server,json,os,shutil,sys,threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844});page.set_default_timeout(90000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.add_init_script('window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b},completeMcpRequest:(id,result)=>window.reply=JSON.parse(result)}')
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
    page.select_option('#mcp-access','review')
    def call(name,args=None,review=None,ok=True):
        page.evaluate("([name,args])=>{window.reply=null;window.__scultaMcpDispatch('sculta_'+name,args,'test')}",[name,args or {}])
        if review:
            page.wait_for_function("()=>window.reply||document.querySelector('#mcp-review').open")
            assert page.is_visible('#mcp-review'),page.evaluate('window.reply')
            page.tap('#mcp-'+review)
        page.wait_for_function('()=>window.reply!==null')
        r=page.evaluate('window.reply');assert r['ok']==ok,r;return r.get('result')
    # Actual scene fixture with two independent meshes, then keyframe their native rigs.
    glb=page.evaluate('''async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
      const {bytesToBase64}=await import('/js/core.mjs');
      const root=new T.Scene();for(const [name,height,x] of [['SourceRig',1,0],['TargetRig',2,2]]){
        const mesh=new T.Mesh(new T.BoxGeometry(.5,height,.5,1,4,1),new T.MeshStandardMaterial());mesh.name=name;mesh.position.x=x;root.add(mesh);
      }
      return bytesToBase64(new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true})));
    }''')
    page.evaluate("b=>window.onNativeImport('Retarget.glb','model/gltf-binary',b)",glb);page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    def meshid(name):return next(i['id'] for i in call('scene')['items'] if i['name']==name)
    call('select',{'id':meshid('SourceRig')},'approve');call('rig',{'kind':'chain'},'approve')
    call('pose',{'bone':'bone-2','x':0,'y':0,'z':0},'approve');call('keyframe',{'target':'bone','time':0},'approve')
    call('pose',{'bone':'bone-2','x':0,'y':0,'z':55},'approve');call('keyframe',{'target':'bone','time':1},'approve')
    source=meshid('SourceRig')
    call('select',{'id':meshid('TargetRig')},'approve');call('rig',{'kind':'chain'},'approve')
    args={'sourceMeshId':source,'rootPolicy':'scaled','sampleRate':30}
    assert call('rig_retarget',{**args,'previewOnly':True})['previewOnly']
    call('rig_retarget',args,'reject',False)
    result=call('rig_retarget',args,'approve');assert result['mappedCount']==3 and result['frameCount']==31,result
    call('rig_retarget',args,'approve',False)
    # The approved backup should restore the empty target animation.
    assert call('rollback',{},'approve')['restored']
    source=meshid('SourceRig');call('select',{'id':meshid('TargetRig')},'approve');args['sourceMeshId']=source
    result=call('rig_retarget',args,'approve');assert result['mappedCount']==3
    def get_export(fmt):
        page.evaluate('window.lastExport=null');page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.lastExport')
        return base64.b64decode(page.evaluate('window.lastExport.data'))
    project=get_export('scultaproject')
    page.evaluate("b=>window.onNativeImport('Retarget.scultaproject','application/octet-stream',b)",base64.b64encode(project).decode())
    fb=get_export('binaryfbx');assert b'Timeline\0\x01AnimStack' in fb
    (out/'retarget-editor.fbx').write_bytes(fb)
    data=get_export('glb');size=int.from_bytes(data[12:16],'little');doc=json.loads(data[20:20+size])
    assert len(doc['skins'])==2 and len(doc['animations'])>=1
    (out/'retarget-editor.glb').write_bytes(data)
    assert not errors,errors
    print('PASS actual editor MCP approve/deny/rollback/replace guard, retarget and project reopen, two-skinned-rig GLB/FBX exports')
    b.close()
server.shutdown()
