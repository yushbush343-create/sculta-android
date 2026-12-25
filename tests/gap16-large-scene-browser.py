"""Real browser import of a 2,000-object GLB and bounded baseline & managed hierarchy UI."""
import base64, functools, http.server, json, os, shutil, struct, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
def fixture(count=2000):
 raw=struct.pack('<9f3H',0,0,0,.2,0,0,0,.2,0,0,1,2)+b'\0\0'
 nodes=[{'mesh':0,'name':f'Part_{i:04}','translation':[(i%50)*.25,0,(i//50)*.25]} for i in range(count)]
 doc={'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':list(range(count))}],'nodes':nodes,
 'meshes':[{'primitives':[{'attributes':{'POSITION':0},'indices':1}]}],
 'buffers':[{'byteLength':len(raw)}],'bufferViews':[{'buffer':0,'byteOffset':0,'byteLength':36,'target':34962},{'buffer':0,'byteOffset':36,'byteLength':6,'target':34963}],
 'accessors':[{'bufferView':0,'componentType':5126,'count':3,'type':'VEC3','min':[0,0,0],'max':[.2,.2,0]},
 {'bufferView':1,'componentType':5123,'count':3,'type':'SCALAR'}]}
 j=json.dumps(doc,separators=(',',':')).encode();j+=b' '*(-len(j)%4)
 out=struct.pack('<III',0x46546c67,2,12+8+len(j)+8+len(raw))+struct.pack('<II',len(j),0x4e4f534a)+j+struct.pack('<II',len(raw),0x004e4942)+raw
 return base64.b64encode(out).decode()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.set_default_timeout(90000);errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled');page.wait_for_selector('.scene-item')
 delta=time.perf_counter()
 page.evaluate("data=>window.onNativeImport('hierarchy2000.glb','application/octet-stream',data)",fixture())
 page.tap('#run-button');page.wait_for_selector('#run-button:enabled')
 expect(page.locator('#scene-count')).to_have_text('2000 OBJECTS')
 elapsed=time.perf_counter()-delta
 expect(page.locator('#gap16-outliner-count')).to_have_text('1–64 / 2000')
 assert page.locator('#scene-list .scene-item').count()==64
 page.tap('#gap16-outliner-next');expect(page.locator('#gap16-outliner-count')).to_have_text('65–128 / 2000')
 page.fill('#gap16-outliner-search','Part_1999');expect(page.locator('#gap16-outliner-count')).to_have_text('1–1 / 1')
 row=page.locator('#scene-list .object-row');row.locator('.scene-item').tap();expect(row.locator('.scene-item')).to_have_class('scene-item selected')
 page.fill('#collection','Remote parts');page.tap('#assign-group')
 page.fill('#gap16-outliner-search','Remote parts');expect(page.locator('#gap16-outliner-count')).to_have_text('1–1 / 1')
 row.locator('.lock-item').tap();expect(row.locator('.scene-item')).to_be_disabled()
 row.locator('.lock-item').tap();expect(row.locator('.scene-item')).to_be_enabled()
 row.locator('.visibility-item').tap();expect(row.locator('.visibility-item')).to_have_text('Show')
 page.tap('#undo-button');expect(row.locator('.visibility-item')).to_have_text('Hide')
 page.fill('#gap16-outliner-search','');expect(page.locator('#gap16-outliner-count')).to_have_text('1–64 / 2000')
 # Managed panel sees all 2,000 and reveals a selected object outside ordinary page.
 page.locator('#gap16-panel > summary').tap();expect(page.locator('#gap16-status')).to_contain_text('2000 results')
 assert page.locator('#gap16-rows input[type=checkbox]').count()==40
 page.fill('#gap16-search','Part_1999');expect(page.locator('#gap16-status')).to_contain_text('1 results')
 page.locator('#gap16-rows button').first.tap()
 expect(page.locator('#scene-list .scene-item.selected')).to_contain_text('Part_1999')
 assert page.locator('#scene-list .scene-item').count()==16
 page.locator('#gap16-rows input[type=checkbox]').tap();page.fill('#gap16-value','bulk-tag');page.tap('#gap16-tags')
 page.fill('#gap16-search','bulk-tag');expect(page.locator('#gap16-status')).to_contain_text('1 results')
 page.tap('#undo-button');expect(page.locator('#gap16-status')).to_contain_text('0 results')
 assert not errors,errors
 if os.getenv('SCULTA_GAP16_LARGE_SCREENSHOT'):page.screenshot(path=os.environ['SCULTA_GAP16_LARGE_SCREENSHOT'])
 print(f'actual 2000 mesh GLB: hierarchy import/build {elapsed:.2f}s; baseline 64 rows max (96.8% fewer DOM rows), management 40; name+collection search, lock/visibility undo, off-page selection reveal and tags undo PASS')
 b.close()
server.shutdown()
