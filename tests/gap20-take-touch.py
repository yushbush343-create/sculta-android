"""A minute of simulation on disk in the live editor: drag Take, choose a part, close the page mid-take, recover, keep, undo. Needs Python Playwright and prepared assets."""
import functools, http.server, os, shutil, sys, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    context = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True); errors = []
    def launch():
        page = context.new_page(); page.set_default_timeout(60000)
        page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
        page.evaluate("""()=>{window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)};
          const a=document.querySelector('#mcp-access');a.value='always';a.dispatchEvent(new Event('change',{bubbles:true}));
          const w=document.querySelector('#workspace');w.value='animate';w.dispatchEvent(new Event('change',{bubbles:true}));
          for(let e=document.querySelector('#gap7-physics-panel');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}""")
        return page
    def call(page, name, args=None):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null'); reply = page.evaluate('window.result'); assert reply['ok'], (name, reply)
        r = reply['result']; return r.get('value', r)
    status = lambda page: page.locator('#gap7-physics-status').inner_text()
    def tap(page, name):
        b = page.locator(f'#gap7-physics-{name}'); b.scroll_into_view_if_needed(); box = b.bounding_box()
        assert box['height'] >= 44 and box['x'] >= 0 and box['x'] + box['width'] <= 390, (name, box); b.tap()
    def drag(page, share):
        s = page.locator('#gap7-physics-sim-take'); s.scroll_into_view_if_needed(); b = s.bounding_box(); old = status(page)
        page.touchscreen.tap(b['x'] + b['width'] * share, b['y'] + b['height'] / 2)
        page.wait_for_function("t=>{const n=document.querySelector('#gap7-physics-status').innerText;return n!==t&&n.includes('take runs from')}", arg=old)
        return page.evaluate('window.__gap7Physics.host.sim.pause().take')
    page = launch(); count = lambda pg: len(call(pg, 'scene')['items']); n = count(page)
    call(page, 'phys_sim_start', {'kind': 'cloth', 'fabric': 'silk', 'wind': 6}); began = time.time()
    for _ in range(13): r = call(page, 'phys_sim_step', {'seconds': 5})
    print('65 s simulated in', round(time.time() - began, 1), 's', r['take']); assert r['take']['onDisk'] and r['take']['to'] - r['take']['from'] >= 59.9
    began = time.time(); a = drag(page, .3); print('looked back to', a['at'], 'in', round(time.time() - began, 2), 's'); assert 15 < a['at'] - a['from'] < 23, a
    tap(page, 'sim-from-btn'); assert 'starts at' in status(page)
    b = drag(page, .6); tap(page, 'sim-to-btn'); assert 'ends at' in status(page)
    if folder: page.screenshot(path=str(folder / 'take.png'))
    tap(page, 'sim-film-btn'); page.wait_for_function("()=>document.querySelector('#gap7-physics-status').innerText.includes('now an animation')")
    seconds = float(status(page).split()[0]); assert abs(seconds - (b['at'] - a['at'])) < .4, (seconds, a, b); call(page, 'undo'); assert count(page) == n
    tap(page, 'sim-recover-btn'); page.wait_for_function("()=>document.querySelector('#gap7-physics-status').innerText.includes('no take')")
    # The page closes while a simulation runs.
    call(page, 'phys_sim_start', {'kind': 'liquid', 'liquid': 'honey', 'amount': 'small'})
    for _ in range(2): r = call(page, 'phys_sim_step', {'seconds': 5})
    page.evaluate('window.__gap7Physics.host.sim.play()'); page.wait_for_timeout(300); page.close(run_before_unload=False)
    page = launch(); assert count(page) == n
    tap(page, 'sim-recover-btn'); page.wait_for_function("()=>document.querySelector('#gap7-physics-status').innerText.includes('The take is back')"); print(status(page))
    t = page.evaluate('window.__gap7Physics.host.sim.pause().take'); assert t['to'] - t['from'] >= 9.9 - 2.1, t
    early = call(page, 'phys_sim_scrub', {'time': t['from'] + 2}); assert abs(early['take']['at'] - t['from'] - 2) < .1
    k = call(page, 'phys_sim_end', {'keep': True, 'animate': True, 'from': 1, 'to': 3}); print(k); assert k['animated'] and abs(k['seconds'] - 2) < .3; call(page, 'undo'); assert count(page) == n
    assert not errors, errors
    browser.close()
print('ok')
