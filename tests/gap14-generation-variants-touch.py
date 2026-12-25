"""Mobile Chromium: batch previews remain read-only, only chosen variant inserted."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    page.set_default_timeout(120000)
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_selector(".scene-item")
    print("Viewport ready",flush=True)
    page.select_option("#workspace","model")
    panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
    sec=panel.locator("details").filter(has=page.get_by_text("Create from text",exact=True));sec.locator("summary").tap()
    sec.locator("textarea").fill("ceramic vase")
    sec.get_by_label("Seed",exact=True).fill("21")
    sec.get_by_label("Width",exact=True).fill("2")
    sec.get_by_label("Height",exact=True).fill("3")
    sec.get_by_label("Depth",exact=True).fill("1")
    sec.get_by_label("Style",exact=True).select_option("low-poly")
    before=page.evaluate("window.__gap14.view().modelRoot.children.length")
    sec.get_by_role("button",name="Generate 3 variants").tap()
    print("Variant request tapped",flush=True)
    select=sec.get_by_label("Choose candidate")
    expect(select).to_be_visible(timeout=60000);expect(select.locator("option")).to_have_count(3,timeout=60000)
    assert page.evaluate("window.__gap14.view().modelRoot.children.length")==before
    first=sec.locator("canvas").evaluate("c=>c.toDataURL()")
    select.select_option("2");expect(sec.locator("output")).to_contain_text("Seed 23")
    assert sec.locator("canvas").evaluate("c=>c.toDataURL()")!=first
    sec.get_by_role("button",name="Insert editable mesh").tap()
    expect(sec.locator("output")).to_contain_text("Inserted")
    result=page.evaluate("""()=>{const v=window.__gap14.view(),m=v.modelRoot.children.at(-1),b=m.geometry.boundingBox;return {count:v.modelRoot.children.length,seed:m.userData.scultaProvenance.seed,style:m.userData.scultaProvenance.settings.style,size:b.max.toArray().map((x,i)=>x-b.min.toArray()[i]),editable:v.topologyByObject.has(m.uuid)};}""")
    assert result["count"]==before+1 and result["seed"]==23 and result["style"]=="low-poly" and result["editable"],result
    assert all(abs(x-y)<1e-6 for x,y in zip(result["size"],[2,3,1])),result
    assert not errors,errors
    print("PASS",result,flush=True)
    b.close()
server.shutdown()
