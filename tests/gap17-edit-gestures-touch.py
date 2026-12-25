"""Actual per-tool selection, cage, texture and skin-weight contact remapping (emulated input)."""
from pathlib import Path
import functools,http.server,threading,shutil,os
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(25000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item');page.wait_for_selector('#run-button:enabled')
    page.tap('#reset-button');page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('/js/viewport.mjs');const old=ScultaViewport.prototype.setComponentMode;ScultaViewport.prototype.setComponentMode=function(...a){window.qaView=this;return old.apply(this,a);};}""")
    page.select_option('#workspace','model');page.locator('.scene-item').last.tap()
    page.tap('[data-component-mode=face]')
    page.wait_for_function('()=>window.qaView?.componentMode==="face"')
    cdp=page.context.new_cdp_session(page)
    def coordinates(sel='#viewport-canvas'):
        c=page.locator(sel);c.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        rect=c.bounding_box();return rect['x']+rect['width']/2,rect['y']+rect['height']/2
    def front():page.tap('[data-view=front]')
    def target():return page.evaluate('()=>qaView.controls.target.toArray()')
    def selected():return page.evaluate('()=>qaView.selectedComponentCount()')
    def touch(event,points):
        cdp.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':[{'id':i,'x':x,'y':y} for i,x,y in points]})
    def tap(x,y):touch('touchStart',[(1,x,y)]);touch('touchEnd',[])
    def pen(event,x,y):
        cdp.send('Input.dispatchMouseEvent',{'type':event,'x':x,'y':y,'button':'left','buttons':0 if event=='mouseReleased' else 1,'pointerType':'pen','force':0 if event=='mouseReleased' else .8,'clickCount':1})
    def pen_tap(x,y):pen('mousePressed',x,y);pen('mouseReleased',x,y)
    def pick_profile(tool,one,tap_mode):
        page.tap('#gap17-layout');page.select_option('#gap17-pick-scope',tool)
        page.select_option('#gap17-pick-one',one);page.select_option('#gap17-pick-tap',tap_mode)
        page.tap('#gap17-settings button[aria-label^=Close]')
    def edit_profile(tool,one,two):
        page.tap('#gap17-layout');page.select_option('#gap17-edit-scope',tool)
        page.select_option('#gap17-edit-one',one);page.select_option('#gap17-edit-two',two)
        page.tap('#gap17-settings button[aria-label^=Close]')
    # No stale picks on multi-touch or out-and-back camera motion.
    front();x,y=coordinates()
    touch('touchStart',[(1,x,y),(2,x+35,y)])
    touch('touchEnd',[]);assert selected()==0
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x+40,y)])
    touch('touchMove',[(1,x,y)]);touch('touchEnd',[]);assert selected()==0
    front();x,y=coordinates();tap(x,y);assert selected()==1
    page.tap('[data-component-mode=face]');pick_profile('face','pan','none')
    front();x,y=coordinates();before=target()
    tap(x,y);assert selected()==0
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x+40,y+10)]);touch('touchEnd',[])
    assert target()!=before and selected()==0
    front();x,y=coordinates();pen_tap(x,y);assert selected()==1
    print('PASS face selection / navigation / multi-touch guards',flush=True)
    # Retopology points, density and erase have independently stored profiles.
    page.tap('[data-component-mode=object]');page.tap('#cage-toggle')
    pick_profile('cage-points','pan','none')
    front();x,y=coordinates();report=page.inner_text('#cage-report')
    tap(x,y);assert page.inner_text('#cage-report')==report
    pen_tap(x,y);assert page.inner_text('#cage-report')!=report
    page.get_by_text('Guided quads · 40 to 360 faces',exact=True).tap()
    page.select_option('#cage-tool',index=1);pick_profile('cage-add','orbit','none')
    front();x,y=coordinates();report=page.inner_text('#cage-density')
    tap(x,y);assert page.inner_text('#cage-density')==report
    pen_tap(x,y);assert page.inner_text('#cage-density')!=report
    page.tap('#cage-toggle')
    print('PASS cage point / density tool remap',flush=True)
    # Paint textures with an actual layer and map canvas; compare exactly.
    page.select_option('#workspace','uv');page.tap('#uv-open')
    page.select_option('#uv-size','256');page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    page.tap('[data-uv=add]')
    page.fill('#uv-radius','28')
    def texture():return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    edit_profile('texture-paint','pan','zoom-only')
    front();x,y=coordinates();blank=texture();before=target()
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x+30,y+6)])
    touch('touchEnd',[])
    assert texture()==blank and target()!=before
    front();x,y=coordinates();pen('mousePressed',x,y)
    touch('touchStart',[(2,x+20,y)])
    touch('touchCancel',[]);pen('mouseReleased',x,y)
    painted=texture();assert painted!=blank
    # The UV map editor itself never interprets paint as camera navigation.
    page.fill('#uv-color','#d90d16')
    x,y=coordinates('#uv-map');tap(x,y);assert texture()!=painted
    painted=texture();page.fill('#uv-color','#13d7ac')
    x,y=coordinates('#uv-map');touch('touchStart',[(1,x,y)]);assert texture()!=painted
    touch('touchStart',[(1,x,y),(2,x+20,y)]);touch('touchEnd',[])
    assert texture()==painted,'multi-touch map stroke must roll back exactly'
    # Move to erase mode with independent default; second finger cancels stroke before any camera movement.
    page.select_option('#uv-tool','erase');front();x,y=coordinates();before=texture()
    touch('touchStart',[(1,x,y)]);touch('touchStart',[(1,x,y),(2,x+30,y)]);touch('touchEnd',[])
    assert texture()==before
    page.tap('#uv-open')
    print('PASS texture/UV map edit, pen priority, exact cancelled pixels',flush=True)
    # Native rig weight painting uses real dense attribute arrays to verify no edit from camera gestures.
    page.select_option('#workspace','rig');page.select_option('#rig-kind','human');page.tap('#rig-auto')
    page.tap('#character summary')
    page.select_option('#rig-bone','elbow.L');page.fill('#joint-radius','150')
    page.tap('[data-joint=paint]')
    def weights():return page.evaluate('()=>[...qaView.selectedObject.geometry.attributes.skinWeight.array]')
    edit_profile('weight-add','orbit','zoom-pan')
    front();x,y=coordinates();before=weights();camera=page.evaluate('()=>qaView.camera.position.toArray()')
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x+45,y+12)]);touch('touchEnd',[])
    assert weights()==before and page.evaluate('()=>qaView.camera.position.toArray()')!=camera
    front();x,y=coordinates();pen('mousePressed',x,y);touch('touchStart',[(2,x+25,y)]);touch('touchCancel',[])
    pen('mouseReleased',x,y);assert weights()!=before
    page.select_option('#joint-mode','erase')
    front();x,y=coordinates();before=weights()
    touch('touchStart',[(1,x,y)]);touch('touchStart',[(1,x,y),(2,x+30,y)]);touch('touchEnd',[])
    assert weights()==before
    # Native activity pause rolls back a started weight edit.
    front();x,y=coordinates();touch('touchStart',[(1,x,y)])
    page.evaluate("()=>window.dispatchEvent(new Event('sculta-native-pause'))")
    touch('touchEnd',[]);assert weights()==before
    page.tap('[data-joint=paint]')
    page.reload();page.wait_for_selector('.scene-item');page.tap('#gap17-layout')
    page.select_option('#gap17-pick-scope','face');assert page.input_value('#gap17-pick-tap')=='none'
    page.select_option('#gap17-edit-scope','weight-add');assert page.input_value('#gap17-edit-one')=='orbit'
    page.tap('#gap17-edit-reset');assert page.input_value('#gap17-edit-one')=='edit'
    out=Path(os.getenv('SCULTA_GAP17_EVIDENCE','/tmp/gap17-ui2-evidence'));out.mkdir(exist_ok=True,parents=True)
    page.locator('#gap17-edit-scope').scroll_into_view_if_needed()
    page.screenshot(path=str(out/'paint-gesture-settings.png'))
    assert not errors,errors
    print('PASS weight paint, no camera-induced weight edits, palm/second touch/pause cancellation, profile persistence/reset')
    b.close()
