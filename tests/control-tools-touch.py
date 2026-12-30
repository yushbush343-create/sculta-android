"""An AI finds, uses and sees app controls through the MCP gate, and is kept out of its own access settings, secrets and sharing."""
import base64, functools, http.server, json, os, re, shutil, subprocess, sys, tempfile, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item', state='attached')
    page.evaluate('()=>{window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}}')
    def start(name, args): page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args])
    def finish(ok=True):
        page.wait_for_function('()=>window.result'); r = page.evaluate('()=>window.result')
        assert bool(r.get('ok', not r.get('error'))) == ok, json.dumps(r)[:600]
        return r.get('result', r) if ok else json.dumps(r)
    def call(name, ok=True, **args): start(name, args); return finish(ok)
    def access(mode): page.evaluate("m=>{const e=document.querySelector('#mcp-access');e.value=m;e.dispatchEvent(new Event('change'))}", mode)
    def one(search, panel=None, kind=None):
        found = call('controls', search=search, **({'panel': panel} if panel else {}))['controls']
        found = [c for c in found if not kind or c['kind'] == kind]
        assert found, (search, panel); return found[0]

    access('read'); overview = call('controls'); print(overview['total'], 'controls in', len(overview['panels']), 'panels')
    assert 'MAIN TOOLS' in overview['guide'] and page.evaluate("()=>document.querySelector('#mcp-guide').textContent") == overview['guide']
    assert overview['total'] > 1200 and not any(re.search('Connect an AI', k) for k in overview['panels'])
    # Every listed control, not just a search, stays clear of what belongs to the person.
    refs, at = [], 0
    while at < 5000:
        part = call('controls', panel='e', offset=at)['controls']
        if not part: break
        refs += part; at += len(part)
    text = ' '.join(c['control'] + ' ' + c['label'] for c in refs).lower()
    for bad in ['mcp-', 'token', 'password', 'invitation', 'gap19', 'gap16-sync', 'allow this prompt', 'allow these specific', 'connect library', 'worker url', 'online library']: assert bad not in text, bad
    assert not {c['kind'] for c in refs} & {'file', 'password', 'url'}
    assert len({c['control'] for c in refs}) == len(refs)
    # Read access finds but never changes; blocked controls cannot be guessed.
    slider = one('exposure', kind='range')
    assert 'read-only' in call('control_use', False, control=slider['control'], value=slider['max'])
    access('always')
    for guess in ['#mcp-access', '#mcp-approve', '#mcp-start', '#asset-delete', '#gap19-install', '#gap16-sync-invite']:
        assert 'not open to AI' in call('control_use', False, control=guess, value='always'), guess
    # Set, refuse out of range, roll back through the normal gate.
    r = call('control_use', control=slider['control'], value=slider['max']); assert r['now']['value'] == slider['max'], r
    assert 'Use a number' in call('control_use', False, control=slider['control'], value='99999')
    assert 'not available' in call('control_use', False, control='#export-format', value='nonsense')
    # The phone review names the exact control.
    access('review'); start('control_use', {'control': '#uv-open'}); page.wait_for_selector('#mcp-approve', state='visible')
    shown = page.inner_text('#mcp-review-data'); assert '"action": "press"' in shown and '"control": "' in shown, shown
    page.locator('#mcp-reject').tap(); assert 'declined' in finish(False)
    # The job that had no tool before: mask a clip in the video sequencer and look at it.
    access('always')
    with tempfile.TemporaryDirectory() as folder:
        clip = Path(folder, 'clip.webm')
        subprocess.run([os.getenv('FFMPEG') or shutil.which('ffmpeg'), '-v', 'error', '-f', 'lavfi', '-i', "nullsrc=s=320x180:r=30:d=0.03,geq=lum='random(1)*255':cb=128:cr=128,boxblur=2,loop=30:1:0,scroll=h=0.006", '-c:v', 'libvpx', '-b:v', '1M', str(clip)], check=True)
        page.set_input_files('#media-sequencer-root input[type=file]', str(clip))
        page.wait_for_function("()=>/clip\\.webm/.test(document.querySelector('#media-sequencer-root').textContent)")
    def use(label, value=None, kind=None):
        c = next(c for c in call('controls', search=label)['controls'] if c['label'].startswith(label) and (not kind or c['kind'] == kind) and re.search('sequence|Media|Clip|Mask', c['panel']))
        return call('control_use', control=c['control'], **({} if value is None else {'value': value}))
    use('Add clip.webm')
    for name, value in {'Mask center X': '.5', 'Mask center Y': '.5', 'Mask width': '.3', 'Mask height': '.4'}.items():
        c = next(c for c in call('controls', panel='Clip inspector > Mask')['controls'] if c['label'] == name); call('control_use', control=c['control'], value=value)
    before = call('canvas_view', control=one('Sequence preview', kind='canvas')['control'])
    use('Set mask here', kind='button'); page.wait_for_timeout(800)
    after = call('canvas_view', control=one('Sequence preview', kind='canvas')['control'])
    assert after['mimeType'] == 'image/png' and base64.b64decode(after['data'])[:4] == b'\x89PNG' and after['data'] != before['data']
    if len(sys.argv) > 1: Path(sys.argv[1], 'ai-mask.png').write_bytes(base64.b64decode(after['data']))
    print(use('Track forward')['messages'])
    page.wait_for_function("()=>[...document.querySelectorAll('#media-sequencer-root summary')].some(e=>Number(e.textContent.match(/^Mask · (\\d+) keys/)?.[1])>1)")
    assert not errors, errors
    print('PASS')
    browser.close()
