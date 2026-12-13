"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import base64, sys, struct, json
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
    page.add_init_script("window.NativeBridge={copyMcpUrl:value=>window.copied=value,getMcpSettings:()=>JSON.stringify({connectCode:'test-secret'})}")
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    assert 'test-secret' not in page.inner_text('body')
    page.tap('#mcp-copy-code')
    assert page.evaluate('window.copied') == 'test-secret'
    scene=page.locator('.scene-item')
    print('initial',scene.all_inner_texts())
    page.once('dialog',lambda dialog: dialog.accept())
    fixture = Path(sys.argv[1]).read_bytes()
    page.evaluate("data=>window.onNativeImport('StudioFixture.glb','model/gltf-binary',data)",base64.b64encode(fixture).decode())
    assert page.input_value('#code-editor').strip() == 'StudioFixture = load("StudioFixture.glb")'
    page.tap('#reset-button')
    page.fill('#code-editor','StudioFixture = load("StudioFixture.glb")')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    print(page.locator('.toast').inner_text())
    assert scene.count() > 0
    assert '1.00s' in page.inner_text('#animation-time-readout')
    page.reload()
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate('window.NativeBridge.saveExport=(name,mime,bytes)=>{window.snapshot=bytes}')
    assert page.is_enabled('#animation-time'), 'Timeline disabled after build'
    page.evaluate("""() => { const t=document.querySelector('#animation-time');
        for(const time of [1,0,.5]) { t.value=time; t.dispatchEvent(new Event('input')); } } """)
    assert page.inner_text('#animation-time-readout').startswith('0.50s')
    for fmt in ['scultaproject','glb']:
        page.select_option('#export-format',fmt)
        page.evaluate('window.snapshot=null')
        page.tap('#export-button')
        page.wait_for_selector('#export-button:enabled')
        assert page.evaluate('!!window.snapshot'), page.inner_text('.toast')
        if fmt=='scultaproject':
            page.tap('#reset-button')
            page.evaluate("()=>window.onNativeImport('test.scultaproject','',window.snapshot)")
            assert scene.count() > 0
            assert page.inner_text('#animation-time-readout') == '0.50s / 1.00s'
    data=base64.b64decode(page.evaluate('window.snapshot'))
    if len(sys.argv)>2: Path(sys.argv[2]).write_bytes(data)
    doc=json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
    assert any('skin' in doc['nodes'][i] for i in doc['scenes'][0]['nodes'])
    assert len(doc['skins'][0]['joints'])==18
    assert [c['name'] for c in doc['animations']]==['Wave']
    assert {'weights','rotation'} <= {c['target']['path'] for c in doc['animations'][0]['channels']}
    assert not errors
    print('PASS GLB build, project and animated export')
