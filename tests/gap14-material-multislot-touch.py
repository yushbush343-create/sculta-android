"""Actual author, standalone asset save, reload, apply and portable map asset in Chromium."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
errors=[]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
 page.on("pageerror",lambda e:errors.append(str(e)));page.set_default_timeout(90000)
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js'),v=window.__gap14.view(),m=v.selectedObject,g=new T.BoxGeometry(),a=new T.MeshStandardMaterial(),b=new T.MeshStandardMaterial({transparent:true,opacity:.5});g.groups.forEach((row,i)=>row.materialIndex=i%2);v.swapSurfaces([{mesh:m,geometry:g,material:[a,b]}]);window.oldMaterial=m.material;window.oldGeometry=g;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 tex.get_by_label("Optional material slot index").fill("0")
 tex.get_by_role("textbox",name="Material prompt").fill("weathered oak wood")
 tex.get_by_role("button",name="Preview PBR",exact=True).tap()
 save=tex.get_by_role("button",name="Save standalone PBR maps");expect(save).to_be_enabled(timeout=90000)
 expected=tex.locator("canvas").first.evaluate("c=>c.toDataURL()")
 tex.get_by_label("Save native ETC color preview").check()
 save.tap();expect(tex.get_by_role("status")).to_contain_text("six map blobs",timeout=90000)
 evidence=page.evaluate("""async()=>{const {openAssetLibrary}=await import('/js/asset-library-store.mjs'),{listMaterialAssets,loadMaterialAsset}=await import('/js/ai-texture-library.mjs'),{exportAssetPackage,importAssetPackage}=await import('/js/asset-library-package.mjs');const store=await openAssetLibrary();try{const item=(await listMaterialAssets(store)).items[0];const revision=await store.getRevision(item.headRevisionId);const pkg=await exportAssetPackage(store,item.assetId,item.headRevisionId);const other=await openAssetLibrary({name:'gap14-portable-material-qa'});try{await importAssetPackage(other,pkg);const copy=(await listMaterialAssets(other)).items[0];const loaded=await loadMaterialAsset(other,copy);return {bytes:pkg.length,roles:revision.blobs.map(b=>b.role),size:loaded.size,kind:loaded.request.kind};}finally{other.close();}}finally{store.close();}}""")
 expect(tex.get_by_role("status")).to_contain_text("Native ETC unavailable")
 assert len(evidence["roles"])==6 and evidence["size"]==256 and evidence["kind"]=="wood",evidence
 tex.get_by_role("textbox",name="Material prompt").fill("rough stone")
 tex.get_by_role("button",name="Preview PBR",exact=True).tap()
 expect(save).to_be_enabled(timeout=90000)
 assert tex.locator("canvas").first.evaluate("c=>c.toDataURL()")!=expected
 tex.get_by_role("button",name="Preview saved material").tap()
 expect(tex.get_by_role("status")).to_contain_text("edge delta",timeout=90000)
 page.wait_for_function("""expected=>{const canvas=document.querySelector('#gap14-root > details:nth-child(5) canvas');return canvas?.toDataURL()===expected;}""",arg=expected,timeout=90000)
 before=page.evaluate("()=>window.__gap14.view().editHistory.length")
 tex.get_by_role("button",name="Apply to selected mesh").tap()
 expect(tex.get_by_role("status")).to_contain_text("PBR applied",timeout=90000)
 assert page.evaluate("()=>window.__gap14.view().editHistory.length")==before+1
 assert page.evaluate("()=>window.__gap14.view().selectedObject.material[0].userData.scultaMaterialRecipe.kind")=="wood"
 assert page.evaluate("()=>{const m=window.__gap14.view().selectedObject;return m.geometry===window.oldGeometry&&m.material[1]===window.oldMaterial[1]&&m.material[0]!==window.oldMaterial[0]&&window.oldMaterial[0].map===null;}")
 assert page.evaluate("()=>window.__gap14.view().undoEdit()")
 assert page.evaluate("()=>window.__gap14.view().selectedObject.material===window.oldMaterial")
 print("PASS standalone material",evidence,"exact preview after decode and one undoable editor apply",flush=True)
 assert not errors,errors
 b.close()
server.shutdown()
