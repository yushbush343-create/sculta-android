"""Real WebGL adaptive map residency, ETC2 uploads with SDK encoder, exact authored exports.
Requires prepared assets and official Android etc1tool (ETC1 blocks are ETC2 compatible).
The native bridge is substituted by desktop SDK calls; not a physical Android measurement.
"""
import base64,functools,http.server,os,shutil,subprocess,tempfile,threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
etc=Path(os.environ.get('ETC1TOOL') or (Path(os.environ.get('ANDROID_HOME',''))/'platform-tools/etc1tool'))
assert etc.is_file(),'Set ETC1TOOL to the SDK etc1tool executable.'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
requests=[]
def encode(size,raw):
 src=base64.b64decode(raw,validate=True);dst=bytearray()
 with tempfile.TemporaryDirectory() as tmp:
  path=Path(tmp);cursor=0;n=size
  env={**os.environ,'LD_LIBRARY_PATH':str(etc.parent/'lib64')+':'+os.environ.get('LD_LIBRARY_PATH','')}
  while n:
   count=n*n*3
   Image.frombytes('RGB',(n,n),src[cursor:cursor+count]).save(path/'mip.png')
   cursor+=count
   subprocess.run([str(etc),str(path/'mip.png'),'--encodeNoHeader','-o',str(path/'mip.etc')],check=True,capture_output=True,env=env)
   raw_block=(path/'mip.etc').read_bytes();assert len(raw_block)==8*((n+3)//4)**2
   dst.extend(raw_block);n//=2
  assert cursor==len(src)
 requests.append((size,len(dst)))
 return base64.b64encode(dst).decode()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('console',lambda m:print(m.text,flush=True) if 'Context' in m.text else None)
 page.goto(f'http://127.0.0.1:{server.server_port}/licenses/')
 page.expose_function('encodeSDK',encode)
 result=page.evaluate('''async()=>{
 const T=await import('/vendor/three/build/three.module.js'),{ScultaViewport}=await import('/js/viewport.mjs');
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 window.NativeBridge={compressSurface:(token,n,rgb)=>{window.encodeSDK(n,rgb).then(out=>window.onScultaSurfaceETC(token,out));return true;}};
 const node=document.createElement('div'),canvas=document.createElement('canvas');node.style.cssText='width:300px;height:300px';document.body.append(node);node.append(canvas);
 const view=new ScultaViewport({container:node,canvas});cancelAnimationFrame(view.frameId);view.modelRoot=new T.Group();view.scene.add(view.modelRoot);
 const gl=view.renderer.getContext();check(!!gl.getExtension('WEBGL_compressed_texture_etc'),'ETC2 required for this test');
 const image=async(colors,alpha=255)=>{
  const c=document.createElement('canvas');c.width=c.height=1024;
  const ctx=c.getContext('2d');for(let i=0;i<colors.length;i++){ctx.fillStyle=colors[i];ctx.fillRect(0,i*1024/colors.length,1024,1024/colors.length);}
  if(alpha!==255){const im=ctx.getImageData(0,0,1024,1024);im.data[3]=alpha;ctx.putImageData(im,0,0);}
  const img=new Image();img.src=c.toDataURL('image/png');await img.decode();return img;
 };
 const mk=(source,space,flip=true)=>{const tex=new T.Texture(source);tex.colorSpace=space;tex.flipY=flip;tex.needsUpdate=true;return tex;};
 const color=mk(await image(['#f01020','#1030f0']),T.SRGBColorSpace);
 const normal=mk(await image(['#8080ff']),T.NoColorSpace);
 const orm=mk(await image(['#a07030']),T.NoColorSpace);
 const emissive=mk(await image(['#101010']),T.SRGBColorSpace,false);
 const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshStandardMaterial({map:color,normalMap:normal,roughnessMap:orm,metalnessMap:orm,emissiveMap:emissive,side:T.DoubleSide,roughness:.7,metalness:.4}));
 mesh.material.emissive.set(0xffffff);mesh.material.emissiveIntensity=.3;
 view.modelRoot.add(mesh);view.prepareEditableMeshes();view.setSelection(null);
 view.studio.update({mode:'material',ground:false,shadows:false});view.camera.position.set(0,0,4);view.controls.target.set(0,0,0);view.camera.lookAt(0,0,0);view.camera.updateMatrixWorld(true);view.renderer.setSize(300,300,false);
 const texs=[color,normal,orm,emissive],slots=['map','normalMap','roughnessMap','emissiveMap'];
 const pixels=()=>[90,210].map(y=>{const bytes=new Uint8Array(4);gl.readPixels(150,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes);return [...bytes];});
 const before=await view.exportEditedGlb({project:true});view.studio.render();const fullPixels=pixels(),fullHandles=texs.map(t=>view.renderer.properties.get(t).__webglTexture);
 check(fullHandles.every(h=>h&&gl.isTexture(h)),'source full WebGL textures missing');
 const start=performance.now();for(let i=0;i<4;i++)await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:256,compression:true});
 const elapsed=performance.now()-start;let maps;
 view.previewTextures.render(view.modelRoot,null,()=>{maps=slots.map(slot=>mesh.material[slot]);check(mesh.material.roughnessMap===mesh.material.metalnessMap,'packed MR split');view.studio.render();},{evictSource:true});
 const compressedPixels=pixels();check(gl.getError()===gl.NO_ERROR,'WebGL texture upload error');
 check(maps[0].isCompressedTexture&&maps[3].isCompressedTexture,'ECT2 color or emissive missing');
 check(!maps[1].isCompressedTexture&&!maps[2].isCompressedTexture,'data map must remain RGBA');
 check(maps.every(t=>t.image.width===256),'mip dimensions wrong');
 check(fullHandles.every(h=>!gl.isTexture(h)),'some original allocation still resident');
 check(slots.every((slot,i)=>mesh.material[slot]===texs[i]),'authored references lost');
 const maxDelta=Math.max(...fullPixels.flatMap((p,i)=>p.map((v,j)=>Math.abs(v-compressedPixels[i][j]))));
 check(maxDelta<=12,'ETC2 sampled lighting/UV difference '+JSON.stringify({fullPixels,compressedPixels,maxDelta}));
 const stats256=view.previewTextures.stats(),derivedHandles=maps.map(t=>view.renderer.properties.get(t).__webglTexture);
 check(derivedHandles.every(h=>h&&gl.isTexture(h)),'derivatives missing');
 // Move to a smaller resident tier; color/emissive reuse a compact suffix of the
 // encoded chain. Scalar/normal maps resize without lossy block compression.
 for(let i=0;i<4;i++)await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:128,compression:true});
 let small;
 view.previewTextures.render(view.modelRoot,null,()=>{small=slots.map(s=>mesh.material[s]);view.studio.render();},{evictSource:true});
 check(small.every(t=>t.image.width===128),'coarse tier did not finish');
 check(small[0].mipmaps[0].data.buffer.byteLength===10936,'discarded ETC2 mip backing bytes retained');
 check(derivedHandles.every(h=>!gl.isTexture(h)),'old mip object retained on GPU');
 const stats128=view.previewTextures.stats();
 check(stats128.bytes<stats256.bytes/3.9,'mip residency memory not reduced');
 // Unsupported aliases never replace source if selection requires full fidelity.
 view.previewTextures.render(view.modelRoot,mesh,()=>{check(mesh.material.map===color,'selected material got a derivative');view.studio.render();},{evictSource:true});
 check(gl.isTexture(view.renderer.properties.get(color).__webglTexture),'selection did not reupload full texture');
 view.previewTextures.render(view.modelRoot,null,()=>view.studio.render(),{evictSource:true});
 check(!view.renderer.properties.get(color).__webglTexture,'selection release did not evict original again');
 const after=await view.exportEditedGlb({project:true});
 // Three processes binary PNG canvases as concurrent promises. Their GLB
 // bufferViews are appended in completion order, so identical source
 // images may be serialized in a different physical buffer order.
 const exact=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
 function canonical(bytes){
  const dv=new DataView(bytes.buffer),n=dv.getUint32(12,true),doc=JSON.parse(new TextDecoder().decode(bytes.slice(20,20+n))),base=28+n;
  const views=doc.bufferViews.map(view=>({meta:{...view,byteOffset:0},payload:[...bytes.slice(base+(view.byteOffset||0),base+(view.byteOffset||0)+view.byteLength)]}));
  const imageIds=new Set(doc.images.map(i=>i.bufferView));
  const repr=new Map();
  // Image completion may interleave with geometry writing, but geometry
  // relative order, accessor references, values and exact bytes must match.
  for(const [i,image] of doc.images.entries())repr.set(image.bufferView,'image:'+i);
  doc.images=doc.images.map(image=>({...image,bufferView:repr.get(image.bufferView)}));
  const geometry=views.map((view,i)=>({view,i})).filter(e=>!imageIds.has(e.i));
  geometry.forEach(({i},index)=>repr.set(i,'geometry:'+index));
  for(const acc of doc.accessors??[]){
   if(acc.bufferView!==undefined)acc.bufferView=repr.get(acc.bufferView);
   if(acc.sparse)for(const key of ['indices','values'])acc.sparse[key].bufferView=repr.get(acc.sparse[key].bufferView);
  }
  doc.bufferViews=geometry.map(({view,i})=>({index:repr.get(i),...view}));
  doc.imagePayloads=[...imageIds].map(index=>({name:repr.get(index),...views[index]})).sort((a,b)=>a.name.localeCompare(b.name));
  return JSON.stringify(doc);
 }
 const exactBefore=exact(before,after);
 check(exactBefore||canonical(before)===canonical(after),'authored semantic GLB changed beyond PNG packing order');
 const sameSourceRepeat=await view.exportEditedGlb({project:true}),exactRepeat=exact(after,sameSourceRepeat);
 check(exactRepeat||canonical(after)===canonical(sameSourceRepeat),'repeat source GLB changed beyond PNG packing order');
 const png=await view.exportPngBytes();check(png.length>100,'full PNG missing');check(gl.isTexture(view.renderer.properties.get(color).__webglTexture),'full capture did not reupload color');
 // Actual adaptive scheduling honors projected distance with the scene path's
 // configuration (not manual-only mip switching).
 view.previewTextures.clear();view.camera.position.set(0,0,80);view.camera.updateMatrixWorld(true);
 await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:512,compression:true,camera:view.camera,viewportHeight:300});
 const distant=view.previewTextures.stats();check(distant.streamed>0,'no coarse projected mip scheduled');
 // Actual context loss/rematerialization through the real renderer and event
 // listeners. Neither stale compressed requests nor context loss should
 // mutate authoritative geometry/textures or block subsequent preview draws.
 const lost=gl.getExtension('WEBGL_lose_context');check(!!lost,'WebGL_lose_context unavailable');
 const event=(type)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(type+' timeout')),10000);canvas.addEventListener(type,()=>{clearTimeout(timer);resolve();},{once:true});});
 const loss=event('webglcontextlost');lost.loseContext();await loss;
 check(view.previewTextures.stats().suspended&&view.previewTextures.stats().entries===0,'context loss did not suspend cache');
 await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:256,compression:true});
 check(view.previewTextures.stats().entries===0,'context-lost cache accepted new work');
 const restored=event('webglcontextrestored');await new Promise(resolve=>setTimeout(resolve,250));lost.restoreContext();await restored;
 check(!view.previewTextures.stats().suspended,'context cache remained suspended');
 view.studio.render();check(gl.isTexture(view.renderer.properties.get(color).__webglTexture),'context restore failed full map upload');
 const rebuilt=await view.exportEditedGlb({project:true});const exactContext=exact(before,rebuilt);check(exactContext||canonical(before)===canonical(rebuilt),'context restore changed GLB beyond PNG packing order');
 // Native pause/resume uses browser events analogous to Android host, not hardware.
 window.dispatchEvent(new Event('sculta-native-pause'));
 await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:128});
 check(view.previewTextures.stats().suspended&&view.previewTextures.stats().entries===0,'native pause failed');
 window.dispatchEvent(new Event('sculta-native-resume'));
 await view.previewTextures.schedule(view.modelRoot,null,{maxDimension:128});
 check(view.previewTextures.stats().entries===1&&!view.previewTextures.stats().suspended,'native resume did not resume cache');
 // Test real texture budget pressure with six 1024 maps and a small 256KiB
 // derivative budget. The cache must serve every map, never starve later ones.
 const {PreviewTextureCache}=await import('/js/gap18-preview-textures.mjs');view.previewTextures.clear();
 const pressureRoot=new T.Group();view.modelRoot.add(pressureRoot);
 const authored=[];
 for(let i=0;i<6;i++){
  const tex=mk(color.image,T.SRGBColorSpace);const m=new T.Mesh(new T.PlaneGeometry(.2,.2),new T.MeshStandardMaterial({map:tex}));
  m.position.set((i%3)*.3-0.3,Math.floor(i/3)*.3,0);pressureRoot.add(m);authored.push(tex);
 }
 const budget=262144,pressure=new PreviewTextureCache(T,{maxBytes:budget});
 for(let i=0;i<6;i++)await pressure.schedule(pressureRoot,null,{maxDimension:256});
 const pressureStats=pressure.stats();check(pressureStats.entries===6&&pressureStats.bytes<=budget&&pressureStats.peakBytes<=budget,'budget pressure failed '+JSON.stringify(pressureStats));
 const pressureHandles=[];pressure.render(pressureRoot,null,()=>{view.studio.render();for(let i=0;i<6;i++)pressureHandles.push(view.renderer.properties.get(pressureRoot.children[i].material.map).__webglTexture);},{evictSource:true});
 check(pressureHandles.every(h=>h&&gl.isTexture(h)),'pressure derivatives missing on GPU');
 pressure.dispose();check(pressureHandles.every(h=>!gl.isTexture(h)),'pressure derivative leaks');
 check(pressureRoot.children.every((m,i)=>m.material.map===authored[i]),'pressure authored aliases changed');
 view.dispose();check(view.previewTextures.stats().bytes===0,'cache not released at dispose');node.remove();
 return {stats256,stats128,distant,pressureStats,contextRecovered:true,exactBefore,exactContext,exactRepeat,elapsed,maxDelta,sourceGLB:before.length,png:png.length,fullPixels,compressedPixels};
 }''')
 assert not errors,errors
 assert requests.count((256,43704))==2,requests
 assert requests.count((128,10936))==1,requests
 print(result,flush=True);print('SDK ETC requests',requests,flush=True);b.close()
server.shutdown()
