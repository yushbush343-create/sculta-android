"""Actual editor external-project source pin, overrides, refresh, undo, history, reload."""
import base64, functools, http.server, json, os, shutil, struct, threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
def export(page,fmt):
 page.evaluate("window.saved=null;window.NativeBridge={saveExport:(n,m,d)=>window.saved=d}")
 page.select_option('#export-format',fmt);page.tap('#export-button');page.wait_for_function('()=>!!window.saved')
 return page.evaluate('window.saved')
def edit_face(page,delta):
 page.tap('[data-view=front]');page.tap('[data-component-mode=face]')
 canvas=page.locator('#viewport-canvas');canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
 page.wait_for_timeout(300);r=canvas.bounding_box()
 page.touchscreen.tap(r['x']+r['width']/2,r['y']+r['height']/2)
 page.fill('#transform-x','0');page.fill('#transform-y','0');page.fill('#transform-z',str(delta));page.tap('#apply-transform')
 page.tap('[data-component-mode=object]')
def glb_snapshot(encoded):
 blob=base64.b64decode(encoded);size=struct.unpack_from('<I',blob,12)[0];doc=json.loads(blob[20:20+size])
 node=next(n for n in doc['nodes'] if 'mesh' in n);prim=doc['meshes'][node['mesh']]['primitives'][0];acc=doc['accessors'][prim['attributes']['POSITION']];view=doc['bufferViews'][acc['bufferView']]
 offset=20+size+8+view.get('byteOffset',0)+acc.get('byteOffset',0)
 pos=tuple(struct.unpack_from('<fff',blob,offset+i*view.get('byteStride',12)) for i in range(acc['count']))
 return pos,tuple(node.get('translation',[0,0,0])),doc['materials'][prim['material']].get('pbrMetallicRoughness',{})

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 source=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
 target=browser.new_page(viewport={'width':390,'height':844},has_touch=True);err=[]
 for page in (source,target):
  page.set_default_timeout(60000);page.on('pageerror',lambda e:err.append(str(e)));page.on('dialog',lambda d:d.accept())
  page.bring_to_front();page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
  page.tap('#reset-button');page.fill('#code-editor','block = box(2,2,2)');page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
  page.select_option('#workspace','model');page.locator('.scene-item').last.tap()
 source.bring_to_front();edit_face(source,.2);src1=export(source,'scultaproject');pos1=glb_snapshot(export(source,'glb'))[0]
 target.bring_to_front();target.fill('#transform-x','3');target.tap('#apply-transform');before=glb_snapshot(export(target,'glb'))
 target.locator('#gap16-panel > summary').tap();target.locator('#gap16-external-project > summary').tap()
 target.evaluate("(data)=>window.onNativeExternalProjectImport('source.scultaproject',data)",src1)
 expect(target.locator('#gap16-external-status')).to_contain_text('compatible source mesh')
 target.tap('#gap16-external-link');expect(target.locator('#gap16-external-status')).to_contain_text('External source linked')
 after=glb_snapshot(export(target,'glb'));assert after[0]==pos1 and after[1:]==before[1:],(after,before)
 target.tap('#gap16-external-check');expect(target.locator('#gap16-external-status')).to_contain_text('available')
 source.bring_to_front();edit_face(source,.3);src2=export(source,'scultaproject');pos2=glb_snapshot(export(source,'glb'))[0];assert pos1!=pos2
 target.bring_to_front();target.evaluate("(data)=>window.onNativeExternalProjectImport('source.scultaproject',data)",src2)
 target.tap('#gap16-external-link');expect(target.locator('#gap16-external-status')).to_contain_text('External link refreshed')
 assert glb_snapshot(export(target,'glb'))==(pos2,*before[1:])
 target.tap('#undo-edit-button');assert glb_snapshot(export(target,'glb'))==after
 target.tap('#redo-button');assert glb_snapshot(export(target,'glb'))==(pos2,*before[1:])
 saved=export(target,'scultaproject')
 target.evaluate("(data)=>window.onNativeImport('target.scultaproject','',data)",saved);target.locator('.scene-item').last.tap()
 if not target.locator('#gap16-panel').evaluate('(e)=>e.open'):target.locator('#gap16-panel > summary').tap()
 if not target.locator('#gap16-external-project').evaluate('(e)=>e.open'):target.locator('#gap16-external-project > summary').tap()
 target.tap('#gap16-external-check');expect(target.locator('#gap16-external-status')).to_contain_text('available')
 target.tap('#gap16-external-reload');expect(target.locator('#gap16-external-status')).to_contain_text('compatible source mesh')
 target.tap('#gap16-external-remove');target.tap('#gap16-external-check');expect(target.locator('#gap16-external-status')).to_contain_text('missing')
 assert glb_snapshot(export(target,'glb'))==(pos2,*before[1:])
 target.evaluate("(data)=>window.onNativeExternalProjectImport('source.scultaproject',data)",src2)
 target.tap('#gap16-external-link');target.tap('#gap16-external-check');expect(target.locator('#gap16-external-status')).to_contain_text('available')
 target.tap('#gap16-external-unlink');expect(target.locator('#gap16-external-status')).to_contain_text('unlinked')
 assert glb_snapshot(export(target,'glb'))==(pos2,*before[1:])
 assert not err,err
 print('PASS external source saved project, actual position refresh, local pose/material, undo/redo and persistent pin recovery')
 browser.close()
server.shutdown()
