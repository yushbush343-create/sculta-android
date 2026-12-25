"""Saved ETC derivative reload, real readback, stale mismatch and source safety."""
import functools,http.server,os,shutil,threading,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js'),{openAssetLibrary}=await import('/js/asset-library-store.mjs'),{saveMaterialAsset}=await import('/js/ai-texture-library.mjs'),{generateTextureSet}=await import('/js/ai-texture-core.mjs');
 const v=window.__gap14.view(),m=v.selectedObject,g=new T.BoxGeometry();v.swapSurfaces([{mesh:m,geometry:g,material:new T.MeshStandardMaterial()}]);window.original=m.material;window.originalHistory=v.editHistory.length;
 const set=generateTextureSet({prompt:'wood',size:128}),colors=[[2,5,9],[11,4,2],[4,12,7],[13,9,3]];
 let levels=[];for(let n=128;n;n>>=1){const data=new Uint8Array(8*Math.ceil(n/4)**2);for(let i=4;i<data.length;i+=8){data[i]=255;data[i+1]=255;}levels.push({width:n,height:n,data});}
 const base=levels[0].data;
 for(let y=0;y<32;y++)for(let x=0;x<32;x++){const c=colors[(x>=16?1:0)+(y>=16?2:0)],i=(y*32+x)*8;for(let k=0;k<3;k++)base[i+k]=c[k]*17;base.fill(0,i+3,i+8);}
 for(let y=0;y<128;y++)for(let x=0;x<128;x++){const c=colors[(x>=64?1:0)+(y>=64?2:0)],i=(y*128+x)*4;for(let k=0;k<3;k++)set.maps.map[i+k]=c[k]*17+2;}
 set.etcPreview=levels;const store=await openAssetLibrary();try{await saveMaterialAsset(store,set);}finally{store.close();}
 }""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap();tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_role("button",name="Refresh saved materials").tap()
 tex.get_by_role("button",name="Preview saved material").tap()
 compare=tex.get_by_role("button",name="Compare ETC color fidelity");expect(compare).to_be_enabled(timeout=60000);compare.tap()
 report=tex.get_by_label("ETC fidelity report");expect(report).to_contain_text('"acceptable":true',timeout=60000)
 assert page.evaluate("()=>{const v=window.__gap14.view();return v.selectedObject.material===window.original&&v.editHistory.length===window.originalHistory;}")
 print(report.inner_text(),flush=True)
 # A valid but unrelated ETC image should fail fidelity gate; sources unaffected.
 bad=page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js'),{compareETCPreview}=await import('/js/ai-texture-etc-preview.mjs');let levels=[];for(let n=128;n;n>>=1)levels.push({width:n,height:n,data:new Uint8Array(8*Math.ceil(n/4)**2)});const src=new Uint8Array(128*128*4).fill(255);const {acceptable,metrics}=await compareETCPreview(T,{size:128,maps:{map:src},etcPreview:levels});return {acceptable,metrics};}""")
 assert not bad['acceptable'] and bad['metrics']['meanAbsolute']>12,bad
 print('PASS reloaded nonuniform ETC sidecar actual UI; original material/history unchanged; stale image rejected',bad,flush=True)
 b.close()
server.shutdown()
