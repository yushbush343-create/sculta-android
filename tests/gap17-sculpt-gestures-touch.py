"""Actual editor touch mapping, captured pen and mouse. Requires prepared assets; no physical hardware claim."""
from pathlib import Path
import functools,http.server,threading,shutil,os
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox','--disable-setuid-sandbox','--use-gl=angle','--enable-webgl','--disable-dev-shm-usage'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(45000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.tap('#reset-button')
    page.fill('#code-editor','ball = sphere(2)')
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('/js/viewport.mjs');const old=ScultaViewport.prototype.setSculptMode;ScultaViewport.prototype.setSculptMode=function(...a){window.qaView=this;return old.apply(this,a);};}""")
    page.select_option('#workspace','sculpt')
    page.locator('.scene-item').last.tap()
    page.tap('#sculpt-mode-toggle');page.wait_for_function('()=>qaView.sculptMode')
    def settings(scope,one,two):
        page.tap('#gap17-layout')
        page.select_option('#gap17-sculpt-scope',scope)
        page.select_option('#gap17-sculpt-one',one)
        page.select_option('#gap17-sculpt-two',two)
        page.tap('#gap17-settings button[aria-label^=Close]')
    settings('draw','pan','zoom-only')
    cdp=page.context.new_cdp_session(page)
    def coords():
        canvas=page.locator('#viewport-canvas');canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        bounds=canvas.bounding_box()
        return bounds['x']+bounds['width']*.5,bounds['y']+bounds['height']*.5
    def state():
        return page.evaluate("""()=>({positions:[...qaView.selectedObject.geometry.attributes.position.array],mask:qaView.selectedObject.userData.scultaMask?[...qaView.selectedObject.userData.scultaMask]:null,camera:qaView.camera.position.toArray(),target:qaView.controls.target.toArray(),distance:qaView.camera.position.distanceTo(qaView.controls.target),stroke:Boolean(qaView.sculptStroke),shape:Boolean(qaView.shapeDrag),history:qaView.sculptUndoHistory.length,pointers:qaView.activePointers.size,cursor:qaView.sculptCursor.visible})""")
    def touch(event,points):
        cdp.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':[{'id':i,'x':x,'y':y} for i,x,y in points]})
    def pen(event,x,y,button='left'):
        released=event=='mouseReleased'
        cdp.send('Input.dispatchMouseEvent',{'type':event,'x':x,'y':y,'button':button,'buttons':0 if released else 1,'pointerType':'pen','force':0 if released else .8,'clickCount':1})
    def front():page.tap('[data-view=front]')
    front();x,y=coords();before=state()
    touch('touchStart',[(1,x,y)])
    touch('touchMove',[(1,x+32,y+8)])
    touch('touchEnd',[])
    after=state()
    assert after['positions']==before['positions'] and after['history']==before['history'] and after['target']!=before['target'], 'mapped single touch must pan without sculpting'
    # Two fingers translated together must not pan or orbit in zoom-only mode.
    front();x,y=coords();before=state()
    touch('touchStart',[(1,x-44,y),(2,x+44,y)])
    touch('touchMove',[(1,x-65,y),(2,x+65,y)])
    touch('touchEnd',[])
    after=state()
    assert after['positions']==before['positions'] and after['target']==before['target'] and after['distance']<before['distance'], 'zoom-only must actually zoom without changing geometry or target'
    # Quick camera nudges are a non-gesture alternative, keyboard operable.
    page.tap('#gap17-quick')
    before=state()
    rotate=page.get_by_role('button',name='Orbit camera left',exact=True)
    assert rotate.is_visible() and rotate.bounding_box()['height']>=44
    rotate.focus();page.keyboard.press('Enter')
    after=state()
    assert after['positions']==before['positions'] and after['history']==before['history'] and after['target']==before['target'] and after['camera']!=before['camera']
    zoom=page.get_by_role('button',name='Zoom camera in',exact=True)
    zoom.focus();page.keyboard.press('Enter')
    assert state()['distance']<after['distance']
    page.keyboard.press('Escape')
    page.locator('#viewport-canvas').focus()
    assert page.locator('#viewport-canvas').evaluate("e=>getComputedStyle(e).outlineStyle!=='none'")
    assert 'finger pans' in page.locator('#gap17-canvas-instructions').inner_text().lower()
    # Pen hover changes only the brush cursor and cannot change geometry or capture.
    front();x,y=coords();before=state()
    cdp.send('Input.dispatchMouseEvent',{'type':'mouseMoved','x':x,'y':y,'button':'none','buttons':0,'pointerType':'pen','force':0})
    page.wait_for_function('()=>qaView.sculptCursor.visible')
    after=state()
    assert after['positions']==before['positions'] and after['history']==before['history'] and after['pointers']==0 and not after['stroke']
    # Pen still sculpts under the remapped touch profile. A simultaneous palm cannot edit or drive the camera.
    front();x,y=coords();before=state()
    pen('mousePressed',x,y)
    assert state()['stroke'],'pen starts editing even when touch pans'
    touch('touchStart',[(3,x+30,y+15)])
    assert state()['pointers']==1
    touch('touchCancel',[])
    pen('mouseMoved',x+8,y+8);pen('mouseReleased',x+8,y+8)
    after=state()
    assert after['positions']!=before['positions'] and after['history']==before['history']+1 and after['target']==before['target'] and after['pointers']==0
    # Brush override is scoped. Smooth defaults to ordinary brush; draw still pans.
    page.select_option('#sculpt-brush','clay')
    front();x,y=coords();before=state();touch('touchStart',[(1,x,y)])
    assert state()['stroke'] and state()['positions']!=before['positions']
    # Second finger cancels existing stroke transaction. A trailing finger is never converted to a new stroke.
    touch('touchStart',[(1,x,y),(2,x+45,y)])
    assert state()['positions']==before['positions'] and not state()['stroke']
    touch('touchEnd',[(1,x,y)])
    touch('touchMove',[(1,x+20,y+20)])
    touch('touchEnd',[])
    assert state()['positions']==before['positions'] and state()['history']==before['history']
    # A fresh finger now edits again.
    front();x,y=coords();touch('touchStart',[(1,x,y)]);touch('touchEnd',[])
    assert state()['history']==before['history']+1
    page.select_option('#sculpt-mode','paint')
    page.select_option('#mask-shape','box')
    settings('mask-paint','pan','zoom-pan')
    front();x,y=coords();before=state()
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x+25,y+16)])
    touch('touchCancel',[])
    after=state()
    assert after['mask']==before['mask'] and after['history']==before['history'] and after['target']!=before['target']
    # Pen box-mask remains operational; a second finger cancels a finger box before it commits.
    front();x,y=coords();before=state()
    pen('mousePressed',x-60,y-60);assert state()['shape']
    pen('mouseMoved',x+60,y+60);pen('mouseReleased',x+60,y+60)
    after=state()
    assert after['history']==before['history']+1 and any(after['mask'])
    settings('mask-paint','brush','zoom-pan')
    front();x,y=coords();before=state();touch('touchStart',[(1,x-50,y-50)])
    assert state()['shape']
    touch('touchStart',[(1,x-50,y-50),(2,x+55,y+50)])
    assert not state()['shape']
    touch('touchEnd',[])
    assert state()['mask']==before['mask'] and state()['history']==before['history']
    # Device pause or cancellation invalidates all capture state. Returning motion does not edit.
    page.select_option('#sculpt-mode','sculpt')
    page.select_option('#sculpt-brush','draw')
    front();x,y=coords();touch('touchStart',[(1,x,y)])
    page.evaluate("()=>window.dispatchEvent(new Event('sculta-native-pause'))")
    before=state();touch('touchMove',[(1,x+35,y)]);touch('touchEnd',[])
    after=state();assert not after['pointers'] and after['target']==before['target'] and after['positions']==before['positions']
    page.tap('#sculpt-mode-toggle')
    page.reload();page.wait_for_selector('.scene-item')
    page.tap('#gap17-layout');page.select_option('#gap17-sculpt-scope','draw')
    assert page.input_value('#gap17-sculpt-one')=='pan' and page.input_value('#gap17-sculpt-two')=='zoom-only'
    page.tap('#gap17-sculpt-reset')
    assert page.input_value('#gap17-sculpt-one')=='brush' and page.input_value('#gap17-sculpt-two')=='zoom-pan-twist'
    evidence=Path(os.getenv('SCULTA_GAP17_EVIDENCE','/tmp/gap17-ui2-evidence'));evidence.mkdir(parents=True,exist_ok=True)
    page.locator('#gap17-sculpt-scope').scroll_into_view_if_needed();page.screenshot(path=str(evidence/'sculpt-gesture-settings.png'))
    assert not errors,errors
    print('PASS remapped touch pan/zoom, pen edit/palm priority, per-tool scope, exact two-finger rollback, mask navigation, lifecycle cancel, persistence/reset')
    b.close()
