from pathlib import Path
import functools, http.server, threading, shutil, os, json
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
 page.set_default_timeout(45000)
 errors=[]
 page.on('pageerror',lambda e:(errors.append(str(e)),print('ERROR',e,flush=True)))
 page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
 page.wait_for_selector('.scene-item')
 # Capture actual viewport only as QA reference via wrapping the real instance method.
 page.evaluate("""async()=>{
  const {ScultaViewport}=await import('/js/viewport.mjs');
  const original=ScultaViewport.prototype.setSculptMode;
  ScultaViewport.prototype.setSculptMode=function(...a){window.gap17QAView=this;return original.apply(this,a);};
 }""")
 page.select_option('#workspace','sculpt')
 page.locator('.scene-item').first.tap()
 page.tap('#gap17-layout')
 page.select_option('#gap17-one','pan')
 page.select_option('#gap17-two','zoom-orbit')
 page.tap('#gap17-settings button[aria-label^="Close"]')
 page.tap('#sculpt-mode-toggle')
 page.wait_for_function('()=>window.gap17QAView?.sculptMode===true')
 print('active',page.evaluate("()=>({one:gap17QAView.controls.touches.ONE,two:gap17QAView.controls.touches.TWO,sculpt:gap17QAView.sculptMode})"))
 canvas=page.locator('#viewport-canvas');canvas.evaluate("x=>x.scrollIntoView({block:'center'})")
 rect=canvas.bounding_box();x=rect['x']+rect['width']*.5;y=rect['y']+rect['height']*.6
 # Real viewport synthetic PointerEvents intentionally test pen priority/cancel, not physical pressure.

 # CDP emulated pen events carry the browser's real pointer capture semantics.
 cdp=page.context.new_cdp_session(page)
 cdp.send('Input.dispatchMouseEvent',{'type':'mousePressed','x':x,'y':y,'button':'left','buttons':1,'clickCount':1,'pointerType':'pen','force':.8})
 page.wait_for_timeout(100)
 pen=page.evaluate("()=>[...gap17QAView.activePointers.values()].some(p=>p.type==='pen')")
 cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x+8,'y':y+8}]})
 palmRejected=page.evaluate("()=>![...gap17QAView.activePointers.values()].some(p=>p.type==='touch')")
 cdp.send('Input.dispatchTouchEvent',{'type':'touchCancel','touchPoints':[]})
 cdp.send('Input.dispatchMouseEvent',{'type':'mouseMoved','x':x+16,'y':y+6,'button':'left','buttons':1,'pointerType':'pen','force':.25})
 cdp.send('Input.dispatchMouseEvent',{'type':'mouseReleased','x':x+16,'y':y+6,'button':'left','buttons':0,'clickCount':1,'pointerType':'pen','force':0})
 result=page.evaluate("()=>({canceled:!gap17QAView.activePointers.size,stroke:!gap17QAView.sculptStroke,touches:{...gap17QAView.controls.touches}})")
 result.update(pen=pen,palmRejected=palmRejected)
 print(json.dumps(result),flush=True)
 assert result['pen'] and result['palmRejected'] and result['canceled'] and result['stroke'],result
 page.tap('#sculpt-mode-toggle')
 page.wait_for_function("()=>!window.gap17QAView.sculptMode")
 print('restored',page.evaluate("()=>({...gap17QAView.controls.touches})"))
 assert page.evaluate("()=>gap17QAView.controls.touches.ONE===1&&gap17QAView.controls.touches.TWO===3")
 assert not errors,errors
 b.close()
