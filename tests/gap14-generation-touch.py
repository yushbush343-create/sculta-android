"""Actual mobile-size Chromium editor QA: four prompt families, preview/cancel, mesh insertion/undo."""
import functools,http.server,os,shutil,threading,time
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
errors=[]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=browser.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("dialog",lambda d:d.accept())
    page.set_default_timeout(120000)
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_selector(".scene-item")
    page.select_option("#workspace","model")
    panel=page.locator("#gap14-panel")
    panel.locator(":scope > summary").tap()
    sec=panel.locator("details").filter(has=page.get_by_text("Create from text",exact=True))
    sec.locator("summary").tap()
    start=sec.get_by_role("button",name="Generate preview")
    apply=sec.get_by_role("button",name="Insert editable mesh")
    for prompt in ["stone house","autumn oak tree","blue ceramic vase","brass lantern"]:
        sec.locator("textarea").fill(prompt)
        start.tap()
        expect(apply).to_be_enabled()
        assert sec.locator("canvas").evaluate("""canvas=>{const d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let n=0;for(let k=0;k<d.length;k+=4)if(d[k]!==24||d[k+1]!==32||d[k+2]!==43)n++;return n;}""")>1000
        preview=page.evaluate("""()=>{const v=window.__gap14.view();return {count:v.modelRoot.children.length,history:v.editHistory.length};}""")
        apply.tap()
        expect(sec.locator("output")).to_contain_text("Inserted")
        metrics=page.evaluate("""()=>{const v=window.__gap14.view(),m=v.modelRoot.children.at(-1);return {name:m.name,triangles:m.geometry.index.count/3,editable:v.topologyByObject.has(m.uuid),provenance:m.userData.scultaProvenance,materials:Array.isArray(m.material)?m.material.length:1,count:v.modelRoot.children.length,history:v.editHistory.length};}""")
        assert metrics["editable"] and metrics["history"]==preview["history"]+1 and metrics["count"]==preview["count"]+1 and metrics["triangles"]>30
        assert metrics["provenance"]["provider"]=="sculta-parametric"
        print(prompt,metrics,flush=True)
        assert page.evaluate("()=>window.__gap14.view().undoEdit()")
        assert page.evaluate("()=>window.__gap14.view().modelRoot.children.length")==preview["count"]
    # Insert one asset for project-file/export QA.
    sec.locator("textarea").fill("blue ceramic vase")
    start.tap()
    expect(apply).to_be_enabled()
    apply.tap()
    expect(sec.locator("output")).to_contain_text("Inserted")
    page.screenshot(path=os.environ.get("SCULTA_GEN_SCREENSHOT","/tmp/g14/generation-touch.png"))
    assert not errors,errors
    browser.close()
server.shutdown()
