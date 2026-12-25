"""Gap14 material and inspection end-to-end in actual mobile-size Chromium."""
import functools,http.server,os,shutil,threading,base64
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
folder=Path(os.environ.get("SCULTA_AI_MATERIAL_OUT","/tmp/g14/material-qa"))
folder.mkdir(parents=True,exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
errors=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    page.on('dialog',lambda dialog:dialog.accept())
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.set_default_timeout(120000)
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_selector(".scene-item")
    page.evaluate('window.NativeBridge={...window.NativeBridge,saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap("#reset-button")
    page.fill("#code-editor","block = box(2,2,2)")
    page.tap("#run-button")
    page.wait_for_selector(".scene-item")
    page.select_option("#workspace","model")
    page.locator(".scene-item").last.tap()
    # Engine-generated mesh may omit UVs. Use native texture unwrap first if needed.
    if not page.evaluate("()=>!!window.__gap14.view().selectedObject.geometry.attributes.uv"):
        page.select_option("#workspace","uv")
        page.tap("#uv-open");page.select_option("#uv-size","256")
        page.tap("[data-uv=unwrap]");page.wait_for_selector("#uv-channel:enabled")
        page.tap("#uv-open")
        # Native paint unwrapping has initiated layers; use a duplicate unpainted geometry setup.
        page.evaluate("""()=>{const v=window.__gap14.view(),m=v.selectedObject;m.material=m.material.clone();m.material.map=null;}""")
        page.select_option("#workspace","model")
    panel=page.locator("#gap14-panel")
    panel.locator(":scope > summary").tap()
    tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True))
    tex.locator(":scope > summary").tap()
    prompt=tex.get_by_role("textbox",name="Material prompt")
    gen=tex.get_by_role("button",name="Preview PBR")
    apply=tex.get_by_role("button",name="Apply to selected mesh")
    prior=page.evaluate("""()=>{const v=window.__gap14.view();window.beforeAiMaterial=v.selectedObject.material;return v.editHistory.length;}""")
    for material in ["weathered brushed copper","dark oak wood","rough stone","cotton cloth"]:
        prompt.fill(material);gen.tap();expect(apply).to_be_enabled()
        assert tex.locator("canvas").count()==6
        apply.tap()
        report=page.evaluate("""()=>{const v=window.__gap14.view(),m=v.selectedObject.material;return {history:v.editHistory.length,maps:['map','roughnessMap','metalnessMap','normalMap','aoMap'].map(k=>[k,m[k].image.width,m[k].colorSpace]),recipe:m.userData.scultaMaterialRecipe};}""")
        assert report["history"]==prior+1 and all(m[1]==256 for m in report["maps"])
        assert report["maps"][0][2]=="srgb" and all(x[2]=="" for x in report["maps"][1:])
        print(material,report,flush=True)
        if material!="cotton cloth":
            assert page.evaluate("()=>window.__gap14.view().undoEdit()")
    inspect=panel.locator("details").filter(has=page.get_by_text("Inspect & improve",exact=True))
    inspect.locator(":scope > summary").tap()
    inspect.get_by_role("button",name="Inspect mesh and views").tap()
    expect(inspect.get_by_role("status")).to_contain_text("Nine real rendered diagnostics")
    png=inspect.locator("canvas").evaluate("canvas=>canvas.toDataURL('image/png')")
    (folder/"review.png").write_bytes(base64.b64decode(png.split(",",1)[1]))
    counts=inspect.locator("canvas").evaluate("""canvas=>{const d=canvas.getContext('2d'),s=canvas.width/3,res=[];for(let i=0;i<9;i++){const p=d.getImageData(i%3*s,Math.floor(i/3)*s,s,s-24).data,b=p.slice(0,3);let n=0;for(let j=0;j<p.length;j+=4)if(Math.abs(p[j]-b[0])+Math.abs(p[j+1]-b[1])+Math.abs(p[j+2]-b[2])>15)n++;res.push(n);}return res;}""")
    assert min(counts)>100,counts
    print("Rendered actual review counts",counts,flush=True)
    page.screenshot(path=str(folder/"material-editor.png"))
    def export(fmt):
        page.evaluate("window.snapshot=null")
        page.select_option("#export-format",fmt);page.tap("#export-button")
        page.wait_for_function("()=>!!window.snapshot")
        return page.evaluate("window.snapshot")
    glb=export("glb");(folder/"pbr.glb").write_bytes(base64.b64decode(glb))
    project=export("scultaproject");(folder/"pbr.scultaproject").write_bytes(base64.b64decode(project))
    page.evaluate("b=>window.onNativeImport('ai.scultaproject','',b)",project)
    page.wait_for_function("""()=>{let v=window.__gap14.view();return !!v?.modelRoot?.children?.length;}""")
    page.locator(".scene-item").last.tap()
    reopened=page.evaluate("""()=>{let m=window.__gap14.view().selectedObject?.material;return m&&['map','roughnessMap','metalnessMap','normalMap','aoMap'].every(k=>!!m[k]);}""")
    assert reopened
    print("PASS editable PBR maps, actual review and GLB/project roundtrip",flush=True)
    assert not errors,errors
    b.close()
server.shutdown()
