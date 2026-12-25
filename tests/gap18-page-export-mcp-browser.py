"""Actual editor file page refuses MCP exports that would mislabel a partial scene."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(20000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("window.NativeBridge={completeMcpRequest:(id,result)=>window.mcpReply=JSON.parse(result)}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    # Use actual current app viewport, not a second test viewport.
    page.evaluate("""async()=>{const {ScultaViewport}=await import('/js/viewport.mjs');const T=await import('/vendor/three/build/three.module.js');
     const original=ScultaViewport.prototype.installFileScenePage;
     // Capture the single app viewport from a normal history callback.
     const originalFit=ScultaViewport.prototype.fit;window.captureViewport=undefined;
     ScultaViewport.prototype.fit=function(...args){window.captureViewport=this;return originalFit.apply(this,args)};
     document.querySelector('[data-view=fit]')?.click();
     if(!window.captureViewport)throw Error('No actual viewport captured.');
     const v=window.captureViewport;ScultaViewport.prototype.fit=originalFit;
     const root=new T.Group(),mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());mesh.name='PageMesh';root.add(mesh);
     original.call(v,root,{id:'test-archive',index:0,version:1,label:'Test'});
    }""")
    for fmt in ('glb','fbx','scultaproject','obj','png'):
      reply=page.evaluate("async fmt=>{await window.__scultaMcpDispatch('sculta_export',{format:fmt},'test');return window.mcpReply}",fmt)
      assert not reply['ok'] and 'archive page only' in reply['error'].lower(),(fmt,reply.get('ok'),reply.get('error'))
    assert not errors,errors
    browser.close()
    print('PASS actual editor MCP refuses all partial-scene file exports')
finally:server.shutdown()
