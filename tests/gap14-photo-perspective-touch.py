"""Verify actual photo projection via mobile Chromium editor and one history edit."""
import json,io,functools,http.server,os,shutil,threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.set_default_timeout(60000)
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');const v=window.__gap14.view(),m=v.selectedObject;
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,1,1,0,1,0,1,1,0,0,0,1,0,0,0,1,0],3));g.setAttribute('uv',new T.Float32BufferAttribute([.05,.05,.45,.05,.05,.95,.55,.05,.95,.05,.55,.95],2));g.setIndex([0,1,2,3,4,5]);g.computeVertexNormals();v.swapSurfaces([{mesh:m,geometry:g,material:m.material}]);window.photoBefore=m.material;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_text("Orthographic photo projection",exact=True).tap()
 data=io.BytesIO();Image.new("RGB",(32,32),(240,20,10)).save(data,format="PNG")
 tex.get_by_label("Photo +Z",exact=True).set_input_files({"name":"front.png","mimeType":"image/png","buffer":data.getvalue()})
 tex.get_by_label("Optional photo camera JSON").fill(json.dumps({"+Z":{"position":[.5,.5,3],"right":[1,0,0],"up":[0,1,0],"forward":[0,0,-1],"fx":1.5,"fy":1.5,"cx":.5,"cy":.5}}))
 tex.get_by_label("Equalize visible smooth UV seams").check()
 tex.get_by_role("button",name="Preview projected photos").tap()
 expect(tex.get_by_role("status")).to_contain_text("calibrated-photo-projection")
 result=tex.locator("canvas").first.evaluate("""c=>{const x=c.getContext('2d');return {front:Array.from(x.getImageData(40,40,1,1).data),behind:Array.from(x.getImageData(180,40,1,1).data)};}""")
 assert result['front']==[240,20,10,255] and result['behind']!=result['front'],result
 report=tex.get_by_label("Photo projection metrics").inner_text();print(report,flush=True)
 tex.get_by_role("button",name="Apply to selected mesh").tap()
 expect(tex.get_by_role("status")).to_contain_text("PBR applied")
 assert page.evaluate("()=>window.__gap14.view().selectedObject.material!==window.photoBefore")
 tex.get_by_role("button",name="Save standalone PBR maps").tap()
 expect(tex.get_by_role("status")).to_contain_text("Standalone PBR material saved")
 print("PASS editor photo projection, untouched hidden texels, applied material, saved standalone photo maps",result,flush=True)
 b.close()
server.shutdown()
