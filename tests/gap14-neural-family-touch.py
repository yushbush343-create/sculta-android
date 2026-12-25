"""Mobile Chromium touches actual material panel with synthetic worker response; no inference."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.set_default_timeout(120000)
 errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
 page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 page.evaluate("""async()=>{
 const T=await import('/vendor/three/build/three.module.js'),{SDXL_ARTIFACT_MODEL,SDXL_ARTIFACT_REVISION}=await import('/js/ai-texture-artifact.mjs'),host=window.__gap14;
 const mesh=new T.Mesh(new T.BoxGeometry(2,2,2),new T.MeshStandardMaterial());mesh.name='Learned family fixture';host.insertMesh(mesh);window.fixtureMesh=mesh;
 const c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d'),im=ctx.createImageData(512,512);
 for(let y=0;y<512;y++)for(let x=0;x<512;x++)im.data.set([x%256,y%256,(x+y)%256,255],(y*512+x)*4);ctx.putImageData(im,0,0);
 const bytes=new Uint8Array(await (await new Promise(ok=>c.toBlob(ok,'image/png'))).arrayBuffer()),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 window.fixtureRequests=[];host.jobs={providers:async()=>[{id:'sdxl-material',available:true,operations:['texture']}],submit:async args=>{window.fixtureRequests.push(args);return {id:'fixture'};},
 wait:async()=>({id:'fixture',state:'succeeded',manifest:{provenance:{provider:'sdxl-material',model:SDXL_ARTIFACT_MODEL,revision:SDXL_ARTIFACT_REVISION,seed:7,prompt:window.fixtureRequests.at(-1).input.prompt,license:'CreativeML Open RAIL++-M (separate use restrictions)',settings:{prompt:window.fixtureRequests.at(-1).input.prompt.trim(),negativePrompt:'',steps:25,seed:7}},assets:[{name:'basecolor.png',kind:'image',mime:'image/png',bytes:bytes.length,sha256}],metrics:{width:512,height:512},warnings:['Synthetic fixture, not learned output.']}}),download:async()=>bytes};}""")
 page.select_option("#workspace","model");page.locator(".scene-item").filter(has_text="Learned family fixture").tap()
 panel=page.locator("#gap14-panel");panel.locator(":scope > summary").tap()
 tex=panel.locator("details").filter(has=page.get_by_text("Textures",exact=True));tex.locator(":scope > summary").tap()
 prompt=tex.get_by_role("textbox",name="Material prompt");prompt.fill("iridescent nacre and pearlescent ceramic")
 selector=tex.get_by_role("combobox",name="Estimated PBR family");expect(selector).to_have_value("")
 selector.select_option("stone");tex.get_by_label("Project worker diffuse into selected UV geometry").uncheck()
 page.on("dialog",lambda d:d.accept());tex.get_by_role("button",name="Worker neural diffuse preview").tap()
 status=tex.get_by_role("status");expect(status).to_contain_text("Noncolor maps are procedural estimates (stone family)")
 assert page.evaluate("()=>window.fixtureRequests.length")==1
 sent=page.evaluate("()=>window.fixtureRequests[0]")
 assert sent["input"]=={"prompt":"iridescent nacre and pearlescent ceramic","size":512,"steps":25} and sent["files"]=={},sent
 assert tex.locator("canvas").count()==6
 tex.get_by_role("button",name="Apply to selected mesh").tap();expect(status).to_contain_text("PBR applied")
 result=page.evaluate("()=>({recipe:window.fixtureMesh.material.userData.scultaMaterialRecipe,maps:['map','roughnessMap','metalnessMap','normalMap','aoMap'].map(k=>window.fixtureMesh.material[k].image.width)})")
 assert result["recipe"]["kind"]=="stone" and all(n==512 for n in result["maps"]),result
 assert not errors,errors
 print({"sent":sent["input"],"recipeKind":result["recipe"]["kind"],"mapWidths":result["maps"],"synthetic":True},flush=True)
 b.close()
server.shutdown()
