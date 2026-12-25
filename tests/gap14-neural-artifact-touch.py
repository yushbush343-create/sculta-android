"""Simulated provider artifact, real browser decode + geometry PBR. No inference."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/"app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)));threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
 page=b.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844});page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all");page.wait_for_selector(".scene-item")
 result=page.evaluate("""async()=>{
 const T=await import('/vendor/three/build/three.module.js'),{workerMaterialPreview}=await import('/js/ai-texture.mjs');
 const {SDXL_ARTIFACT_MODEL,SDXL_ARTIFACT_REVISION}=await import('/js/ai-texture-artifact.mjs'),g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],3));g.setAttribute('uv',new T.Float32BufferAttribute([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2));g.setIndex([0,1,2,3,4,5]);
 const c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d'),im=ctx.createImageData(512,512);
 for(let y=0;y<512;y++)for(let x=0;x<512;x++){const i=(y*512+x)*4;im.data.set([x%256,y%256,(x+y)%256,255],i);}ctx.putImageData(im,0,0);
 const bytes=new Uint8Array(await (await new Promise(ok=>c.toBlob(ok,'image/png'))).arrayBuffer());
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');let sentGeometry=false;
 const host={project:()=> 'fixture',jobs:{providers:async()=>[{id:'sdxl-material',available:true,operations:['texture']}],submit:async args=>{sentGeometry='geometry' in args.input||Object.keys(args.files).length>0;return {id:'fixture'};},wait:async()=>({id:'fixture',state:'succeeded',manifest:{provenance:{provider:'sdxl-material',model:SDXL_ARTIFACT_MODEL,revision:SDXL_ARTIFACT_REVISION,seed:5,prompt:'rough stone',settings:{prompt:'rough stone',negativePrompt:'',steps:25,seed:5},license:'CreativeML Open RAIL++-M (separate use restrictions)'},assets:[{name:'basecolor.png',kind:'image',mime:'image/png',bytes:bytes.length,sha256}],metrics:{width:512,height:512},warnings:['Synthetic fixture, not learned output.']}}),download:async()=>bytes}};
 const set=await workerMaterialPreview(host,{prompt:'rough stone',geometry:g,seed:5},{consent:true});
 return {method:set.method,surface:set.surfaceMetrics,diffuse:set.artifactMetrics,channels:Object.keys(set.maps),sentGeometry,warning:set.warnings.some(w=>w.includes('Synthetic fixture'))};}""")
 print(result,flush=True)
 assert result['method']=='sdxl-surface-diffuse-procedural-pbr' and result['surface']['covered']>90000 and result['surface']['meanSeamDelta']<5 and not result['sentGeometry'] and result['warning'] and len(result['channels'])==6,result
 b.close()
server.shutdown()
