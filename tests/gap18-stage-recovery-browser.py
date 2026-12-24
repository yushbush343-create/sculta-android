"""Real browser IndexedDB lease recovery and cross-tab fencing after close/crash."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox'])
 c=b.new_context();url=f'http://127.0.0.1:{server.server_port}/licenses/';old=c.new_page();old.goto(url)
 old.evaluate('''async()=>{
  let now=1000;const {IndexedChunkBackend,ChunkGeometryStore}=await import('/js/gap18-chunks.mjs');
  const backend=new IndexedChunkBackend(indexedDB,'stage-recovery',{clock:()=>now,leaseMs:100});
  const store=new ChunkGeometryStore(backend,{chunkVertices:1});const p=Float32Array.of(1,2,3,4,5,6);
  await store.put('permanent',p);await store.put('temporary',p,{temporary:true});
  await backend.beginStage('abandoned',2);await backend.stage('abandoned',0,p.subarray(0,3));
  // Deliberately do not remove private stage or temporary manifest or close backend.
 }''');old.close()
 live=c.new_page();live.goto(url);live.evaluate('''async()=>{
  window.clockValue=1080;const {IndexedChunkBackend,ChunkGeometryStore}=await import('/js/gap18-chunks.mjs');
  window.backend=new IndexedChunkBackend(indexedDB,'stage-recovery',{clock:()=>clockValue,leaseMs:100});
  window.store=new ChunkGeometryStore(backend,{chunkVertices:1});await store.put('live-temp',Float32Array.of(10,20,30,40,50,60),{temporary:true});
  await backend.beginStage('active',2);await backend.stage('active',0,Float32Array.of(10,20,30));
 }''')
 fresh=c.new_page();fresh.goto(url);result=fresh.evaluate('''async()=>{
  const {IndexedChunkBackend,ChunkGeometryStore}=await import('/js/gap18-chunks.mjs');
  const b=new IndexedChunkBackend(indexedDB,'stage-recovery',{clock:()=>1101,leaseMs:100}),s=new ChunkGeometryStore(b,{chunkVertices:1});
  const clean=await b.reclaimExpired();if(clean.stages!==1||clean.temporaries!==1||clean.pages!==3)throw Error(JSON.stringify(clean));
  if((await s.read('permanent')).join()!=='1,2,3,4,5,6'||(await s.read('live-temp')).join()!=='10,20,30,40,50,60')throw Error('Live/permanent data corrupted');
  if(await b.manifest('temporary')!==undefined)throw Error('Expired temporary manifest preserved');
  await b.stage('abandoned',1,Float32Array.of(1,2,3)).then(()=>{throw Error('Old stage revived');},e=>{if(!/lease/i.test(e.message))throw e;});
  const db=await b.ready,count=store=>new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).count();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const counts=await Promise.all(['journal','manifest','chunks'].map(count));await b.close();return {clean,counts};
 }''');assert result['counts']==[1,2,5],result
 # Upgrade an actual v1 database without deleting committed old-format rows.
 upgrade=fresh.evaluate('''async()=>{
  const {IndexedChunkBackend,ChunkGeometryStore}=await import('/js/gap18-chunks.mjs');
  const legacy=await new Promise((resolve,reject)=>{const r=indexedDB.open('legacy-v1',1);r.onupgradeneeded=()=>{const db=r.result;db.createObjectStore('manifest');db.createObjectStore('chunks');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=legacy.transaction(['manifest','chunks'],'readwrite');tx.objectStore('manifest').put({version:1,count:1,width:3,length:3},'legacy');tx.objectStore('chunks').put(Float32Array.of(1,2,3),['legacy',0]);tx.oncomplete=resolve;tx.onerror=reject;});legacy.close();
  const b=new IndexedChunkBackend(indexedDB,'legacy-v1'),s=new ChunkGeometryStore(b,{chunkVertices:1});const reclaimed=await b.reclaimExpired();const p=await s.read('legacy');if(reclaimed.pages||p.join()!=='1,2,3')throw Error('Upgrade lost legacy mesh');await b.close();return p.join();
 }''');assert upgrade=='1,2,3'
 # Recovery must not have touched the active journal; it can still complete now.
 live.evaluate('''async()=>{clockValue=1110;await backend.stage('active',1,Float32Array.of(40,50,60));await backend.publishStage('newPermanent',0,{count:2,width:3,length:6,version:1},'active');
   const p=await store.read('newPermanent');if(p.join()!=='10,20,30,40,50,60')throw Error('Active writer corrupted');await backend.close();}''')
 print(result);b.close()
server.shutdown()
