"""Draw a 160 px WebP next to each ready-made model. Needs Python Playwright and Chromium."""
import base64, functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page()
    page.goto(f'http://127.0.0.1:{server.server_port}/licenses/three-MIT.txt')
    page.evaluate("""async()=>{
      const T=await import('/vendor/three/build/three.module.js'),{GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
      const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(160,160,false);
      const camera=new T.PerspectiveCamera(30,1,.01,100),loader=new GLTFLoader();
      window.draw=async id=>{
        const {scene:model}=await loader.loadAsync('/models/'+id+'.glb'),scene=new T.Scene();scene.background=new T.Color(0x2b2937);
        const box=new T.Box3().setFromObject(model),radius=box.getSize(new T.Vector3()).length()/2,centre=box.getCenter(new T.Vector3());
        const sun=new T.DirectionalLight(0xffffff,2.4);sun.position.set(3,5,4);scene.add(model,sun,new T.HemisphereLight(0xffffff,0x8a88a0,2));
        sun.position.multiplyScalar(radius).add(centre);sun.target=model;
        camera.position.set(.62,.5,.8).normalize().multiplyScalar(radius*3.7).add(centre);camera.lookAt(centre);camera.far=radius*10;camera.near=radius/10;camera.updateProjectionMatrix();
        renderer.render(scene,camera);return renderer.domElement.toDataURL('image/webp',.85).split(',')[1];
      };}""")
    for model in json.loads((assets / 'models/catalogue.json').read_text()):
        (assets / 'models' / (model['id'] + '.webp')).write_bytes(base64.b64decode(page.evaluate('id=>window.draw(id)', model['id'])))
    browser.close()
