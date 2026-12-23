"""Two tabs, one origin, concurrent import choosing the same name.
Use a deterministic rendezvous just after each IndexedDB getAllKeys request
returns to application code. The DB calls are real; the hook freezes callbacks
until both tabs captured the same initial empty names list.
"""
from pathlib import Path
import base64, functools, http.server, os, shutil, sys, threading, struct, json
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
first=Path(sys.argv[1]).read_bytes()
doc_len=struct.unpack_from('<I',first,12)[0]
second=bytearray(first);index=first[20:20+doc_len].find(b'Bench')
assert index>=0;second[20+index]=ord('X')
payloads=[base64.b64encode(raw).decode() for raw in [first,second]]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    ctx=browser.new_context(has_touch=True,viewport={'width':390,'height':844})
    pages=[ctx.new_page(),ctx.new_page()]
    errors=[]
    for i,page in enumerate(pages):
        page.set_default_timeout(90000);page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
        page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
        # Wrap only onsuccess of the mesh names lookup. Return original IDB request
        # properties via normal accessors; the success continuation is deferred.
        page.evaluate("""()=>{const original=IDBObjectStore.prototype.getAllKeys;
          window.pendingImport=undefined;window.releaseNames=null;
          IDBObjectStore.prototype.getAllKeys=function(...args){
            const r=original.apply(this,args);if(this.name!=='meshes')return r;
            const d=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');
            Object.defineProperty(r,'onsuccess',{configurable:true,get(){return d.get.call(r)},set(f){d.set.call(r,event=>{window.releaseNames=()=>f.call(r,event);});}});
            return r;
          };}""")
    old=[page.input_value('#code-editor') for page in pages]
    for i,page in enumerate(pages):
        page.evaluate("""data=>{window.pendingImport=window.onNativeImport('Race.glb','model/gltf-binary',data);}""",payloads[i])
    for page in pages:
        for _ in range(300):
            if page.evaluate('!!window.releaseNames'):break
            page.wait_for_timeout(30)
        assert page.evaluate('!!window.releaseNames')
    for page in pages:page.evaluate('window.releaseNames()')
    for page in pages:page.evaluate('window.pendingImport')
    results=[page.input_value('#code-editor') for page in pages]
    stored=pages[0].evaluate("""async()=>{const {openSourceStore,sha256}=await import('./js/gap16-storage.mjs');
      const s=await openSourceStore();try{return Object.fromEntries(await Promise.all((await s.names()).map(async n=>[n,await sha256(await s.get(n))])));}finally{s.close();}}""")
    import hashlib
    expected=[hashlib.sha256(raw).hexdigest() for raw in [first,second]]
    successes=[i for i in range(2) if results[i]!=old[i]]
    print('race scripts',results,'stored hashes',stored,'expected hashes',expected)
    assert len(successes)==1, 'Both tabs published the same immutable source name.'
    i=successes[0]
    assert stored=={'Race.glb':expected[i]},'Winning script does not match persistent bytes'
    assert results[1-i]==old[1-i]
    assert not errors,errors
    print('PASS two-tab name collision cannot overwrite existing immutable source; exactly one wins')
    browser.close()
server.shutdown()
