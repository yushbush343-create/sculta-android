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
    page.wait_for_selector('#run-button:enabled')
    page.tap('#performance summary',timeout=2500)
    page.select_option('#perf-name','battery')
    assert page.input_value('#perf-fps')=='30'
    page.select_option('#perf-scale','75')
    assert page.input_value('#perf-name')=='custom'
    page.tap('#perf-adaptive')
    page.reload()
    page.wait_for_selector('#run-button:enabled')
    page.tap('#performance summary')
    assert page.input_value('#perf-scale')=='75'
    assert not page.is_checked('#perf-adaptive')
    page.wait_for_selector('#perf-report:text-matches("triangles")')
    page.tap('#perf-reset')
    assert page.input_value('#perf-name')=='balanced'
    assert page.input_value('#perf-scale')=='100'
    assert page.is_checked('#perf-adaptive')
    assert not errors
    print('PASS mobile settings, preferences, diagnostics and defaults')
