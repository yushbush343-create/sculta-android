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
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    page.locator('.scene-item').last.tap()
    page.tap('#sculpt-mode-toggle')
    page.tap('#sculpt-mask-invert')
    page.tap('#sculpt-mode-toggle')
    page.fill('#transform-x','1')
    page.tap('#apply-transform')
    def remote(direction):
        page.select_option('#mcp-access','review')
        page.evaluate("name => { window.result=null; window.__scultaMcpDispatch('sculta_'+name,{},'test'); }",direction)
        page.tap('#mcp-approve')
        page.wait_for_function("()=>!!window.result")
        reply=page.evaluate('window.result')
        assert reply['ok'], reply
        return reply['result']['scope']
    assert remote('undo') == 'viewport'
    page.tap('#undo-button')
    assert 'sculpt' in page.inner_text('#toast')
    assert remote('redo') == 'sculpt'
    page.tap('#redo-button')
    assert 'viewport' in page.inner_text('#toast')
    page.tap('#undo-button')
    page.tap('#apply-transform')
    assert page.is_disabled('#redo-button')
    assert not errors
    print('PASS toolbar and MCP mixed history')
