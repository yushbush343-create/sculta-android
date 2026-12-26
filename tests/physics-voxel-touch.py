"""Drop my model and the finer voxel remesh, by touch and through MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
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
        return data
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    def apart(a, b): # mean colour difference, 0-255
        return page.evaluate('''async pair=>{const [x,y]=await Promise.all(pair.map(async d=>{const i=await createImageBitmap(new Blob([Uint8Array.from(atob(d),c=>c.charCodeAt(0))])),c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);return c.getImageData(0,0,i.width,i.height).data}));let n=0;for(let i=0;i<x.length;i++)n+=Math.abs(x[i]-y[i]);return n/x.length}''', [a, b])
    call('select', {'id': call('scene')['items'][0]['id']}); shot('0.png'); home = shot('1-home.png'); print('noise', apart(home, shot('1-home.png')))
    seen = lambda name: apart(home, shot(name))
    dropped = call('phys_drop_model', {'mode': 'parts', 'tilt': 20}); print('bodies', [(b['id'], b['shape']) for b in (dropped.get('value') or dropped)['bodies']])
    assert shot('2-lifted.png') != home
    for _ in range(3): call('phys_step', {'steps': 120})
    landed = shot('3-landed.png'); assert landed != home
    call('phys_end_model', {'keep': False}); d = seen('4-back.png'); print('back', d); assert d < .5, d
    # Touch
    panel = page.locator('#gap7-physics-panel')
    page.evaluate("()=>{for(let e=document.querySelector('#gap7-physics-panel');e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    for id in ('drop-mode', 'drop-tilt', 'drop-bounce', 'drop-btn', 'drop-back-btn', 'drop-keep-btn'):
        control = page.locator('#gap7-physics-' + id); control.scroll_into_view_if_needed(); box = control.bounding_box()
        assert box['height'] >= 44 and box['x'] >= 0 and box['x'] + box['width'] <= 390, (id, box)
    if folder: page.screenshot(path=str(folder / '5-panel.png'))
    page.locator('#gap7-physics-drop-btn').tap(); page.wait_for_timeout(2500)
    page.locator('#gap7-physics-drop-keep-btn').tap(); assert 'Undo takes' in panel.inner_text(), panel.inner_text()
    d = seen('6-kept.png'); print('kept', d); assert d > 1, d
    steps = int(panel.inner_text().split('Undo takes ')[1].split()[0])
    for _ in range(steps): call('undo')
    d = seen('7-undone.png'); print('undone', d); assert d < .5, d
    # Voxel
    page.locator('.scene-item').first.tap()
    out = call('remesh', {'cells': 64, 'budget': 60000}); print('remesh', out)
    assert 1000 < out['triangles'] <= 60000 and abs(out['volumeChangePercent']) < 2
    shot('8-voxel.png'); call('undo')
    assert 'cells' in call('remesh', {'cells': 50}, ok=False)
    assert not errors, errors
    browser.close()
print('drop my model, finer voxels: passed')
