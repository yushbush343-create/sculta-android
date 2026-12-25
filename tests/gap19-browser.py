"""Real mobile-sized Chromium addon workflow, engine/editor/GLB/undo.
Run after preparing assets: python tests/gap19-browser.py.
"""
import base64, functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.set_default_timeout(30000);errors=[]
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.on('dialog',lambda d:d.accept())
    page.goto('http://127.0.0.1:%d/index.html?workspace=all'%server.server_port)
    page.wait_for_selector('#gap19-panel');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.reply=JSON.parse(data),saveExport:(name,mime,data)=>window.exported={name,mime,data},chooseImport:()=>window.importRequests=(window.importRequests||0)+1}')
    def export():
        page.evaluate("()=>{window.reply=null;window.__scultaMcpDispatch('sculta_export',{format:'glb'},'gap19-qa')}")
        page.wait_for_function('()=>window.reply!==null');reply=page.evaluate('window.reply');assert reply['ok'],reply
        raw=base64.b64decode(reply['result']['data']);return json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')])
    def shape():
        g=export();return [(n.get('translation',[0,0,0]),n.get('rotation',[0,0,0,1]),n.get('scale',[1,1,1]),g['materials'][g['meshes'][n['mesh']]['primitives'][0].get('material',0)].get('pbrMetallicRoughness',{})) for n in g['nodes'] if 'mesh' in n]
    page.locator('.scene-item').last.tap();page.locator('#gap19-panel summary').first.tap()
    original=shape();page.select_option('#gap19-examples','sculta.example.display');page.tap('#gap19-review-example')
    page.wait_for_selector('#gap19-review:visible');page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')
    assert original==shape();assert page.locator('#gap19-review:visible').count()==1
    for box in page.locator('#gap19-review input[type=checkbox]').all():box.check()
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('saved')
    page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('rotation');assert original==shape()
    if os.getenv('SCULTA_GAP19_SCREENSHOT'):
        page.wait_for_timeout(2200);page.locator('#gap19-preview-report').scroll_into_view_if_needed();page.screenshot(path=os.environ['SCULTA_GAP19_SCREENSHOT'])
    page.tap('#gap19-cancel');assert original==shape();page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied');modified=shape();assert original!=modified
    page.tap('#undo-button');assert original==shape(),(original,shape());page.tap('#redo-button');assert modified==shape()
    # Export project through app, load it back, and independently verify edited GLB.
    page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>window.exported?.name.endsWith(".scultaproject")');d=page.evaluate('window.exported');page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d);assert modified==shape()
    page.locator('.scene-item').last.tap();page.locator('#gap19-panel summary').first.tap();page.tap('#gap19-toggle');expect(page.locator('#gap19-preview')).to_be_disabled();page.tap('#gap19-toggle')
    page.locator('#gap19-panel button',has_text='Revoke scene.transform').tap();page.tap('#gap19-preview');expect(page.locator('#gap19-status')).to_contain_text('permission denied')
    page.tap('#gap19-grant');page.wait_for_selector('#gap19-review:visible');[box.check() for box in page.locator('#gap19-review input[type=checkbox]').all()];page.tap('#gap19-install');page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_be_visible();page.tap('#gap19-cancel')
    # Install node example, copy into actual shader library and validate generated shader source.
    page.select_option('#gap19-examples','sculta.example.roughnoise');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-copy-node');expect(page.locator('#gap19-status')).to_contain_text('Copied')
    rendered=page.evaluate('''async ()=>{const {loadLibrary}=await import('./js/surface-library.mjs');const {node,graph,freeId,shader}=await import('./js/surface-graph.mjs');const {SurfaceRenderer}=await import('./js/surface-renderer.mjs');const g=loadLibrary(localStorage).get('Roughness noise');const doc=graph([g,node('surface',freeId([g]),0,0,{}, {roughnessMap:g.id})]);const r=new SurfaceRenderer();try{const data=await r.render(doc,'roughnessMap',64);return {shader:shader(doc,'roughnessMap').source,colors:new Set(data.filter((_,i)=>i%4===0)).size};}finally{r.dispose();}}''');assert 'fbm' in rendered['shader'] and rendered['colors']>10,rendered
    # Native-like package callback prepares the review, never auto-installs it.
    pkg=page.evaluate('''async()=>{const {addonExamples}=await import('./js/gap19-examples.mjs');const {sealAddon}=await import('./js/gap19-sdk.mjs');const {bytesToBase64}=await import('./js/core.mjs');return bytesToBase64(new TextEncoder().encode(JSON.stringify(await sealAddon(addonExamples().find(a=>a.id==='sculta.example.exportglb')))));}''')
    page.evaluate('b=>window.onNativeImport("example.scultaaddon","application/json",b)',pkg);page.wait_for_selector('#gap19-review:visible');assert 'Export GLB' in page.inner_text('#gap19-review');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');assert 'chooser' in page.inner_text('#gap19-preview-report');page.evaluate('window.exported=null');page.tap('#gap19-run');page.wait_for_function('()=>window.exported?.name.endsWith(".glb")');assert base64.b64decode(page.evaluate('window.exported.data'))[:4]==b'glTF'
    # Geometry repair uses the native validated mesh editor, not a fake triangle counter.
    page.locator('.scene-item').last.tap()
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    page.select_option('#gap19-examples','sculta.example.normals');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('triangles');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied');page.tap('#undo-button');assert 'Undid viewport edit' in page.inner_text('#toast');page.tap('#redo-button')
    # Actual user editor control recording, then one grouped replay and undo.
    page.locator('#gap19-macro summary').tap();page.tap('#gap19-macro-start');before_macro=shape()
    page.select_option('#transform-operation','move');page.fill('#transform-x','0.2');page.fill('#transform-y','0');page.fill('#transform-z','0');page.tap('#apply-transform');expect(page.locator('#gap19-macro output')).to_contain_text('1/64')
    page.locator('#material-color').evaluate("el=>{el.value='#654321';el.dispatchEvent(new Event('change',{bubbles:true}))}");expect(page.locator('#gap19-macro output')).to_contain_text('2/64')
    recorded=shape();assert recorded!=before_macro;page.tap('#gap19-macro-stop');page.wait_for_selector('#gap19-review:visible');[x.check() for x in page.locator('#gap19-review input').all()];page.tap('#gap19-install');page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('position');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied');replayed=shape();assert replayed!=recorded;page.tap('#undo-button');assert shape()==recorded
    # Synthetic Android pause cancels user macro recording and pending previews.
    page.tap('#gap19-macro-start');expect(page.locator('#gap19-recording-indicator')).to_be_visible();page.evaluate("window.dispatchEvent(new Event('sculta-native-pause'))");expect(page.locator('#gap19-macro output')).to_contain_text('Not recording');assert not page.locator('#gap19-recording-indicator').is_visible()
    # Native scene metadata operators reuse the Gap16 management history.
    page.locator('.scene-item').last.tap();original_name=page.locator('.scene-item.selected').inner_text()
    for addon in ['rename','hide']:
        page.select_option('#gap19-examples','sculta.example.'+addon);page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied')
        if addon=='rename':expect(page.locator('.scene-item.selected')).to_contain_text('Environment detail')
        else:assert page.locator('.scene-item.selected').count()==0
        page.tap('#undo-button');assert 'Undid viewport edit' in page.inner_text('#toast');page.locator('.scene-item').last.tap();assert page.locator('.scene-item.selected').inner_text()==original_name
    # Typed scalar height macro inserts real nodes into Landscape graph, updates
    # rendered height-map pixels, and participates in existing Landscape Undo.
    page.select_option('#workspace','model');page.locator('#landscape summary').tap();before_graph=json.loads(page.input_value('#land-graph'));before_map=page.locator('#land-map').evaluate('c=>c.toDataURL()')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    page.select_option('#gap19-examples','sculta.example.terrain');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-copy-node');expect(page.locator('#gap19-status')).to_contain_text('Inserted');after_graph=json.loads(page.input_value('#land-graph'));assert len(after_graph['nodes'])==len(before_graph['nodes'])+3;assert before_map!=page.locator('#land-map').evaluate('c=>c.toDataURL()');page.tap('#land-undo');assert json.loads(page.input_value('#land-graph'))==before_graph
    # Local library persistence and package lifecycle after reload.
    page.reload();page.wait_for_selector('#run-button:enabled');page.locator('#gap19-panel summary').first.tap();expect(page.locator('#gap19-status')).to_contain_text('8 installed');
    page.select_option('#gap19-installed','sculta.example.display');page.tap('#gap19-uninstall');expect(page.locator('#gap19-status')).to_contain_text('uninstalled');assert page.locator('#gap19-installed option').count()==7
    assert not errors,errors
    print('PASS actual editor addon permission review, dry-run/cancel, atomic mixed transform+material undo/redo, project round trip, revoke/regrant, node library/GLSL, native-like package import review/export chooser, geometry repair/undo, actual UI recording and grouped replay, scene metadata native undo, terrain graph insertion/preview/undo, persistent uninstall. No page errors.')
    browser.close()
server.shutdown()
