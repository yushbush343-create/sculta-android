"""Import a known image through the Android callback and derive editable channels."""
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
    # The same image callback used by the native texture chooser. Five equal
    # bands exercise luminance ordering without shipping a photo fixture.
    page.evaluate("""async () => {
      const c=document.createElement('canvas');
      c.width=c.height=256;
      const ctx=c.getContext('2d');
      ['#000000','#0000ff','#ff0000','#00ff00','#ffffff'].forEach((v,i)=>{
        ctx.fillStyle=v;ctx.fillRect(51*i,0,52,256);
      });
      await window.onNativeTextureImport('palette.png','image/png',c.toDataURL().split(',')[1]);
    }""")
    page.select_option('#workspace','uv')
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    def image():
        return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    def ready():
        page.wait_for_selector('#sg-apply:enabled')
    def edit():
        page.tap('#uv-graph',timeout=3000)
        ready()
    def apply():
        ready()
        page.tap('#sg-apply')
        page.wait_for_selector('#sg-dialog',state='detached')
    base=image()
    edit()
    page.select_option('#sg-kind','palette')
    page.tap('#sg-add')
    key=page.input_value('#sg-selection')
    page.get_by_role('button',name='Pick from base').tap()
    colors=['dark','shadow','middle','highlight','light']
    assert [page.input_value('[data-param='+k+']') for k in colors]==[
        '#000000','#0000ff','#ff0000','#00ff00','#ffffff']
    page.tap('#sg-undo')
    assert page.input_value('[data-param=dark]')!='#000000'
    page.tap('#sg-redo')
    assert page.input_value('[data-param=dark]')=='#000000'
    page.select_option('[data-link=factor]','grain')
    page.tap('#sg-send')
    page.select_option('#sg-selection','out')
    page.tap('[data-input=map]')
    apply()
    assert image()!=base
    page.tap('[data-uv=undo]')
    assert image()==base
    edit()
    page.tap('#sg-library')
    page.select_option('#sg-shelf','@photo')
    page.tap('#sg-load')
    page.select_option('#sg-channel','all')
    apply()
    assert image()==base
    page.select_option('#uv-channel','roughnessMap')
    def sample():
        return page.eval_on_selector('#uv-map',"""c=>[10,61,112,163,214].map(x=>
          c.getContext('2d').getImageData(x,30,1,1).data[0])""")
    values=sample()
    assert all(abs(v-w)<=1 for v,w in zip(values,[217,208,192,135,102])),values
    page.tap('#uv-open')
    saved=export('scultaproject')
    restore(saved)
    page.locator('.scene-item').last.tap()
    page.tap('#uv-open')
    page.wait_for_selector('#uv-channel:enabled')
    page.select_option('#uv-channel','roughnessMap')
    assert sample()==values
    assert not errors
    print('Verified five swatches, exact source, history, roughness and reopen',values)
    b.close()
s.shutdown()
