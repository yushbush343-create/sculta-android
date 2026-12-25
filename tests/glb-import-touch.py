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
    page.add_init_script("window.NativeBridge={rotateMcpCredentials:()=>{window.rotated=true;window.onMcpStatus({state:'rotated'})},copyMcpUrl:value=>window.copied=value,getMcpSettings:()=>JSON.stringify({connectCode:window.rotated?'new-secret':'test-secret'})}")
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    assert 'test-secret' not in page.inner_text('body')
    page.tap('#mcp-copy-code')
    assert page.evaluate('window.copied') == 'test-secret'
    page.once('dialog',lambda dialog: dialog.dismiss())
    page.tap('#mcp-rotate')
    assert not page.evaluate('!!window.rotated')
    page.once('dialog',lambda dialog: dialog.accept())
    page.tap('#mcp-rotate')
    page.tap('#mcp-copy-code')
    assert page.evaluate('window.copied') == 'new-secret'
    assert 'new-secret' not in page.inner_text('body')
    scene=page.locator('.scene-item')
    print('initial',scene.all_inner_texts())
    page.once('dialog',lambda dialog: dialog.accept())
    fixture = Path(sys.argv[1]).read_bytes()
    multi = '--multi' in sys.argv
    if multi:
        end = 20 + struct.unpack_from('<I', fixture, 12)[0]
        model = json.loads(fixture[20:end])
        wave = model['animations'][0]
        # Reverse the pose keys and stretch the second take to two seconds.
        binary = bytearray(fixture[end+8:])
        samplers = []
        for sampler in wave['samplers']:
            new = dict(sampler)
            for field in ['input', 'output']:
                acc = model['accessors'][sampler[field]]
                view = model['bufferViews'][acc['bufferView']]
                assert acc['count'] == 2 and not acc.get('byteOffset')
                start = view.get('byteOffset', 0)
                size = view['byteLength']
                keys = binary[start:start+size]
                clone = dict(acc, bufferView=len(model['bufferViews']))
                if field == 'input':
                    keys = struct.pack('<ff', 0, 2)
                    clone['max'] = [2]
                else:
                    keys = keys[size//2:] + keys[:size//2]
                model['bufferViews'].append(dict(view, byteOffset=len(binary)))
                binary.extend(keys)
                new[field] = len(model['accessors'])
                model['accessors'].append(clone)
            samplers.append(new)
        model['buffers'][0]['byteLength'] = len(binary)
        model['animations'].append(dict(wave, name='Lower arm', samplers=samplers))
        chunk = json.dumps(model).encode()
        chunk += b' ' * (-len(chunk) % 4)
        size = 20 + len(chunk) + 8 + len(binary)
        fixture = fixture[:8] + struct.pack('<II',size,len(chunk)) + b'JSON' + chunk + struct.pack('<I',len(binary)) + b'BIN\0' + binary
        if sys.argv[-1] != '--multi': Path(sys.argv[-1]).write_bytes(fixture)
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
    if multi:
        picker = page.locator('#imported-clip')
        assert picker.is_visible()
        page.tap('#animation-play')
        picker.select_option('1')
        assert page.inner_text('#animation-status') == 'READY'
        assert page.inner_text('#animation-time-readout').startswith('0.00s / 2.00s')
    assert page.is_enabled('#animation-time'), 'Timeline disabled after build'
    page.evaluate("""() => { const t=document.querySelector('#animation-time');
        for(const time of [1,0,.5]) { t.value=time; t.dispatchEvent(new Event('input')); } } """)
    assert page.inner_text('#animation-time-readout').startswith('0.50s')
    page.evaluate('''async () => {
      NativeBridge.completeMcpRequest = (_, data) => window.reply = JSON.parse(data);
      await window.__scultaMcpDispatch('sculta_inspect',{},'test');
    }''')
    assert page.evaluate('window.reply.result.source') == 'viewport'
    for fmt in ['scultaproject','glb']:
        page.select_option('#export-format',fmt)
        page.evaluate('window.snapshot=null')
        page.tap('#export-button')
        for _ in range(180):
            if page.evaluate('!!window.snapshot'): break
            page.wait_for_timeout(50)
        assert page.evaluate('!!window.snapshot'), page.inner_text('.toast')
        if fmt=='scultaproject':
            page.tap('#reset-button')
            page.evaluate("()=>window.onNativeImport('test.scultaproject','',window.snapshot)")
            if multi:
                assert picker.input_value() == '1'
                assert 'Lower arm' in picker.locator('option:checked').inner_text()
            assert scene.count() > 0
            assert page.inner_text('#animation-time-readout') == ('0.50s / 2.00s' if multi else '0.50s / 1.00s')
    data=base64.b64decode(page.evaluate('window.snapshot'))
    if len(sys.argv)>2 and sys.argv[2]!='--multi': Path(sys.argv[2]).write_bytes(data)
    doc=json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
    assert any('skin' in doc['nodes'][i] for i in doc['scenes'][0]['nodes'])
    assert len(doc['skins'][0]['joints'])==18
    assert [c['name'] for c in doc['animations']]==(['Wave','Lower arm'] if multi else ['Wave'])
    assert {'weights','rotation'} <= {c['target']['path'] for c in doc['animations'][0]['channels']}
    previous = page.input_value('#code-editor')
    page.select_option('#mcp-access','review')
    page.evaluate("() => { window.reply=null; window.__scultaMcpDispatch('sculta_build',{script:'broken = box('},'test'); }")
    page.tap('#mcp-approve')
    page.wait_for_function("()=>!!window.reply")
    assert not page.evaluate('window.reply.ok')
    assert scene.count() > 0 and page.input_value('#code-editor') == previous
    page.fill('#code-editor','broken = box(')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    assert scene.count() > 0, 'Failed build discarded the open scene'
    assert not errors
    page.evaluate("code=>{window.reply=null;window.__scultaMcpDispatch('sculta_build',{script:code},'glb')}",previous)
    page.tap('#mcp-approve')
    page.wait_for_function("()=>!!window.reply")
    assert page.evaluate('window.reply.ok'),page.evaluate('window.reply.error')
    assert page.is_enabled('#animation-time')
    print('PASS GLB build, project and animated export')
