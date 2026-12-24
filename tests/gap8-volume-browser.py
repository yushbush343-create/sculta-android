"""Actual software WebGL2 pixel checks for partial occlusion and context restoration.
Run: CHROMIUM_EXECUTABLE_PATH=/tmp/g8/bin/chromium python tests/gap8-volume-browser.py [output-dir]
"""
import functools, http.server, os, threading, json, sys, base64, pathlib, shutil, math
from playwright.sync_api import sync_playwright
root=pathlib.Path(__file__).resolve().parents[1]
assets=root/'app/src/main/assets'
# Route Three through the prepared vendor dir or installed dependency; avoid writing generated assets.
three=assets/'vendor/three'
if not three.exists():
    three=root/'node_modules/three'
html='''<!doctype html><canvas></canvas><script type="module" src="/volume-test.mjs"></script>'''
script=r"""
import * as THREE from '/three/build/three.module.js';
import {createVolume} from '/js/vfx-volume.mjs';
import {createVolumeRenderer} from '/js/vfx-volume-render.mjs';
import {createSceneDepth} from '/js/vfx-render.mjs';
const W=160,H=160,canvas=document.querySelector('canvas');
const renderer=new THREE.WebGLRenderer({canvas,antialias:false,alpha:true,preserveDrawingBuffer:true});
renderer.setSize(W,H,false);renderer.setClearColor(0,0);
renderer.outputColorSpace=THREE.LinearSRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;
const scene=new THREE.Scene(), camera=new THREE.OrthographicCamera(-2,2,2,-2,.1,50);
camera.position.set(0,1,6); camera.lookAt(0,1,0); camera.updateMatrixWorld();
const vol=createVolume({id:'slab',kind:'fog',size:[2,2,2],position:[0,1,0],falloff:0,patchiness:0,fade:0,extinction:.5,density:1,quality:'low'});
const vr=createVolumeRenderer({THREE,scene}), depth=createSceneDepth({THREE,renderer,width:W,height:H});
vr.setSize(W,H);
const block=new THREE.Mesh(new THREE.BoxGeometry(1,2,.2),new THREE.MeshBasicMaterial({color:0, colorWrite:false}));
block.position.set(-.5,1,-.1);scene.add(block);
vr.sync([vol],camera);
const m=scene.children.find(o=>o.name==='volume:slab');
m.material.uniforms.uJitter.value=0;
m.material.uniforms.uDetail.value=0;
const px=(x,y)=>{const d=new Uint8Array(4);renderer.getContext().readPixels(x,y,1,1,renderer.getContext().RGBA,renderer.getContext().UNSIGNED_BYTE,d);return [...d];};
function sample(cameraX=0,z=6,lookZ=0,depthEnabled=true,xLeft=60,xRight=100){
 camera.position.set(cameraX,1,z);camera.lookAt(cameraX,1,lookZ);camera.updateMatrixWorld();
 vr.sync([vol],camera);m.material.uniforms.uDetail.value=0;
 // Depth set after sync matches createRuntime's first frame.
 vr.setDepthTexture(depthEnabled?depth.texture:null);
 if(depthEnabled)depth.render(scene,camera);
 block.material.depthWrite=false; renderer.render(scene,camera);block.material.depthWrite=true;
 return {left:px(xLeft,80),right:px(xRight,80),side:m.material.side,depthTest:m.material.depthTest};
}
function flameTest(kind='explosion', quality='low', more={}){
 const v=createVolume({id:'flame',kind,quality,size:kind==='explosion'?[4,4,4]:[1.5,2.5,1.5],...more});
 const sc=new THREE.Scene(),r=createVolumeRenderer({THREE,scene:sc});
 const cam=new THREE.PerspectiveCamera(42,1,.1,100);
 cam.position.set(0,v.def.size[1]/2,kind==='explosion'?7:4);cam.lookAt(0,v.def.size[1]/2,0);cam.updateMatrixWorld();r.setSize(W,H);
 const results=[];
 for(let t of (kind==='explosion'?[.1,.25,.5,.8,1.2]:[.5,1,2])){
   v.seek(t);r.sync([v],cam);renderer.render(sc,cam);
   const d=new Uint8Array(W*H*4),gl=renderer.getContext();gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,d);
   let warm=0,flame=0,visible=0,peak=0;
   for(let i=0;i<d.length;i+=4){
      const [red,green,blue,a]=d.subarray(i,i+4);
      if(a>25)visible++;
      if(red>70&&red>green*1.3&&green>blue*1.15)warm++;
      if(red>125&&red>blue*1.6)flame++;
      peak=Math.max(peak,red);
   }
   results.push({t,warm,flame,visible,peak,png:renderer.domElement.toDataURL('image/png')});
 }
 r.dispose();v.dispose();return results;
}
window.H={renderer,scene,camera,vr,depth,vol,m,block,px,sample,flameTest};
window.ready=true;
"""
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_GET(self):
        if self.path in ('/','/volume-test.mjs'):
            data=(html if self.path=='/' else script).encode()
            self.send_response(200);self.send_header('Content-Type','text/html' if self.path=='/' else 'text/javascript');self.end_headers();self.wfile.write(data);return
        return super().do_GET()
    def translate_path(self,path):
        if path.startswith('/three/'): return str(three/path[len('/three/'):])
        return str(assets/path.lstrip('/'))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=browser.new_page(viewport={'width':160,'height':160});errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.goto(f'http://127.0.0.1:{server.server_port}');pg.wait_for_function('window.ready')
    facts=pg.evaluate('''()=>{
      const f=H.sample(); H.block.position.z=1.2;const front=H.sample();
      H.block.position.z=-2;const back=H.sample();
      H.block.position.z=-.1;const reverse=H.sample(0,-6,0);
      H.block.position.z=-.1; const lost=H.sample(0,6,0,false);
      return {f,front,back,reverse,lost};
    }''')
    print(json.dumps(facts))
    # Density byte rounding: shader decodes sqrt(density/4) stored as an 8-bit byte.
    density=(128/255)**2*4
    alpha=lambda length:255*(1-math.exp(-.5*density*length))
    x=facts['f']; assert abs(x['left'][3]-alpha(1))<5, x
    assert abs(x['right'][3]-alpha(2))<5, x
    assert not x['depthTest'] and x['side']==1,'new depth must be respected on initial frame'
    x=facts['front'];assert x['left'][3]<3 and abs(x['right'][3]-alpha(2))<5,x
    x=facts['back'];assert abs(x['left'][3]-alpha(2))<5 and abs(x['right'][3]-alpha(2))<5,x
    x=facts['reverse'];assert abs(x['right'][3]-alpha(.8))<5 and abs(x['left'][3]-alpha(2))<5,x
    x=facts['lost'];assert x['depthTest'] and x['side']==0,x
    # Real WebGL context loss and restore, with retained texture and same field.
    result=pg.evaluate('''async()=>{
       const c=H.renderer.getContext(), ext=c.getExtension('WEBGL_lose_context');
       if(!ext)return {unsupported:true};
       const before=H.sample();let lost=false,restored=false;
       H.renderer.domElement.addEventListener('webglcontextlost',()=>{lost=true},{once:true});
       H.renderer.domElement.addEventListener('webglcontextrestored',()=>{restored=true},{once:true});
       ext.loseContext();
       for(let i=0;i<100&&!lost;i++)await new Promise(r=>setTimeout(r,20));
       ext.restoreContext();
       for(let i=0;i<100&&!restored;i++)await new Promise(r=>setTimeout(r,20));
       return {lost,restored,before,after:restored?H.sample():null};
    }''')
    print('context',json.dumps(result));assert not result.get('unsupported'),result
    assert result['lost'] and result['restored'],result
    assert abs(result['before']['left'][3]-result['after']['left'][3])<=1,result
    assert abs(result['before']['right'][3]-result['after']['right'][3])<=1,result
    assert not errors, errors
    if len(sys.argv)>1:
        out=pathlib.Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
        png=pg.evaluate('H.renderer.domElement.toDataURL("image/png")')
        (out/'volume-partial-depth.png').write_bytes(base64.b64decode(png.split(',')[1]))
    for kind in ('explosion','fire'):
        metrics=pg.evaluate('(k)=>H.flameTest(k)',kind)
        for frame in metrics:
            png=frame.pop('png')
            if len(sys.argv)>1:
                (out/f'{kind}-{frame["t"]}.png').write_bytes(base64.b64decode(png.split(',')[1]))
        print('flame',kind,metrics)
        # Isolated bright, warm gas must be visible; the fireball should cool rather than remain full-bright.
        if kind=='explosion':
            assert metrics[1]['flame']>1000 and metrics[2]['flame']>500,metrics
            assert metrics[-1]['flame']<metrics[1]['flame']/10,metrics
        else:
            assert all(m['flame']>100 for m in metrics),metrics
    assert not errors, errors
    browser.close()
finally:server.shutdown()
