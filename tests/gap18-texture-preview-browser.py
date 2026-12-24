"""Real WebGL color texture preview size, allocation and full-quality export isolation."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);page.goto(f'http://127.0.0.1:{server.server_port}/licenses/');errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 result=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {PreviewTextureCache}=await import('/js/gap18-preview-textures.mjs');
  const {ScultaViewport}=await import('/js/viewport.mjs');const assert=(x,m)=>{if(!x)throw Error(m);};
  // Original source is an actual decoded HTML image (not a mutable paint canvas).
  const imageCanvas=document.createElement('canvas');imageCanvas.width=imageCanvas.height=1024;const c=imageCanvas.getContext('2d');
  c.fillStyle='#f01020';c.fillRect(0,0,1024,512);c.fillStyle='#1030f0';c.fillRect(0,512,1024,512);
  const image=new Image();image.src=imageCanvas.toDataURL('image/png');await image.decode();const tex=new T.Texture(image);tex.colorSpace=T.SRGBColorSpace;tex.needsUpdate=true;
  const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:300px';document.body.append(container);container.append(canvas);
  const view=new ScultaViewport({container,canvas});cancelAnimationFrame(view.frameId);view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshStandardMaterial({map:tex,side:T.DoubleSide}));view.modelRoot.add(mesh);view.prepareEditableMeshes();view.setSelection(null);
  view.studio.update({mode:'material',ground:false,shadows:false});view.camera.position.set(0,0,4);view.camera.lookAt(0,0,0);view.renderer.setSize(300,300,false);
  const gl=view.renderer.getContext(),pixels=()=>{const a=new Uint8Array(4),z=new Uint8Array(4);gl.readPixels(150,90,1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);gl.readPixels(150,210,1,1,gl.RGBA,gl.UNSIGNED_BYTE,z);return [[...a],[...z]];};
  const before=await view.exportEditedGlb({project:true});view.studio.render();const fullPixels=pixels(),fullTex=view.renderer.properties.get(tex).__webglTexture;
  assert(fullTex&&gl.isTexture(fullTex),'full texture was not uploaded');
  await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:256});assert(view.previewTextures.stats().bytes===349524,'Expected exact 256 RGBA mip pyramid');
  let resized;view.previewTextures.render(view.modelRoot,null,()=>{resized=mesh.material.map;view.studio.render();},{evictSource:true});
  const smallPixels=pixels();assert(resized!==tex&&resized.image.width===256&&tex.image.width===1024,'texture dimensions wrong');
  assert(!gl.isTexture(fullTex),'full GPU allocation not released');assert(gl.isTexture(view.renderer.properties.get(resized).__webglTexture),'derivative allocation missing');
  assert(mesh.material.map===tex,'authored map leaked');
  const maxDifference=Math.max(...fullPixels.flatMap((p,k)=>p.map((v,j)=>Math.abs(v-smallPixels[k][j]))));assert(maxDifference<=5,'color or UV flip changed '+JSON.stringify({fullPixels,smallPixels}));
  const after=await view.exportEditedGlb({project:true});assert(before.length===after.length&&before.every((v,i)=>v===after[i]),'GLB changed');
  const png=await view.exportPngBytes();assert(png.length>100,'PNG missing');assert(gl.isTexture(view.renderer.properties.get(tex).__webglTexture),'Full-quality capture failed to reupload map');
  view.previewTextures.render(view.modelRoot,null,()=>view.studio.render(),{evictSource:true});assert(!view.renderer.properties.get(tex).__webglTexture,'Full map not evicted again after capture');
  const stats=view.previewTextures.stats();view.dispose();container.remove();return {stats,fullPixels,smallPixels,maxDifference,sourceGLB:before.length,pngBytes:png.length};
 }''');assert not errors,errors;print(result);b.close()
server.shutdown()
