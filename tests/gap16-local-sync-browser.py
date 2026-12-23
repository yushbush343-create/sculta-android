"""Two real Chromium pages over same-origin local BroadcastChannel; not a deployed cloud test."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox'])
 ctx=b.new_context()
 a=ctx.new_page();c=ctx.new_page()
 # Same-origin inert endpoint; no full editor/GPU needed.
 for page in (a,c):page.goto(f'http://127.0.0.1:{server.server_port}/js/gap16-sync.mjs')
 data=a.evaluate("""async ()=>{const m=await import('/js/gap16-sync.mjs');const {server,ownerToken}=m.createSyncSession([{id:'a',name:'Body'},{id:'b',name:'Cape'}]);const host=m.hostLocalSync(server);window.host=host;window.auth={ownerToken,one:server.grant(ownerToken,'one','editor'),two:server.grant(ownerToken,'two','editor'),reader:server.grant(ownerToken,'reader','viewer')};return {channel:host.channel,...window.auth};}""")
 for page,actor in ((a,'one'),(c,'two')):
  page.evaluate("""async ([channel,token])=>{const m=await import('/js/gap16-sync.mjs');window.remote=m.connectLocalSync(channel,token);window.client=new m.SyncClient(await window.remote.snapshot());}""",[data['channel'],data[actor]])
 a.evaluate("window.client.enqueue([{id:'a',changes:{name:'Left'}}])")
 c.evaluate("window.client.enqueue([{id:'b',changes:{tags:['cloth']}}])")
 for page in (a,c):
  result=page.evaluate("()=>window.client.flushAsync(op=>window.remote.apply(op))");assert result['remaining']==0,result
 for page in (a,c):page.evaluate("async ()=>window.client.reconcile(await window.remote.snapshot())")
 left=a.evaluate("window.client.localSnapshot");right=c.evaluate("window.client.localSnapshot");assert left==right and left['nodes'][0]['name']=='Left' and left['nodes'][1]['tags']==['cloth']
 c.evaluate("window.client.enqueue([{id:'a',changes:{name:'Offline'}}]);window.queue=window.client.exportQueue();window.remote.close()")
 a.evaluate("window.client.enqueue([{id:'a',changes:{name:'Remote'}}])");assert a.evaluate("()=>window.client.flushAsync(op=>window.remote.apply(op))")['remaining']==0
 c.evaluate("""async ([channel,token])=>{const m=await import('/js/gap16-sync.mjs');window.remote=m.connectLocalSync(channel,token);window.client=new m.SyncClient(await window.remote.snapshot(),window.queue)}""",[data['channel'],data['two']])
 result=c.evaluate("()=>window.client.flushAsync(op=>window.remote.apply(op))");assert result['remaining']==1 and 'Conflict' in result['error']
 denied=c.evaluate("""async ([channel,token])=>{const m=await import('/js/gap16-sync.mjs');const reader=m.connectLocalSync(channel,token);try{await reader.apply({id:'bad',baseRevision:3,updates:[{id:'a',changes:{name:'No'}}]});return false}catch(e){return e.message.includes('Permission')}finally{reader.close()}}""",[data['channel'],data['reader']]);assert denied
 a.evaluate("()=>{window.remote.close();window.host.close()}")
 c.evaluate("()=>window.remote.close()")
 print('two real same-origin Chromium pages: async local authoritative operations, convergence, disconnect/reconnect retained conflict, viewer denied')
 b.close()
server.shutdown()
