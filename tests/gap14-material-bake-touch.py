"""Bake live selected material into standalone PBR maps, reopen and apply."""
import base64,functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
folder=Path(os.environ.get("SCULTA_AI_BAKE_OUT","/tmp/g14/r4-material-bake"));folder.mkdir(parents=True,exist_ok=True)
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.on('dialog',lambda dialog:dialog.accept())
 page.evaluate('window.NativeBridge={...window.NativeBridge,saveExport:(n,m,b)=>window.snapshot=b}')
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js'),v=window.__gap14.view(),m=v.selectedObject,g=new T.PlaneGeometry(),mat=new T.MeshStandardMaterial({color:0xff0000,roughness:.5,metalness:.25});v.swapSurfaces([{mesh:m,geometry:g,material:mat}]);window.old=m.material;window.geo=g;window.historyBefore=v.editHistory.length;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap();tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_role("button",name="Bake selected UV material").tap();expect(tex.get_by_role("status")).to_contain_text("existing-material-bake")
 expected=tex.locator("canvas").first.evaluate("c=>c.toDataURL()")
 pixels=tex.locator("canvas").evaluate_all("cs=>cs.map(c=>Array.from(c.getContext('2d').getImageData(0,0,1,1).data))")
 assert pixels[:3]==[[255,0,0,255],[128,128,128,255],[64,64,64,255]],pixels
 assert page.evaluate("()=>{const v=window.__gap14.view();return v.selectedObject.material===window.old&&v.selectedObject.geometry===window.geo&&v.editHistory.length===window.historyBefore;}")
 tex.get_by_role("button",name="Save standalone PBR maps").tap();expect(tex.get_by_role("status")).to_contain_text("Standalone PBR material saved",timeout=60000)
 tex.get_by_role("button",name="Preview saved material").tap();expect(tex.get_by_role("status")).to_contain_text("existing-material-bake",timeout=60000)
 page.wait_for_function("expected=>document.querySelector('#gap14-root > details:nth-child(5) canvas')?.toDataURL()===expected",arg=expected)
 tex.get_by_role("button",name="Apply to selected mesh").tap();expect(tex.get_by_role("status")).to_contain_text("PBR applied")
 assert page.evaluate("()=>{const v=window.__gap14.view(),m=v.selectedObject;return m.geometry===window.geo&&v.editHistory.length===window.historyBefore+1&&m.material.roughness===1&&m.material.metalness===1&&m.material.map&&m.material.normalMap;}")
 def export(fmt):
  page.evaluate("window.snapshot=null");page.select_option("#export-format",fmt);page.tap("#export-button");page.wait_for_function("()=>!!window.snapshot")
  return page.evaluate("window.snapshot")
 glb=export("glb");(folder/"baked.glb").write_bytes(base64.b64decode(glb))
 project=export("scultaproject");(folder/"baked.scultaproject").write_bytes(base64.b64decode(project))
 page.evaluate("b=>window.onNativeImport('baked.scultaproject','',b)",project)
 page.wait_for_function("()=>window.__gap14.view().modelRoot?.children?.length>0")
 page.locator(".scene-item").last.tap()
 assert page.evaluate("()=>{const m=window.__gap14.view().selectedObject?.material;return ['map','roughnessMap','metalnessMap','normalMap','aoMap'].every(k=>m[k]?.image?.width===256);}")
 print('PASS existing material bake, portable library reuse, original preservation and editor project reopen',pixels,flush=True)
 b.close()
server.shutdown()
