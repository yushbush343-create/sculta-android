"""Actual mobile-sized browser regression: source conflicts, transactional invalid bundle,
stable project IDs and native addon consent. Uses original fixture from gap1519-blender-fixture.py.
"""
from pathlib import Path
import base64, functools, http.server, os, shutil, sys, threading
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
data=base64.b64encode(Path(sys.argv[1]).read_bytes()).decode('ascii')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(90000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    def imp(name,payload):
        page.evaluate("([n,b])=>window.onNativeImport(n,'application/octet-stream',b)",[name,payload])
    def source_state():
        return page.evaluate("""async()=>{const {openSourceStore,sha256}=await import('./js/gap16-storage.mjs');
          const s=await openSourceStore();try{return Object.fromEntries(await Promise.all((await s.names()).map(async n=>[n,await sha256(await s.get(n))])));}finally{s.close();}}""")
    imp('Existing.glb',data);page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    original=source_state()
    assert len(original)==1
    def make_bundle(kind):
        return page.evaluate("""async ([kind,raw])=>{
          const {createProject,serializeProject,packProject}=await import('./js/project-core.mjs');
          const {createProjectBundle}=await import('./js/gap16-storage.mjs');
          const {base64ToBytes,bytesToBase64}=await import('./js/core.mjs');
          const source=base64ToBytes(raw),p=createProject({name:'Injected project',script:'item=load("New.glb")'},{id:'injected-project'});
          let projectBytes=new TextEncoder().encode(serializeProject(p));
          let assets=[{label:'New.glb',bytes:source}];
          if(kind==='conflict'){
             // Content differs but represents a valid self-contained GLB: mutate a JSON name byte
             const altered=source.slice();const docLen=new DataView(altered.buffer).getUint32(12,true);
             const text=new TextDecoder().decode(altered.subarray(20,20+docLen));
             const offset=text.indexOf('Bench');if(offset<0)throw Error('fixture name missing');altered[20+offset]=88;
             assets.push({label:'Existing.glb',bytes:altered});
          }
          if(kind==='invalid-scene')projectBytes=packProject(p,new Uint8Array([103,108,84,70])); // valid outer package, invalid GLB
          return bytesToBase64(await createProjectBundle(projectBytes,{assets,projectId:p.id}));
        }""",[kind,data])
    code=page.input_value('#code-editor')
    imp('Conflict.scultabundle',make_bundle('conflict'))
    assert 'conflict' in page.inner_text('#toast').lower(),page.inner_text('#toast')
    assert source_state()==original and page.input_value('#code-editor')==code
    print('PASS exact-name different-hash bundle refuses entire source publication')
    imp('Broken.scultabundle',make_bundle('invalid-scene'))
    assert 'error' in page.locator('#toast').get_attribute('class'),page.inner_text('#toast')
    assert source_state()==original,('source publication remained after invalid scene',source_state())
    assert page.input_value('#code-editor')==code
    print('PASS malformed scene bundled with valid resource leaves source store and script unchanged')

    def save_project_id():
        page.evaluate('window.lastExport=null');page.select_option('#export-format','scultaproject');page.tap('#export-button')
        for _ in range(600):
            if page.evaluate('!!window.lastExport'):break
            page.wait_for_timeout(100)
        assert page.evaluate('!!window.lastExport')
        return page.evaluate("""async()=>{const {unpackProject}=await import('./js/project-core.mjs');const {base64ToBytes}=await import('./js/core.mjs');return unpackProject(base64ToBytes(window.lastExport.data)).project.id}""")
    first=save_project_id();second=save_project_id()
    assert first==second
    payload=page.evaluate('window.lastExport.data')
    imp('same.scultaproject',payload)
    assert save_project_id()==first
    print('PASS stable project identity across repeated saves/reopen')

    addon=page.evaluate("""async()=>{const {addonExamples}=await import('./js/gap19-examples.mjs');const {sealAddon}=await import('./js/gap19-sdk.mjs');const {bytesToBase64}=await import('./js/core.mjs');return bytesToBase64(new TextEncoder().encode(JSON.stringify(await sealAddon(addonExamples()[0]))));}""")
    imp('native.scultaaddon',addon)
    page.wait_for_selector('#gap19-review:visible')
    assert page.locator('#gap19-installed option').all_text_contents()==['No addons installed']
    assert page.locator('#gap19-review input:checked').count()==0
    page.tap('#gap19-install')
    assert page.locator('#gap19-installed option').all_text_contents()==['No addons installed']
    page.tap('#gap19-reject')
    assert not page.locator('#gap19-review').is_visible()
    print('PASS native addon file enters unchecked permission review; reject or approve without grants leaves registry unchanged')
    assert not errors,errors
    browser.close()
server.shutdown()
