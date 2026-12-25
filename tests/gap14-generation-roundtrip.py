"""Generate four actual editable assets in Sculta, export, reopen each and compare attributes.
Requires packaged vendor and WASM assets plus Chromium; no physical Android claim."""
import base64,functools,http.server,json,os,shutil,threading,time
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
output=Path(os.environ.get("SCULTA_GENERATION_OUTPUT","/tmp/g14/generation-bench"))
output.mkdir(parents=True,exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
summary=[]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=browser.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)));page.on("dialog",lambda d:d.accept())
    page.set_default_timeout(150000)
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_selector(".scene-item")
    page.select_option("#workspace","model")
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.genExport={name:n,data:b}}")
    panel=page.locator("#gap14-panel")
    panel.locator(":scope > summary").tap()
    sec=panel.locator("details").filter(has=page.get_by_text("Create from text",exact=True))
    sec.locator("summary").tap()
    for family,prompt in [("house","stone house"),("tree","autumn oak tree"),("vase","blue ceramic vase"),("lantern","brass lantern")]:
        # Real editor API: the same generate→validated insert path used by UI.
        code="""async({prompt,family})=>{
          const host=window.__gap14,v=host.view();
          const {generateParametricMesh}=await import('/js/ai-generate.mjs'),{insertAiMesh}=await import('/js/ai-mesh-result.mjs');
          const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const t=performance.now(),r=generateParametricMesh({prompt,seed:17}),generateMs=performance.now()-t;
          const id=await insertAiMesh(host,r.data,r.origin),m=v.modelRoot.getObjectByProperty('uuid',id);
          const bytes=new Uint8Array(await new GLTFExporter().parseAsync(m,{binary:true}));
          const packed=btoa(Array.from(bytes,x=>String.fromCharCode(x)).join(''));
          const materialCount=Array.isArray(m.material)?m.material.length:1;
          // Native preview generated from actual geometry and direct camera.
          const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1080;
          const {renderAiMeshPreview}=await import('/js/ai-mesh-result.mjs');
          renderAiMeshPreview(canvas,r.data);
          return {geometry:r.metrics,materialCount,generateMs,id,prompt,family,glb:packed,png:canvas.toDataURL('image/png')};
        }"""
        item=page.evaluate(code,{"prompt":prompt,"family":family})
        (output/f"{family}.glb").write_bytes(base64.b64decode(item.pop("glb")))
        (output/f"{family}.png").write_bytes(base64.b64decode(item.pop("png").split(",")[1]))
        page.evaluate("window.genExport=null")
        page.select_option("#export-format","scultaproject")
        page.locator("#export-button").click()
        page.wait_for_function("()=>window.genExport")
        data=page.evaluate("window.genExport.data")
        (output/f"{family}.scultaproject").write_bytes(base64.b64decode(data))
        oldroot=page.evaluate("window.__gap14.view().modelRoot.uuid")
        page.evaluate("(data)=>window.onNativeImport('ai-generation-benchmark.scultaproject','',data)",data)
        page.wait_for_function("(old)=>window.__gap14.view().modelRoot.uuid!==old",arg=oldroot)
        restored=page.evaluate("""prompt=>{
          const v=window.__gap14.view();let m;v.modelRoot.traverse(x=>{if(x.userData.scultaProvenance?.prompt===prompt)m=x;});
          if(!m)return null;
          return {isMesh:m.isMesh===true,vertices:m.geometry?.getAttribute('position')?.count,triangles:m.geometry?.index?.count/3,
           materialCount:Array.isArray(m.material)?m.material.length:1,editable:v.topologyByObject.has(m.uuid),origin:m.userData.scultaProvenance,name:m.name};
        }""",prompt)
        assert restored and restored["isMesh"] and restored["editable"],restored
        assert restored["vertices"]==item["geometry"]["vertices"],restored
        assert restored["triangles"]==item["geometry"]["triangles"],restored
        assert restored["materialCount"]==item["materialCount"],restored
        assert restored["origin"]["seed"]==17 and restored["origin"]["provider"]=="sculta-parametric"
        item["reopened"]=restored
        summary.append(item);print(json.dumps(item),flush=True)
        # All four assets are independently exported as standalone GLBs.
        # Projects retain prior assets (cumulative scene) by design.
    assert not errors,errors
    browser.close()
server.shutdown()
(output/"results.json").write_text(json.dumps(summary,indent=2),encoding="utf-8")
