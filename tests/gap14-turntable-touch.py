"""Actual silent APNG turntable from selected geometry in Chromium."""
import base64,functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
from PIL import Image
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
folder=Path(os.environ.get("SCULTA_AI_MATERIAL_OUT","/tmp/g14/material-qa"));folder.mkdir(parents=True,exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
errors=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.set_default_timeout(90000)
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
    page.evaluate('window.NativeBridge={...window.NativeBridge,saveExport:(n,m,b)=>window.turntable=b}')
    page.select_option("#workspace","model");page.locator(".scene-item").last.tap()
    panel=page.locator("#gap14-panel")
    panel.locator(":scope > summary").tap()
    inspect=panel.locator("details").filter(has=page.get_by_text("Inspect & improve",exact=True))
    inspect.locator(":scope > summary").tap()
    # Actual viewport identity, camera, selection and history must be preserved.
    snap=page.evaluate("""()=>{const v=window.__gap14.view();return [v.camera.position.toArray(),v.controls.target.toArray(),v.selectedObject.uuid,v.editHistory.length,v.renderer.getRenderTarget()===null];}""")
    inspect.get_by_role("button",name="Render silent turntable").tap()
    expect(inspect.get_by_role("status")).to_contain_text("Turntable ready",timeout=90000)
    assert snap==page.evaluate("""()=>{const v=window.__gap14.view();return [v.camera.position.toArray(),v.controls.target.toArray(),v.selectedObject.uuid,v.editHistory.length,v.renderer.getRenderTarget()===null];}""")
    inspect.get_by_role("button",name="Save turntable APNG").tap();page.wait_for_function("()=>!!window.turntable")
    output=folder/"turntable.png";output.write_bytes(base64.b64decode(page.evaluate("window.turntable")))
    im=Image.open(output)
    assert im.n_frames==12 and im.size==(128,128)
    frames=[]
    for i in range(im.n_frames):
        im.seek(i);frames.append(im.convert("RGBA").tobytes());assert abs(im.info["duration"]-125)<1
    assert len(set(frames))>=4
    print("PASS actual APNG",output.stat().st_size,"bytes,",im.n_frames,"frames,",len(set(frames)),"distinct frames, camera/history stable.",flush=True)
    assert page.evaluate("""async()=>{const m=await import('/js/ai-inspect.mjs');const c=new AbortController();try{await m.captureTurntable(window.__gap14,{count:8,signal:c.signal,onProgress:()=>c.abort()});return false;}catch(e){return e.name==='AbortError';}}""")
    assert not errors,errors
    b.close()
server.shutdown()
