"""Mobile-size browser: consent, native timeline, undo, GLB sample and project roundtrip."""
import base64, functools, http.server, json, math, os, shutil, struct, threading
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
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(30000);errors=[]
    page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e,flush=True)))
    page.goto('http://127.0.0.1:%d/index.html?workspace=all'%server.server_port)
    page.wait_for_selector('#gap19-panel');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.reply=JSON.parse(data),saveExport:(name,mime,data)=>window.exported={name,mime,data},chooseImport:()=>{}}')
    def export_glb():
        page.evaluate("()=>{window.reply=null;window.__scultaMcpDispatch('sculta_export',{format:'glb'},'gap19-motion-qa')}")
        page.wait_for_function('()=>window.reply!==null');reply=page.evaluate('window.reply');assert reply['ok'],reply
        raw=base64.b64decode(reply['result']['data']);size=int.from_bytes(raw[12:16],'little');return json.loads(raw[20:20+size]),raw[28+size:]
    def values(doc,binary,index):
        a=doc['accessors'][index];v=doc['bufferViews'][a['bufferView']];assert a['componentType']==5126
        stride={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
        return [struct.unpack_from('<'+'f'*stride,binary,v.get('byteOffset',0)+a.get('byteOffset',0)+i*v.get('byteStride',4*stride)) for i in range(a['count'])]
    def track_translation(doc,binary):
        anim=doc['animations'][0];channel=next(c for c in anim['channels'] if c['target']['path']=='translation');sampler=anim['samplers'][channel['sampler']]
        return values(doc,binary,sampler['input']),values(doc,binary,sampler['output'])
    page.locator('.scene-item').last.tap()
    page.select_option('#workspace','animate')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    assert not export_glb()[0].get('animations')
    page.select_option('#gap19-examples','sculta.example.objectbounce');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')
    page.locator('#gap19-review input').check();page.tap('#gap19-install')
    page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('3 keyframes')
    assert not export_glb()[0].get('animations');page.tap('#gap19-cancel');assert not export_glb()[0].get('animations')
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied')
    expect(page.locator('#animation-keyframe-count')).to_contain_text('3 KEYFRAMES')
    expect(page.locator('#animation-play')).to_be_enabled()
    doc,binary=export_glb();t,positions=track_translation(doc,binary)
    max_i=max(range(len(positions)),key=lambda i:positions[i][1])
    assert math.isclose(t[max_i][0],.75,abs_tol=1e-6),(t,max_i)
    assert math.isclose(positions[max_i][1]-positions[0][1],.4,abs_tol=2e-6),positions
    assert all(math.isclose(a,b,abs_tol=1e-6) for a,b in zip(positions[0],positions[-1]))
    page.locator('#animation-time').evaluate("(e)=>{ e.value='.75';e.dispatchEvent(new Event('input',{bubbles:true})); }")
    expect(page.locator('#animation-time-readout')).to_contain_text('0.75s')
    page.tap('#undo-button');expect(page.locator('#animation-keyframe-count')).to_contain_text('0 KEYFRAMES');assert not export_glb()[0].get('animations')
    page.tap('#redo-button');expect(page.locator('#animation-keyframe-count')).to_contain_text('3 KEYFRAMES')
    doc,binary=export_glb();assert track_translation(doc,binary)==(t,positions)
    page.tap('#gap19-preview');expect(page.locator('#gap19-status')).to_contain_text('already has an animation track')
    page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>window.exported?.name.endsWith(".scultaproject")')
    d=page.evaluate('window.exported');project=json.loads(base64.b64decode(d['data']))
    assert project['animationTracks'][0]['keyframes'][1]['time']==.75
    page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d)
    page.wait_for_selector('.scene-item');doc,binary=export_glb();assert track_translation(doc,binary)==(t,positions)
    assert not errors,errors
    print('PASS actual Chromium animation addon permission review, pure preview, native timeline, editable GLB key sampling (0.4m lift, 1.5s duration), scrub, exact undo/redo, refused track overwrite, project-file reopen, no page errors.')
    browser.close()
server.shutdown()
