"""Geometry-aware prompt/reference triplanar bake and seam verification."""
import json,io,functools,http.server,os,shutil,threading,base64
from pathlib import Path
from PIL import Image,ImageDraw
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
folder=Path(os.environ.get("SCULTA_AI_PHOTO_OUT","/tmp/g14/r6-surface-mask"));folder.mkdir(parents=True,exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.set_default_timeout(60000)
 page.on('dialog',lambda dialog:dialog.accept())
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.evaluate('window.NativeBridge={...window.NativeBridge,saveExport:(n,m,b)=>window.snapshot=b}')
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');const v=window.__gap14.view(),m=v.selectedObject;
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],3));g.setAttribute('uv',new T.Float32BufferAttribute([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2));g.setIndex([0,1,2,3,4,5]);g.computeVertexNormals();v.swapSurfaces([{mesh:m,geometry:g,material:m.material}]);window.photoBefore=m.material;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_role("textbox",name="Material prompt").fill("weathered copper")
 im=Image.new("RGB",(32,32));im.putdata([(x*8,y*8,100) for y in range(32) for x in range(32)]);data=io.BytesIO();im.save(data,format="PNG")
 tex.get_by_label("Optional material reference image").set_input_files({"name":"material-reference.png","mimeType":"image/png","buffer":data.getvalue()})
 tex.get_by_role("button",name="Preview surface-space PBR").tap()
 expect(tex.get_by_role("status")).to_contain_text("surface-procedural-reference",timeout=60000)
 result=json.loads(tex.get_by_label("Surface bake metrics").inner_text())
 assert result['covered']>20000 and result['seamPixels']>100 and result['meanSeamDelta']<5,result
 print(result,flush=True)
 baseline=tex.locator("canvas").first.evaluate("c=>Array.from(c.getContext('2d').getImageData(0,0,256,256).data)")
 tex.get_by_role("textbox",name="Material prompt").fill("rough stone")
 mask=Image.new("L",(256,256),0);ImageDraw.Draw(mask).rectangle((0,30,100,220),fill=255);data=io.BytesIO();mask.save(data,format="PNG")
 tex.get_by_label("Optional UV regeneration mask").set_input_files({"name":"protected-mask.png","mimeType":"image/png","buffer":data.getvalue()})
 tex.get_by_role("button",name="Regenerate UV region").tap();expect(tex.get_by_role("status")).to_contain_text("surface-regional-blend",timeout=60000)
 result=json.loads(tex.get_by_label("Surface bake metrics").inner_text());assert result['changed']>1000 and result['seamRestricted']>0,result
 delta=tex.locator("canvas").first.evaluate("""(c,a)=>{const d=c.getContext('2d').getImageData(0,0,256,256).data;let outside=0,inside=0;for(let y=0;y<256;y++)for(let x=0;x<256;x++)for(let k=0;k<4;k++){const i=(y*256+x)*4+k;if(d[i]!==a[i]){if(x<=100&&y>=30&&y<=220)inside++;else outside++;}}return {inside,outside};}""",baseline)
 assert delta["inside"]>1000 and delta["outside"]==0,delta
 print("PASS surface regional mask",delta,result,flush=True)
 tex.get_by_role("button",name="Apply to selected mesh").tap()
 expect(tex.get_by_role("status")).to_contain_text("PBR applied")
 page.select_option("#export-format","glb");page.tap("#export-button");page.wait_for_function("()=>!!window.snapshot")
 (folder/"surface-pbr.glb").write_bytes(base64.b64decode(page.evaluate("window.snapshot")))
 page.evaluate("window.snapshot=null");page.select_option("#export-format","scultaproject");page.tap("#export-button");page.wait_for_function("()=>!!window.snapshot")
 project=page.evaluate("window.snapshot");(folder/"surface-pbr.scultaproject").write_bytes(base64.b64decode(project))
 page.evaluate("b=>window.onNativeImport('surface-pbr.scultaproject','',b)",project)
 page.wait_for_function("()=>window.__gap14.view().modelRoot?.children?.length>0")
 page.locator(".scene-item").last.tap()
 assert page.evaluate("()=>{const m=window.__gap14.view().selectedObject?.material;return ['map','roughnessMap','metalnessMap','normalMap','aoMap'].every(k=>m[k]?.image?.width===256);}")
 print("PASS curved surface-space reference material, UV seam correction, GLB export and project reopen",flush=True)
 b.close()
server.shutdown()
