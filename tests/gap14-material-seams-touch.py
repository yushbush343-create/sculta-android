"""Actual PBR regional mask and seam diagnostics in mobile Chromium."""
import io,functools,http.server,os,shutil,threading
from pathlib import Path
from PIL import Image,ImageDraw
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.set_default_timeout(90000)
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');const v=window.__gap14.view(),m=v.selectedObject,g=m.geometry;if(!g.attributes.uv){let p=g.attributes.position;const uv=new Float32Array(p.count*2);g.computeBoundingBox();const box=g.boundingBox;for(let i=0;i<p.count;i++){uv[i*2]=(p.getX(i)-box.min.x)/(box.max.x-box.min.x||1);uv[i*2+1]=(p.getY(i)-box.min.y)/(box.max.y-box.min.y||1);}g.setAttribute('uv',new T.BufferAttribute(uv,2));}}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 prompt=tex.get_by_role("textbox",name="Material prompt");prompt.fill("rough stone")
 preview=tex.get_by_role("button",name="Preview PBR",exact=True);preview.tap()
 apply=tex.get_by_role("button",name="Apply to selected mesh");expect(apply).to_be_enabled(timeout=90000)
 canvas=tex.locator("canvas").first
 page.evaluate("""()=>{const c=document.querySelector('#gap14-root > details:nth-child(5) canvas');window.regionBaseline=c.getContext('2d').getImageData(0,0,256,256).data;}""")
 mask=Image.new("L",(256,256),0);ImageDraw.Draw(mask).rectangle((64,64,191,191),fill=255);data=io.BytesIO();mask.save(data,format="PNG")
 tex.get_by_label("Optional UV regeneration mask").set_input_files({"name":"region.png","mimeType":"image/png","buffer":data.getvalue()})
 prompt.fill("weathered copper");tex.get_by_role("button",name="Regenerate UV region").tap()
 expect(tex.get_by_role("status")).to_contain_text("regional-blend",timeout=90000)
 delta=canvas.evaluate("""c=>{const d=c.getContext('2d').getImageData(0,0,256,256).data,a=window.regionBaseline;let outside=0,inside=0,maxEdge=0;for(let y=0;y<256;y++)for(let x=0;x<256;x++){const i=4*(y*256+x);for(let k=0;k<4;k++)if(d[i+k]!==a[i+k]){if(x>=64&&x<=191&&y>=64&&y<=191)inside++;else outside++;}}for(let x=0;x<256;x++)for(let k=0;k<3;k++)maxEdge=Math.max(maxEdge,Math.abs(d[x*4+k]-d[(255*256+x)*4+k]));return {outside,inside,maxEdge};}""")
 assert delta["outside"]==0 and delta["inside"]>1000 and delta["maxEdge"]==0,delta
 tex.get_by_role("button",name="Measure paired UV seams").tap()
 expect(tex.locator("pre")).to_contain_text('"pairedEdges"',timeout=90000)
 apply.tap();expect(tex.get_by_role("status")).to_contain_text("PBR applied",timeout=90000)
 result=page.evaluate("""async()=>{const h=window.__gap14,v=h.view(),m=v.selectedObject;const {captureReview}=await import('/js/ai-inspect.mjs');const before=m.material.map;const review=await captureReview(h,{size:128});return {tiles:review.tiles,continued:m.material.map===before};}""")
 assert result["continued"] and result["tiles"][0]["visiblePixels"]>100 and result["tiles"][1]["visiblePixels"]>100,result
 print("PASS masked regional regen",delta,"same authored maps across actual front/right review", result["tiles"][:2],flush=True)
 b.close()
server.shutdown()
