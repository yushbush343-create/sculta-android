"""Real mobile Chromium import, animation playback, project save/reopen, GLB export."""
import base64
from functools import partial
import json
from pathlib import Path
import os
import shutil
import sys
from threading import Thread
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

source = Path(sys.argv[1]).read_bytes()
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
assets = Path(__file__).resolve().parents[1]/"app/src/main/assets"

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(assets)))
Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"),
        args=["--no-sandbox","--disable-dev-shm-usage","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page = browser.new_page(viewport={"width":390,"height":844},has_touch=True)
    page.set_default_timeout(90000)
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("dialog",lambda d:d.accept())
    page.add_init_script("window.NativeBridge={saveExport:(n,m,b)=>window.lastExport={name:n,data:b}}")
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_selector("#run-button:enabled")
    def ingest(name, blob):
        page.evaluate("([n,b])=>window.onNativeImport(n,'application/octet-stream',b)",[name,base64.b64encode(blob).decode()])
        page.tap("#run-button")
        page.wait_for_selector("#run-button:enabled")
    def export(fmt):
        page.evaluate("window.lastExport=null")
        page.select_option("#export-format",fmt)
        page.tap("#export-button")
        page.wait_for_function("()=>!!window.lastExport")
        return base64.b64decode(page.evaluate("window.lastExport.data"))
    ingest("Cache.glb",source)
    assert any("DeformingGrid" in name for name in page.locator(".scene-item").all_text_contents())
    (out/"editor-cache.glb").write_bytes(export("glb"))
    project=export("scultaproject")
    (out/"editor-cache.scultaproject").write_bytes(project)
    ingest("Restored.scultaproject",project)
    reopened=export("glb")
    (out/"editor-cache-reopened.glb").write_bytes(reopened)
    samples=page.evaluate("""async files=>{
        const T=await import('/vendor/three/build/three.module.js');
        const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
        const results=[];
        for(const encoded of files){
            const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer,'');
            const clip=gltf.animations[0],obj=gltf.scene.getObjectByName('DeformingGrid');
            if(!clip || !obj?.isMesh){results.push(null);continue;}
            const mixer=new T.AnimationMixer(gltf.scene);
            const action=mixer.clipAction(clip);action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play();
            const coords=[];
            for(let i=0;i<5;i++){mixer.setTime(i*clip.duration/4);gltf.scene.updateMatrixWorld(true);
                const v=new T.Vector3();obj.getVertexPosition(0,v);v.applyMatrix4(obj.matrixWorld);coords.push(v.toArray());}
            results.push({duration:clip.duration,targetCount:obj.morphTargetInfluences.length,coords,source:obj.userData.scultaSourceReference});
        }
        return results;
    }""",[base64.b64encode(x).decode() for x in [source,(out/"editor-cache.glb").read_bytes(),reopened]])
    assert all(s and s['targetCount']==4 and abs(s['duration']-4/24)<1e-5 for s in samples),samples
    for sample in samples[1:]:
        assert sample['source']==samples[0]['source'],samples
        assert max(abs(a-b) for v,w in zip(sample['coords'],samples[0]['coords']) for a,b in zip(v,w))<2e-5,samples
    assert max(abs(a-b) for a,b in zip(samples[0]['coords'][0],samples[0]['coords'][-1]))>.1,samples
    assert not errors, errors
    print("GAP15_ABC_EDITOR",json.dumps(samples))
    browser.close()
server.shutdown()
