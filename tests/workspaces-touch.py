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
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    page.tap('.modifier-panel .fold-section',timeout=2500)
    assert not page.is_visible('#add-mirror-modifier')
    pen=page.context.new_cdp_session(page)
    rect=page.locator('.modifier-panel .fold-section').bounding_box()
    for event in ['mousePressed','mouseReleased']:
        pen.send('Input.dispatchMouseEvent',dict(type=event,pointerType='pen',button='left',clickCount=1,
            x=rect['x']+20,y=rect['y']+20))
    assert page.is_visible('#add-mirror-modifier')
    page.wait_for_selector('#workspace',timeout=3000)
    for name,selector in [('model','.mesh-edit-panel'),('sculpt','#sculpt-mode-toggle'),('uv','#uv-open'),('paint','.material-panel'),('rig','#rig-auto'),('animate','#animation-keyframe'),('render','#studio summary')]:
        page.select_option('#workspace',name)
        assert page.is_visible(selector),name
    page.tap('#fold-tools')
    assert not page.is_visible('#studio summary')
    page.tap('#fold-tools')
    page.tap('#focus-view')
    page.set_viewport_size({'width':844,'height':390})
    assert page.locator('#viewport').bounding_box()['width']>790
    page.keyboard.press('Escape')
    page.keyboard.press('Control+k')
    page.fill('#command-query','mirror')
    page.keyboard.press('Enter')
    assert page.is_visible('#add-mirror-modifier')
    page.locator('.scene-item').last.tap()
    page.fill('#collection','Body')
    page.tap('#assign-group')
    page.tap('.lock-item')
    assert page.locator('.scene-item').last.is_disabled()
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    for fmt in ['glb','stl']:
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.data',timeout=10000)
        assert page.evaluate("!atob(window.data).includes('scultaOrganization')")
        page.evaluate('window.data=null')
    page.select_option('#export-format','scultaproject')
    page.tap('#export-button')
    page.wait_for_function('()=>!!window.data')
    page.select_option('#workspace','render')
    page.evaluate("()=>window.onNativeImport('demo.scultaproject','',window.data)")
    assert page.input_value('#workspace')=='model'
    assert 'Body' in page.inner_text('#scene-list')
    assert page.locator('.scene-item').last.is_disabled()
    page.tap('.lock-item')
    page.locator('.scene-item').last.tap()
    assert page.is_enabled('#apply-transform') and not errors
    print('PASS workspaces, shortcuts, grouping and locks')
