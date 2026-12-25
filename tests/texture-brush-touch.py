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
    def act(name):page.tap('[data-uv='+name+']')
    act('add')
    page.fill('#uv-radius','24')
    page.fill('#uv-hard','100')
    page.locator('#uv-map').evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(200)
    rect=page.locator('#uv-map').bounding_box()
    cdp=page.context.new_cdp_session(page)
    def stylus(action,force=.5,x=.5):
        cdp.send('Input.dispatchMouseEvent',dict(type=action,pointerType='pen',button='left',
                 buttons=0 if action=='mouseReleased' else 1,
                 x=rect['x']+rect['width']*x,y=rect['y']+rect['height']*.5,force=force))
    def mark(force):
        stylus('mousePressed',force)
        stylus('mouseReleased',0)
    def pixel(x=128):
        return page.eval_on_selector('#uv-map','(c,x)=>[...c.getContext("2d").getImageData(x,128,1,1).data]',x)
    page.evaluate("""()=>document.addEventListener("pointerdown",e=>window.lastPen=e.pointerId,true)""")
    blank=image()
    old=pixel()
    mark(.25)
    light=pixel()
    assert abs(light[1]-205)<=1 and light!=old and image()!=blank,(old,light,rect)
    assert pixel(148)==pixel(220),'low pen pressure must reduce radius'
    page.locator('[data-uv=undo]').evaluate('e=>e.click()')
    assert image()==blank
    mark(1)
    dark=pixel()
    assert dark!=light
    assert pixel(148)==dark
    painted=image()
    stylus('mousePressed',1,.2)
    assert image()!=painted
    page.evaluate("""()=>{const c=document.querySelector('#uv-map');
        c.releasePointerCapture(window.lastPen);}""")
    stylus('mouseMoved',1,.26)
    stylus('mouseReleased',0)
    assert image()==painted,'lost pointer capture must roll back'
    page.select_option('#uv-tool','erase')
    mark(1)
    assert pixel()==pixel(220)
    act('undo')
    assert image()==painted
    counts=page.evaluate('''async()=>{
      const {project}=await import('./js/texture-editor.mjs');
      const {visibleProjection}=await import('./js/texture-brush.mjs');
      const T=await import('./vendor/three/build/three.module.js');
      const g=new T.BufferGeometry(),pts=[],corners=[];
      for(let i=0;i<2;i++){
        const z=-i*.02;
        pts.push(-1,-1,z,1,-1,z,0,1,z);
        corners.push(.5*i,0,.5*i+.49,0,.5*i+.25,1);
      }
      g.setAttribute('position',new T.Float32BufferAttribute(pts,3));
      g.setIndex([0,1,2,3,4,5]);
      const c=document.createElement('canvas');
      c.width=c.height=256;
      const ctx=c.getContext('2d');
      const seen=visibleProjection(g,new T.Vector3(0,0,3));
      project(ctx,g,corners,new T.Vector3(),.2,256,seen);
      const a=ctx.getImageData(0,0,256,256).data,out=[0,0];
      for(let i=3;i<a.length;i+=4)if(a[i])out[(i>>2)%256>=128?1:0]++;
      return out;
    }''')
    assert counts[0]>50 and counts[1]==0,counts
    assert not errors,errors
    print('PASS pressure size/flow, lost capture rollback, eraser and undo',light,dark)
    b.close()
s.shutdown()
