"""Reproduce cross-tab name race with a second independent connection to the
same real IndexedDB. Deterministically commit a competing write between the
app's name lookup and write. No fake DB and no nondeterministic two-page timing.
"""
from pathlib import Path
import base64, functools, http.server, os, shutil, sys, threading, struct, hashlib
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
    page=browser.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(90000);errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    old=page.input_value('#code-editor')
    print('initial editor ready')
    # Pre-open a second real connection (models a concurrently open tab).
    page.evaluate("""async other=>{window.raceDb=await new Promise((resolve,reject)=>{
      const open=indexedDB.open('sculta-mobile-assets',2);open.onsuccess=()=>resolve(open.result);open.onerror=reject;});
      const otherBytes=Uint8Array.from(atob(other),c=>c.charCodeAt(0)).buffer;
      const original=IDBObjectStore.prototype.getAllKeys;
      IDBObjectStore.prototype.getAllKeys=function(...args){
        const r=original.apply(this,args);if(this.name!=='meshes')return r;
        IDBObjectStore.prototype.getAllKeys=original;
        const d=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');
        Object.defineProperty(r,'onsuccess',{configurable:true,get(){return d.get.call(r)},set(f){
          d.set.call(r,event=>{
            const tx=window.raceDb.transaction('meshes','readwrite');
            tx.objectStore('meshes').add(otherBytes,'race.glb');
            tx.oncomplete=()=>{window.raceCommitted=true;f.call(r,event);};
            tx.onerror=()=>{window.raceError=String(tx.error);f.call(r,event);};
          });
        }});
        return r;
      };
    }""",payloads[1])
    page.evaluate("""data=>window.onNativeImport('Race.glb','model/gltf-binary',data)""",payloads[0])
    assert page.evaluate('window.raceCommitted'),page.evaluate('window.raceError')
    result=page.input_value('#code-editor')
    stored=page.evaluate("""async()=>{const {openSourceStore,sha256}=await import('./js/gap16-storage.mjs');
      const s=await openSourceStore();try{return Object.fromEntries(await Promise.all((await s.names()).map(async n=>[n,await sha256(await s.get(n))])));}finally{s.close();window.raceDb.close();}}""")
    expected=hashlib.sha256(second).hexdigest()
    print('race script unchanged?',result==old,'stored hashes',stored,'expected winner',expected)
    assert stored=={'race.glb':expected},'Case-variant conflict published an ambiguous extra source'
    assert result==old,'Losing import published a script pointing at another file'
    assert not errors,errors
    print('PASS real independent IndexedDB connection case-variant race cannot publish ambiguous immutable source')
    browser.close()
server.shutdown()
