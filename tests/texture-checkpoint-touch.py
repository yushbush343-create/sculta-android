"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json, base64, sys
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    def export(fmt):
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        return page.evaluate('window.snapshot')
    def glb():
        return base64.b64decode(export('glb'))
    def restore(snapshot):
        page.evaluate("b=>window.onNativeImport('stack.scultaproject','',b)",snapshot)
    import os
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    page.select_option('#workspace','uv')
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    def image():
        return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    page.tap('#uv-open')
    saved=export('scultaproject')
    page.tap('#checkpoint-save')
    page.wait_for_function("()=>document.querySelector('#level-save').textContent.includes('Saved locally')")
    page.evaluate("""async()=>{
      const {ScultaViewport}=await import('./js/viewport.mjs');
      const proto=ScultaViewport.prototype,send=proto.exportEditedGlb;
      window.messages=[];
      new MutationObserver(()=>messages.push(document.querySelector('.toast').textContent))
        .observe(document.querySelector('.toast'),{childList:true,subtree:true});
      proto.exportEditedGlb=async function(...args){
        proto.exportEditedGlb=send;
        const bytes=await send.apply(this,args);
        await new Promise(resolve=>window.releaseSave=resolve);
        return bytes;
      };
    }""")
    page.tap('#checkpoint-save')
    page.wait_for_function('()=>!!window.releaseSave')
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.evaluate('releaseSave()')
    page.wait_for_timeout(100)
    messages=page.evaluate('messages')
    assert not any('Scene changed while saving' in x for x in messages),messages
    assert 'failed' not in page.inner_text('#level-save')
    page.tap('#uv-open')
    page.tap('#checkpoint-save')
    page.wait_for_function("()=>document.querySelector('#level-save').textContent.includes('Saved locally')")
    page.evaluate('''async()=>{
      const {ScultaViewport}=await import('./js/viewport.mjs');
      const proto=ScultaViewport.prototype,send=proto.exportEditedGlb;
      proto.exportEditedGlb=async function(){
        proto.exportEditedGlb=send;
        throw Error('fixture save error');
      };
    }''')
    page.tap('#checkpoint-save')
    page.wait_for_function("()=>messages.includes('fixture save error')")
    assert 'failed' in page.inner_text('#level-save')
    assert not errors,errors
    print('Verified stale scene save discarded and replacement saved')
