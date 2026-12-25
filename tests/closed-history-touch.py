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
    page.tap('#cage-toggle')
    page.tap('#undo-button')
    page.tap('#cage-toggle')
    assert '0/0 quads' in page.inner_text('#cage-report')
    page.tap('#redo-button')
    assert '1/1 quads' in page.inner_text('#cage-report')
    page.tap('#cage-toggle')
    page.tap('#uv-open')
    def act(a): page.tap('[data-uv='+a+']')
    act('unwrap')
    page.wait_for_selector('#uv-layer option',state='attached')
    print(page.inner_text('#uv-info'),page.inner_text('#toast'))
    act('add')
    def center(selector):
        c=page.locator(selector)
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(300)
        box=c.bounding_box()
        page.touchscreen.tap(box['x']+box['width']/2,box['y']+box['height']/2)
    def pixels():
        return page.evaluate("""()=>{const a=document.querySelector('#uv-map').getContext('2d').getImageData(0,0,512,512).data;let n=0;for(let i=0;i<a.length;i+=4)if(a[i]>210&&a[i+1]<100)n++;return n}""")
    center('#uv-map')
    n=pixels()
    assert n>0
    page.tap('#uv-open')
    page.tap('#undo-button')
    def reopen():
        page.tap('#uv-open')
        page.wait_for_selector("#uv-layer option:nth-child(2)",state="attached")
    reopen()
    assert pixels()==0
    page.tap('#redo-button')
    assert pixels()==n
    page.tap('#uv-open')
    cdp=page.context.new_cdp_session(page)
    for i in range(6):
        cdp.send('HeapProfiler.collectGarbage')
        print(i,cdp.send('Runtime.getHeapUsage'))
        reopen()
        page.tap('#uv-open')
    page.tap('#undo-button')
    page.fill('#transform-x','1')
    page.tap('#apply-transform')
    assert page.is_disabled('#redo-button') and not errors
    print('Closed history passed')
