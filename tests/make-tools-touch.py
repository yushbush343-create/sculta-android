"""3D text, trees, scatter and smooth subdivision by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, functools, http.server, os, shutil, sys, threading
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
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    def shot(name):
        data = call('render')['data']
        if folder: (folder / name).write_bytes(base64.b64decode(data))
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    page.evaluate("()=>{const d=document.querySelector('#make');d.open=true;d.scrollIntoView()}")
    def press(button, words):
        page.locator(f'#make-{button}').tap(); page.wait_for_function("w=>document.querySelector('#make-status').textContent.includes(w)", arg=words)
    meshes = lambda: [x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh']
    first = meshes()[-1]['id']; start = shot('n-plain.png'); before = len(meshes())
    page.fill('#make-text', 'Sculta\n3D 68'); press('text-add', 'Text added'); shot('n-text.png')
    if folder: page.locator('#make-text-add').scroll_into_view_if_needed(); page.screenshot(path=str(folder / 'panel.png'))
    assert len(meshes()) == before + 1
    page.locator('#undo-button').tap(); assert len(meshes()) == before
    page.fill('#make-text', ' '); press('text-add', 'Type some text')
    for kind, season in [('oak', 'summer'), ('ash', 'autumn'), ('aspen', 'blossom'), ('pine', 'snow'), ('bush', 'summer')]:
        page.select_option('#make-kind', kind); page.select_option('#make-season', season); press('tree-add', 'Tree added')
        assert len(meshes()) == before + 1; shot(f'n-{kind}.png')
        page.locator('#undo-button').tap(); assert len(meshes()) == before
        page.evaluate("()=>document.querySelector('#make-status').textContent=''")
    tree = call('add_tree', {'kind': 'pine', 'seed': 4, 'size': .015, 'leaves': .2}); assert abs(tree['position'][0]) > 0
    done = call('scatter', {'source': tree['uuid'], 'ground': first, 'count': 5, 'scale': .8, 'seed': 2}); assert done['copies'] >= 3, done
    shot('n-scatter.png'); call('scatter', {'source': first, 'ground': first}, ok=False)
    page.locator('#undo-button').tap(); page.locator('#undo-button').tap(); assert len(meshes()) == before
    page.evaluate("()=>{document.querySelector('#make').open=false;document.querySelector('#make').open=true}"); page.wait_for_function("()=>document.querySelector('#make-source').options.length>0")
    press('scatter-add', 'two different parts')
    box = page.locator('#make-upright').bounding_box(); assert box['height'] >= 44, box
    call('add_text', {'text': 'Hi', 'font': 'serif', 'size': .05, 'color': '#ff8800'}); call('add_text', {'text': 'x', 'color': 'red;'}, ok=False)
    page.select_option('#workspace', 'model'); page.locator('.scene-item').last.tap(); page.locator('#add-subsurf-modifier').tap()
    page.wait_for_function("()=>document.querySelectorAll('.modifier-card').length===1"); shot('n-subsurf.png')
    assert not errors, errors
    print('text, trees, scatter, smooth subdivision: passed')
    browser.close()
