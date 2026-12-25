"""Real Chromium mesh node graph insertion, geometry export, history and reopen."""
import base64, functools, http.server, json, math, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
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
    def export():
        page.evaluate("()=>{window.reply=null;window.__scultaMcpDispatch('sculta_export',{format:'glb'},'gap19-mesh-qa')}")
        page.wait_for_function('()=>window.reply!==null');reply=page.evaluate('window.reply');assert reply['ok'],reply
        raw=base64.b64decode(reply['result']['data']);size=int.from_bytes(raw[12:16],'little');return json.loads(raw[20:20+size])
    def mesh_report(glb):
        n=next((n for n in glb['nodes'] if n.get('name','').replace('_',' ')=='Machined display plinth'),None)
        if n is None:return None
        primitive=glb['meshes'][n['mesh']]['primitives'][0]
        position=glb['accessors'][primitive['attributes']['POSITION']]
        return dict(vertices=position['count'],triangles=glb['accessors'][primitive['indices']]['count']//3,
            minimum=position['min'],maximum=position['max'],uv=glb['accessors'][primitive['attributes']['TEXCOORD_0']]['count'],material=glb['materials'][primitive['material']]['pbrMetallicRoughness'])
    page.select_option('#workspace','model')
    if not page.locator('#gap19-panel').evaluate('e=>e.open'):page.locator('#gap19-panel summary').first.tap()
    initial=export();assert mesh_report(initial) is None
    page.select_option('#gap19-examples','sculta.example.meshplinth');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible')
    page.tap('#gap19-install');expect(page.locator('#gap19-status')).to_contain_text('permission')
    page.locator('#gap19-review input').check();page.tap('#gap19-install')
    page.tap('#gap19-copy-node');expect(page.locator('#gap19-preview-report')).to_contain_text('Machined display plinth')
    assert mesh_report(export()) is None;page.tap('#gap19-cancel');assert mesh_report(export()) is None
    page.tap('#gap19-preview');page.tap('#gap19-run');expect(page.locator('#gap19-status')).to_contain_text('applied')
    report=mesh_report(export());assert report and report['vertices']==545,report
    assert report['triangles']==668,report
    assert report['uv']==report['vertices'] and math.isclose(report['material']['metallicFactor'],.65,abs_tol=1e-6),report
    assert all(math.isclose(a,b,abs_tol=1e-5) for a,b in zip(report['minimum'],[-1,-.09,-.8])),report
    assert all(math.isclose(a,b,abs_tol=1e-5) for a,b in zip(report['maximum'],[1,.71,.8])),report
    expect(page.locator('.scene-item.selected')).to_contain_text('Machined display plinth')
    # Native insertion prepares topology: prove native geometry repair preview can inspect it.
    page.select_option('#gap19-examples','sculta.example.normals');page.tap('#gap19-review-example');page.wait_for_selector('#gap19-review:visible');page.locator('#gap19-review input').check();page.tap('#gap19-install');page.tap('#gap19-preview');expect(page.locator('#gap19-preview-report')).to_contain_text('triangles');page.tap('#gap19-cancel')
    page.tap('#undo-button');assert mesh_report(export()) is None
    page.tap('#redo-button');assert mesh_report(export())==report
    page.select_option('#export-format','scultaproject');page.tap('#export-button');page.wait_for_function('()=>window.exported?.name.endsWith(".scultaproject")')
    d=page.evaluate('window.exported');page.evaluate('d=>window.onNativeImport(d.name,d.mime,d.data)',d)
    page.wait_for_selector('.scene-item');reopened_doc=export();reopened=mesh_report(reopened_doc);assert reopened==report,(reopened,report,[n.get('name') for n in reopened_doc['nodes']])
    assert not errors,errors
    print('PASS actual Chromium typed mesh addon consent, inert preview, native editable topology, exact GLB vertex/triangle/UV/bounds/material, native undo/redo, native project reopen, no page errors.',report)
    browser.close()
server.shutdown()
