"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import os
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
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
    print('initial',scene.all_inner_texts())
    page.evaluate('window.NativeBridge={saveExport:(name,mime,bytes)=>{window.snapshot=bytes}}')

    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    scene.last.tap()
    page.tap('#add-mirror-modifier')
    assert page.locator('.modifier-card').count() == 1
    page.select_option('#export-format','scultaproject')
    page.tap('#export-button')
    for _ in range(120):
        if page.evaluate('!!window.snapshot'): break
        page.wait_for_timeout(50)
    assert page.evaluate('!!window.snapshot'),page.inner_text('.toast')
    import json, base64, struct
    saved = json.loads(base64.b64decode(page.evaluate('window.snapshot')))
    raw = base64.b64decode(saved['sceneSnapshot']['data'])
    end = 20 + struct.unpack_from('<I',raw,12)[0]
    for field, value in [('scultaPaint',{'layers':[]}), ('scultaMask',[2])]:
        doc = json.loads(raw[20:end])
        mesh = next(n for n in doc['nodes'] if 'mesh' in n)
        mesh.setdefault('extras',{})[field] = value
        chunk = json.dumps(doc).encode()
        chunk += b' ' * (-len(chunk)%4)
        size = 20 + len(chunk) + len(raw) - end
        glb = raw[:8] + struct.pack('<II',size,len(chunk)) + b'JSON' + chunk + raw[end:]
        saved['sceneSnapshot']['data'] = base64.b64encode(glb).decode()
        saved['name'] = 'Broken scene'
        payload = base64.b64encode(json.dumps(saved).encode()).decode()
        page.evaluate("data=>window.onNativeImport('broken.scultaproject','',data)",payload)
        assert page.input_value('#project-name') != 'Broken scene', field
        assert page.locator('.modifier-card').count() == 1
    page.tap('#undo-edit-button')
    assert page.locator('.modifier-card').count() == 0, 'Lost undo history'
    page.tap('#add-mirror-modifier')
    page.evaluate('''async () => {
      const {packProject} = await import('./js/project-core.mjs');
      const {base64ToBytes,bytesToBase64} = await import('./js/core.mjs');
      const project = JSON.parse(new TextDecoder().decode(base64ToBytes(window.snapshot)));
      const bytes = packProject(project,base64ToBytes(project.sceneSnapshot.data));
      window.snapshot = bytesToBase64(bytes);
      bytes[bytes.length - 1] ^= 1;
      await window.onNativeImport('bad.scultaproject','',bytesToBase64(bytes));
    }''')
    assert 'damaged' in page.inner_text('.toast')
    assert page.locator('.modifier-card').count() == 1
    page.tap('#reset-button')
    page.evaluate("()=>window.onNativeImport('restore.scultaproject','',window.snapshot)")
    assert page.locator('.modifier-card').count() == 1, 'Lost stack or selection'
    page.tap('#add-bevel-modifier')
    assert page.locator('.modifier-card').count() == 2
    page.tap('#apply-modifiers')
    page.wait_for_selector('.modifier-card',state='detached')
    assert page.locator('.modifier-card').count() == 0
    if os.getenv('SCULTA_OUTLINER_VISIBILITY')=='1':
        from playwright.sync_api import expect
        row=page.locator('.object-row').filter(has=page.get_by_role('button',name='block',exact=False)).last
        hide=row.get_by_role('button',name='Hide block')
        show=row.get_by_role('button',name='Show block')
        hide.tap(timeout=2000)
        expect(show).to_be_visible()
        expect(row.locator('.scene-item')).to_be_disabled()
        page.tap('#undo-button')
        expect(hide).to_be_visible()
        page.tap('#redo-button')
        expect(show).to_be_visible()
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        page.evaluate("()=>window.onNativeImport('hidden.scultaproject','',window.snapshot)")
        expect(page.locator('#toast')).to_contain_text('Opened project')
        expect(show).to_be_visible()
        show.tap()
        expect(hide).to_be_visible()
        expect(row.locator('.scene-item')).to_be_enabled()
        print('PASS hide, undo, redo, project reopen and show from the object list')
    assert not errors
    print('PASS editable modifier stack and selection')
