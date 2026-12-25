"""Calibrated multi-view blend, paired seam correction and GLB export in editor."""
import json,io,functools,http.server,os,shutil,threading,base64
from pathlib import Path
from PIL import Image
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
folder=Path(os.environ.get("SCULTA_AI_PHOTO_OUT","/tmp/g14/photo-qa"));folder.mkdir(parents=True,exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.set_default_timeout(60000)
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.evaluate('window.NativeBridge={...window.NativeBridge,saveExport:(n,m,b)=>window.snapshot=b}')
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');const v=window.__gap14.view(),m=v.selectedObject;
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,0,0,1,1,0,0,1,0],3));g.setAttribute('uv',new T.Float32BufferAttribute([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2));g.setIndex([0,1,2,3,4,5]);g.computeVertexNormals();v.swapSurfaces([{mesh:m,geometry:g,material:m.material}]);window.photoBefore=m.material;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_text("Orthographic photo projection",exact=True).tap()
 # Both pinhole cameras are calibrated to same coplanar fixture. Distinct
 # image colors/gradients simulate mismatched observations (no de-lighting).
 for axis,name,channel in [("+Z","front",0),("+X","other",2)]:
  im=Image.new("RGB",(64,64));im.putdata([tuple((int(20+x*3) if i==channel else (20 if i==1 else 0)) for i in range(3)) for y in range(64) for x in range(64)])
  data=io.BytesIO();im.save(data,format="PNG")
  tex.get_by_label("Photo "+axis,exact=True).set_input_files({"name":name+".png","mimeType":"image/png","buffer":data.getvalue()})
 camera={"position":[.5,.5,3],"right":[1,0,0],"up":[0,1,0],"forward":[0,0,-1],"fx":1.8,"fy":1.8,"cx":.5,"cy":.5}
 other={**camera,"position":[.6,.5,3]}
 tex.get_by_label("Optional photo camera JSON").fill(json.dumps({"+Z":camera,"+X":other}))
 tex.get_by_label("Equalize visible smooth UV seams").check()
 tex.get_by_role("button",name="Preview projected photos").tap()
 expect(tex.get_by_role("status")).to_contain_text("calibrated-photo-projection",timeout=60000)
 result=json.loads(tex.get_by_label("Photo projection metrics").inner_text())
 print(result,flush=True)
 assert result['projection']['calibratedViews']==2 and result['projection']['seamTexels']>0 and result['projection']['seamMeanDeltaAfter']<result['projection']['seamMeanDeltaBefore'],result
 pixel=tex.locator("canvas").first.evaluate("""c=>Array.from(c.getContext('2d').getImageData(40,40,1,1).data)""")
 assert pixel[0]>20 and pixel[2]>20 and pixel[1]==20,pixel
 tex.get_by_role("button",name="Apply to selected mesh").tap()
 expect(tex.get_by_role("status")).to_contain_text("PBR applied")
 page.select_option("#export-format","glb");page.tap("#export-button");page.wait_for_function("()=>!!window.snapshot")
 (folder/"calibrated-pbr.glb").write_bytes(base64.b64decode(page.evaluate("window.snapshot")))
 print("PASS actual calibrated blend and seam",pixel,flush=True)
 b.close()
server.shutdown()
