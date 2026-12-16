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
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    scene=page.locator('.scene-item')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    scene.last.tap()
    page.tap('[data-view=front]')
    page.tap('#cage-toggle')
    canvas=page.locator('#viewport-canvas')
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(500)
    box=canvas.bounding_box()
    for x,y in [(-30,30),(30,30),(30,-30),(-30,-30)]:
        page.touchscreen.tap(box['x']+box['width']/2+x,box['y']+box['height']/2+y)
    page.tap('[data-cage=face]')
    assert '1/1 quads' in page.inner_text('#cage-report')
    page.tap('#cage-panel summary')
    page.select_option('#cage-tool',index=1)
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(300)
    box=canvas.bounding_box()
    page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2+10)
    density=page.inner_text('#cage-density')
    assert '▃' in density,density
    def click(name):
        page.tap(f'[data-cage={name}]')
    click('preview')
    page.tap('#cage-bent')
    print(page.inner_text('#cage-strain'))
    assert 'Preview:' in page.inner_text('#cage-strain')
    click('cancel')
    assert '1/1 quads' in page.inner_text('#cage-report')
    click('preview')
    click('apply')
    click('undo')
    assert '1/1 quads' in page.inner_text('#cage-report')
    click('redo')
    assert '160/160 quads' in page.inner_text('#cage-report')
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    click('export')
    obj=page.evaluate('atob(window.data)')
    assert obj.count('\nf ')==160
    Path('/tmp/guide27.obj').write_text(obj)
    page.evaluate('window.data=null')
    page.tap('#cage-toggle')
    page.select_option('#export-format','scultaproject')
    page.tap('#export-button')
    page.wait_for_function('()=>!!window.data')
    page.evaluate("()=>window.onNativeImport('demo.scultaproject','',window.data)")
    scene.last.tap()
    page.tap('#cage-toggle')
    assert '160/160 quads' in page.inner_text('#cage-report')
    assert page.inner_text('#cage-density')==density and not errors
    print('PASS guided cage')
