"""Actual worker preflight, cancellation and stale-result rejection in Chromium.
Generates a deterministic 17.28MB, multi-object scene entirely from original triangles.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
import os
import sys
import base64
import shutil
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(assets)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.goto(url)
    page.wait_for_selector('#run-button:enabled',timeout=90000)
    r=page.evaluate('''async()=>{
      const {validateImportAsync,ImportPreflight}=await import('./js/gap15-import-async.mjs');
      const count=1440000,nodes=120,per=count/nodes;
      const doc={asset:{version:'2.0'},buffers:[{byteLength:12*count}],bufferViews:[],accessors:[],meshes:[],nodes:[],scene:0,scenes:[{nodes:[]}]};
      for(let i=0;i<nodes;i++){
        doc.bufferViews.push({buffer:0,byteOffset:i*per*12,byteLength:per*12});
        doc.accessors.push({bufferView:i,componentType:5126,type:'VEC3',count:per,min:[0,0,0],max:[1,1,0]});
        doc.meshes.push({primitives:[{attributes:{POSITION:i}}]});
        doc.nodes.push({name:'Object '+i,mesh:i,translation:[i*2,0,0]});doc.scenes[0].nodes.push(i);
      }
      const raw=new TextEncoder().encode(JSON.stringify(doc)),n=(raw.length+3)&~3;
      const b=new Uint8Array(28+n+count*12),v=new DataView(b.buffer);
      v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,b.length,true);v.setUint32(12,n,true);v.setUint32(16,0x4e4f534a,true);
      b.fill(32,20,20+n);b.set(raw,20);v.setUint32(20+n,count*12,true);v.setUint32(24+n,0x004e4942,true);
      const pos=new Float32Array(b.buffer,28+n,count*3);
      for(let i=0;i<count;i+=3){pos[3*i+3]=1;pos[3*i+7]=1;}
      window.largeImportBase64=()=>{
        // Chunked JS string conversion avoids huge spread argument or Python/CDP transfer.
        let parts=[];
        for(let k=0;k<b.length;k+=0x4000)parts.push(String.fromCharCode(...b.subarray(k,k+0x4000)));
        return btoa(parts.join(''));
      };
      let ticks=0; const timer=setInterval(()=>ticks++,1);
      const progress=[],t=performance.now(),report=await validateImportAsync(b,'multi.glb',{onProgress:x=>progress.push(x)});
      const elapsed=performance.now()-t;
      const controller=new AbortController();let abort='';
      try{await validateImportAsync(b,'multi.glb',{signal:controller.signal,onProgress:x=>{if(x.percent>=25)controller.abort();}});}
      catch(e){abort=e.name;}
      const gate=new ImportPreflight();const first=gate.check(b,'stale.glb').catch(e=>e.name);const second=gate.check(b,'winning.glb');
      const stale=await first;const winner=await second;clearInterval(timer);
      return {elapsed,ticks,bytes:b.byteLength,report:{nodes:report.nodes,vertices:report.vertices,triangles:report.triangles,decodedBytes:report.decodedBytes},progress,abort,stale,winner:winner.nodes,intact:new DataView(b.buffer).getUint32(0,true)===0x46546c67};
    }''')
    assert r['abort']=='AbortError' and r['stale']=='AbortError',r
    assert r['winner']==120 and r['report']=={'nodes':120,'vertices':1440000,'triangles':480000,'decodedBytes':17280000},r
    assert r['intact'] and r['ticks']>0, r
    assert r['progress'][-1]['backend']=='worker' and r['progress'][-1]['percent']==100,r
    assert all(a['percent']<b['percent'] for a,b in zip(r['progress'],r['progress'][1:])),r
    assert not errors,errors
    print('GAP15_LARGE_WORKER',r,flush=True)
    # Start genuine native bridge callback with same 17.31 MB scene. Mutation
    # observer cancels at first shown validation stage, reliably before durable
    # publication, rather than racing an arbitrary sleep.
    before=page.locator('.scene-item').all_text_contents()
    old_script=page.input_value('#code-editor')
    def keys():
        return page.evaluate('''()=>new Promise((resolve,reject)=>{
          const req=indexedDB.open('sculta-mobile-assets',2);req.onerror=reject;
          req.onsuccess=()=>{const db=req.result,tx=db.transaction('meshes'),get=tx.objectStore('meshes').getAllKeys();
            get.onsuccess=()=>resolve(get.result);get.onerror=reject;tx.oncomplete=()=>db.close();};
        })''')
    old_keys=keys()
    cancellation=page.evaluate('''async()=>{
      const button=document.querySelector('#gap15-import-cancel'),progress=document.querySelector('#gap15-import-progress');
      let seen=false;
      const observer=new MutationObserver(()=>{if(!button.hidden&&!seen){seen=true;button.click();}});
      observer.observe(button,{attributes:true,attributeFilter:['hidden']});
      await window.onNativeImport('TooLargeCancelled.glb','model/gltf-binary',window.largeImportBase64());
      observer.disconnect();
      return {seen,hidden:button.hidden&&progress.hidden,toast:document.querySelector('#toast').textContent};
    }''')
    assert cancellation['seen'] and cancellation['hidden'] and 'cancelled' in cancellation['toast'].lower(),cancellation
    assert keys()==old_keys and page.input_value('#code-editor')==old_script and page.locator('.scene-item').all_text_contents()==before
    print('PASS actual native bridge touch-cancel before storage; script, keys and visible scene unchanged',flush=True)
    if len(sys.argv)>1:
        payload=base64.b64encode(Path(sys.argv[1]).read_bytes()).decode()
        page.evaluate("x=>window.onNativeImport('Recovery.glb','model/gltf-binary',x)",payload)
        assert 'Recovery.glb' in keys() and 'Recovery.glb' in page.input_value('#code-editor')
        page.tap('#run-button')
        page.wait_for_selector('#run-button:enabled',timeout=90000)
        assert any('Rigged' in name for name in page.locator('.scene-item').all_text_contents()),page.locator('.scene-item').all_text_contents()
        print('PASS subsequent real rigged GLB persisted and built through viewport async worker',flush=True)
    assert not errors,errors
    browser.close()
server.shutdown()
