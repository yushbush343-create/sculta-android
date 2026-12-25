"""Chromium actual editor tool customization: mouse, keyboard, CDP touch hold.
Requires prepared engine and Chromium. This is emulated input, not hardware.
"""
from pathlib import Path
import functools,http.server,threading,shutil,os
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(60000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').first.tap()
    page.tap('#gap17-layout')
    page.select_option('#gap17-tool-key-vertex','v')
    page.select_option('#gap17-tool-key-face','v')
    assert 'conflict' in page.locator('#gap17-setting-status').inner_text().lower()
    assert page.input_value('#gap17-tool-key-face')==''
    page.select_option('#gap17-tool-hold-select','face')
    page.locator('#gap17-tool-hold-select').scroll_into_view_if_needed()
    evidence=Path(os.getenv('SCULTA_GAP17_EVIDENCE','/tmp/gap17-evidence'));evidence.mkdir(parents=True,exist_ok=True)
    page.screenshot(path=str(evidence/'tool-shortcuts-settings.png'))
    page.tap('#gap17-settings button[aria-label^=Close]')
    page.locator('#gap17-tool-hold').scroll_into_view_if_needed()
    page.screenshot(path=str(evidence/'tool-shortcut-toolbar.png'))
    page.locator('#viewport-canvas').focus()
    page.keyboard.press('v')
    assert page.locator('[data-component-mode=vertex]').evaluate("e=>e.classList.contains('active')")
    page.tap('#gap17-tool-hold')
    assert page.locator('[data-component-mode=vertex]').evaluate("e=>e.classList.contains('active')")
    hold=page.locator('#gap17-tool-hold')
    hold.scroll_into_view_if_needed();rect=hold.bounding_box()
    x,y=rect['x']+rect['width']/2,rect['y']+rect['height']/2
    cdp=page.context.new_cdp_session(page)
    # A drag away cancels the assigned shortcut rather than firing on release.
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+22,'y':y+12}]})
    page.wait_for_timeout(470)
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    assert page.locator('[data-component-mode=vertex]').evaluate("e=>e.classList.contains('active')")
    hold.scroll_into_view_if_needed();rect=hold.bounding_box();x,y=rect['x']+rect['width']/2,rect['y']+rect['height']/2
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    page.wait_for_timeout(470)
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    assert page.locator('[data-component-mode=face]').evaluate("e=>e.classList.contains('active')")
    # Keyboard accessible alternative to hold, and normal mouse editing selection.
    page.locator('[data-component-mode=object]').click()
    hold.focus();page.keyboard.press('Enter')
    assert page.locator('[data-component-mode=face]').evaluate("e=>e.classList.contains('active')")
    page.locator('[data-component-mode=object]').click()
    page.select_option('#workspace','sculpt')
    page.tap('#gap17-layout')
    page.select_option('#gap17-tool-key-brush-draw','v')
    page.select_option('#gap17-tool-hold-select','brush-smooth')
    page.tap('#gap17-settings button[aria-label^=Close]')
    page.tap('#sculpt-mode-toggle')
    page.wait_for_selector('#sculpt-brush:enabled')
    page.select_option('#sculpt-brush','smooth')
    page.locator('#viewport-canvas').focus()
    page.keyboard.press('v')
    assert page.input_value('#sculpt-brush')=='draw'
    # During an active real pen input the shortcut may not change the selected brush.
    page.evaluate("""async()=>{const {ScultaViewport}=await import('/js/viewport.mjs');const old=ScultaViewport.prototype.setSculptMode;ScultaViewport.prototype.setSculptMode=function(...a){window.gap17ShortcutView=this;return old.apply(this,a);};}""")
    page.tap('#sculpt-mode-toggle');page.tap('#sculpt-mode-toggle')
    page.select_option('#sculpt-brush','smooth')
    canvas=page.locator('#viewport-canvas');canvas.evaluate("e=>e.scrollIntoView({block:'center'})")
    bounds=canvas.bounding_box();px=bounds['x']+bounds['width']*.5;py=bounds['y']+bounds['height']*.6
    cdp.send('Input.dispatchMouseEvent',{'type':'mousePressed','x':px,'y':py,'button':'left','buttons':1,'clickCount':1,'pointerType':'pen','force':.8})
    assert page.evaluate("()=>gap17ShortcutView.activePointers.size>0")
    page.keyboard.press('v')
    assert page.input_value('#sculpt-brush')=='smooth'
    cdp.send('Input.dispatchMouseEvent',{'type':'mouseReleased','x':px,'y':py,'button':'left','buttons':0,'clickCount':1,'pointerType':'pen','force':0})
    page.locator('#viewport-canvas').focus();page.keyboard.press('v')
    assert page.input_value('#sculpt-brush')=='draw'
    page.locator('#gap17-tool-hold').focus();page.keyboard.press('Enter')
    assert page.input_value('#sculpt-brush')=='smooth'
    page.tap('#sculpt-mode-toggle')
    page.reload()
    page.wait_for_selector('.scene-item')
    page.select_option('#workspace','model')
    page.tap('#gap17-layout')
    assert page.input_value('#gap17-tool-key-vertex')=='v'
    assert page.input_value('#gap17-tool-hold-select')=='face'
    page.tap('#gap17-settings button[aria-label^=Close]')
    assert not errors,errors
    print('PASS actual tool shortcut conflicts, touch hold / cancellation, mouse selection, keyboard activation, scoped brush and component selection, reload')
    b.close()
