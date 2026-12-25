import serve,json,threading,functools,http.server,pathlib,base64
from playwright.sync_api import sync_playwright
S=pathlib.Path('/path/to/scratch');wt=pathlib.Path('/path/to/checkout')
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def translate_path(self,path):return serve.translate(path,super().translate_path(path))
    def do_GET(self):
        if not serve.route(self):super().do_GET()
web=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(wt/'app/src/main/assets')));threading.Thread(target=web.serve_forever,daemon=True).start()
JS="""async([name,prompt,b64])=>{
 const T=await import('/vendor/three/build/three.module.js'),{decodeTextureImage}=await import('/js/ai-texture.mjs');
 const {generateTextureSet,normalizeTextureRequest}=await import('/js/ai-texture-core.mjs'),{generateSurfaceTexture}=await import('/js/ai-texture-surface.mjs'),{pairedSeamMetrics}=await import('/js/ai-texture-seams.mjs');
 let blob;
 if(b64)blob=new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],{type:'image/png'});
 else{const c=document.createElement('canvas');c.width=c.height=512;const x=c.getContext('2d');x.fillStyle='#1d4e89';x.fillRect(0,0,512,512);x.fillStyle='#f2c14e';for(let i=-512;i<512;i+=96){x.beginPath();x.moveTo(i,0);x.lineTo(i+48,0);x.lineTo(i+560,512);x.lineTo(i+512,512);x.fill();}blob=await new Promise(o=>c.toBlob(o,'image/png'));}
 const ref=await decodeTextureImage(blob,512),recipe=normalizeTextureRequest({prompt,seed:7,size:512});
 const atlas=g=>{const uv=g.attributes.uv;for(let f=0;f<6;f++)for(let v=0;v<4;v++){const i=f*4+v;uv.setXY(i,(f%3+.04+.92*uv.getX(i))/3,((f/3|0)+.04+.92*uv.getY(i))/2);}return g;};
 const weld=g=>{const p=g.attributes.position;for(let i=0;i<p.array.length;i++)p.array[i]=Math.round(p.array[i]*1e5)/1e5;return g;};
 const meshes={box:atlas(new T.BoxGeometry(1.2,1.2,1.2)),cylinder:weld(new T.CylinderGeometry(.65,.65,1.4,48,1,true))};
 const stats={},canvas=document.createElement('canvas');canvas.width=1200;canvas.height=800;const out=canvas.getContext('2d');
 const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(400,400);
 let row=0;
 for(const [mesh,g] of Object.entries(meshes)){
  const tiled=generateTextureSet(recipe,{reference:ref}),baked=generateSurfaceTexture(g,recipe,{reference:ref});
  const raw={...tiled,maps:{...tiled.maps,map:new Uint8ClampedArray(ref.data)}};
  stats[mesh]={surface:baked.surfaceMetrics};let col=0;
  for(const [label,set] of Object.entries({raw,tiled,surface:baked})){
   const m=pairedSeamMetrics(g,set);stats[mesh][label]={seams:m.seams,samples:m.measurements,color:m.channels.map,height:m.channels.height};
   const tex=new T.DataTexture(set.maps.map,set.size,set.size,T.RGBAFormat);tex.colorSpace=T.SRGBColorSpace;tex.magFilter=tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
   const scene=new T.Scene();scene.background=new T.Color('#444');const obj=new T.Mesh(g,new T.MeshBasicMaterial({map:tex,side:T.DoubleSide}));scene.add(obj);
   const cam=new T.PerspectiveCamera(35,1,.1,10);cam.position.set(2,1.7,2.4);cam.lookAt(0,0,0);
   // back side for the cylinder, so its UV wrap seam faces the camera
   if(mesh==='cylinder')obj.rotation.y=Math.PI-Math.atan2(2,2.4);
   renderer.render(scene,cam);out.drawImage(renderer.domElement,col*400,row*400);
   out.fillStyle='#fff';out.font='18px sans-serif';out.fillText(name+' '+mesh+' '+label,col*400+8,row*400+22);col++;
  }
  row++;
 }
 return {stats,png:canvas.toDataURL('image/png').split(',')[1]};}"""
with sync_playwright() as p:
    b=p.chromium.launch(args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']);page=b.new_page();page.set_default_timeout(0)
    page.goto(f'http://127.0.0.1:{web.server_port}/blank.html')
    res={}
    for name,prompt,png in [('brick','weathered red brick wall with grey mortar','brick'),('wood','oak wood planks with visible grain','wood'),('reference','fabric',None)]:
        f=None if png is None else S/'out'/png/'basecolor.png'
        if f is not None and not f.exists():continue
        r=page.evaluate(JS,[name,prompt,None if f is None else base64.b64encode(f.read_bytes()).decode()])
        (S/f'out/{name}-compare.png').write_bytes(base64.b64decode(r['png']));res[name]=r['stats'];print(name,json.dumps(r['stats']),flush=True)
    (S/'out/seam-metrics.json').write_text(json.dumps(res,indent=1))
    b.close()
