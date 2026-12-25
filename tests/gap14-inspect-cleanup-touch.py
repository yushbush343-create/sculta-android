"""Actual mobile-size editor, render-gated detached correction, cancel and undo."""
import functools,http.server,os,shutil,threading,json
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
 page.set_default_timeout(90000);page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item");page.select_option("#workspace","model")
 # Insert a known closed tetrahedral fixture plus one duplicate and one degenerate triangle.
 page.evaluate("""async()=>{const T=await import('/vendor/three/build/three.module.js');const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([1,1,1,-1,-1,1,-1,1,-1,1,-1,-1],3));g.setIndex([0,2,1,0,1,3,0,3,2,1,2,3,0,2,1,0,0,2]);g.computeVertexNormals();const m=new T.Mesh(g,new T.MeshStandardMaterial({color:0xe4a654}));m.name='Cleanup QA tetra';window.__gap14.insertMesh(m);window.fixture=m;window.oldGeometry=m.geometry;}""")
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 inspect=panel.locator("details").filter(has=page.get_by_text("Inspect & improve",exact=True));inspect.locator(":scope > summary").tap()
 prior=page.evaluate("()=>window.__gap14.view().editHistory.length")
 preview=inspect.get_by_role("button",name="Preview safe cleanup");preview.tap()
 page.wait_for_function("""()=>{const root=document.querySelector('#gap14-root > details:nth-child(6)'),p=root?.querySelector('[role=status]');return /An improvement was measured|Stopped:/.test(p?.textContent||'');}""",timeout=90000)
 report=json.loads(inspect.locator("pre").inner_text());print("Candidate comparison:",report,flush=True)
 assert report["improved"]
 assert report["before"]["triangles"]==6 and report["after"]["triangles"]==4
 assert report["renderComparison"]["pass"] and len(report["renderComparison"]["views"])==7
 assert inspect.locator("canvas").count()==2 and page.evaluate("()=>window.fixture.geometry===window.oldGeometry")
 apply=inspect.get_by_role("button",name="Insert verified cleanup copy");apply.tap()
 expect(inspect.get_by_role("status")).to_contain_text("Safe cleanup copy inserted",timeout=90000)
 assert page.evaluate("()=>window.__gap14.view().selectedObject.geometry.index.count")==12
 assert page.evaluate("()=>window.fixture.geometry===window.oldGeometry")
 assert page.evaluate("()=>window.__gap14.view().editHistory.length")==prior+1
 # A clean candidate must be stopped, no extra history.
 preview.tap();expect(inspect.get_by_role("status")).to_contain_text("Scene unchanged",timeout=90000)
 assert page.evaluate("()=>window.__gap14.view().editHistory.length")==prior+1
 assert page.evaluate("()=>window.__gap14.view().undoEdit()")
 assert page.evaluate("()=>window.fixture.geometry===window.oldGeometry") and page.evaluate("()=>window.fixture.geometry.index.count")==18
 # Cancel after an actual original review render, assert original intact.
 assert page.evaluate("""async()=>{const m=await import('/js/ai-inspect.mjs'),h=window.__gap14,c=new AbortController();try{await m.reviewCleanup(h,{intent:'Clean',signal:c.signal,capture:async(...args)=>{const r=await m.captureReview(...args);c.abort();return r;}});return false;}catch(e){return e.name==='AbortError'&&window.fixture.geometry===window.oldGeometry;}}""")
 print("PASS rendered cleanup",report["before"]["triangles"],"->",report["after"]["triangles"],"render gate",report["renderComparison"],"stalled, undo and cancellation verified",flush=True)
 b.close()
server.shutdown()
