"""Full textured nested scene archive: real page residency, independent repeated mesh editing, LOD and full GLB."""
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
 page=b.new_page(viewport={'width':390,'height':844},has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{server.server_port}/licenses/')
 r=page.evaluate('''async()=>{
  const T=await import('/vendor/three/build/three.module.js');const {ScultaViewport}=await import('/js/viewport.mjs');const {FileSceneArchive,IndexedSceneArchiveBackend}=await import('/js/gap18-file-scene.mjs');const {createArchiveController}=await import('/js/gap18-archive-panel.mjs');const {pageTexturePixels}=await import('/js/gap18-page-textures.mjs');const {ensureSceneMetadata,sceneMetadataFor}=await import('/js/gap16-scene.mjs');
  const assert=(x,m)=>{if(!x)throw Error(m);};const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:300px';container.append(canvas);document.body.append(container);
  const view=new ScultaViewport({container,canvas});cancelAnimationFrame(view.frameId);const root=new T.Group();
  const textureCanvas=document.createElement('canvas');textureCanvas.width=textureCanvas.height=32;const ctx=textureCanvas.getContext('2d');ctx.fillStyle='#ff2010';ctx.fillRect(0,0,32,16);ctx.fillStyle='#1060ff';ctx.fillRect(0,16,32,16);
  const image=new Image();image.src=textureCanvas.toDataURL('image/png');await image.decode();const tex=new T.Texture(image);tex.colorSpace=T.SRGBColorSpace;tex.needsUpdate=true;
  const rough=new T.DataTexture(new Uint8Array(32*32*4).fill(180),32,32,T.RGBAFormat,T.UnsignedByteType);for(let i=3;i<rough.image.data.length;i+=4)rough.image.data[i]=255;rough.needsUpdate=true;
  const mat=new T.MeshStandardMaterial({map:tex,roughnessMap:rough,metalness:0.1,roughness:0.8,side:T.DoubleSide});
  // A dense gently curved surface supports existing geometric LOD. Independent
  // page groups preserve original hierarchy and material sharing.
  const geo=new T.PlaneGeometry(1.5,1.5,48,48);for(let i=0;i<geo.attributes.position.count;i++){const pos=geo.attributes.position;pos.setZ(i,.08*Math.sin(pos.getX(i)*2)*Math.cos(pos.getY(i)*2));}geo.computeVertexNormals();
  for(let k=0;k<3;k++){const district=new T.Group();district.name='District'+k;district.position.set(k*8,0,0);district.rotation.y=.1*k;const inner=new T.Group();inner.name='Row'+k;inner.position.set(.2,.1,0);district.add(inner);root.add(district);
   for(let i=0;i<6;i++){const m=new T.Mesh(geo,mat);m.name=`Panel${k}-${i}`;m.position.set((i%3)*2,Math.floor(i/3)*2,0);inner.add(m);}}
  const ids=new Map();root.traverse(o=>{if(o!==root)ids.set(o.name,ensureSceneMetadata(o).id);});
  view.installFileScenePage(root,null);const firstRoot=view.modelRoot.children[0],firstMesh=firstRoot.children[0].children[0];view.camera.position.set(2.2,1.2,10);view.camera.lookAt(2.2,1.2,0);view.studio.update({mode:'material',ground:false,shadows:false});view.renderer.setSize(300,300,false);view.camera.updateMatrixWorld(true);view.studio.render();
  const gl=view.renderer.getContext(),pixels=()=>{const data=new Uint8Array(4),out=[];view.camera.updateMatrixWorld(true);for(const y of [-.4,.4]){const p=new T.Vector3(0,y,.1).applyMatrix4(firstMesh.matrixWorld).project(view.camera);const x=Math.round((p.x+1)*gl.drawingBufferWidth/2),v=Math.round((p.y+1)*gl.drawingBufferHeight/2);gl.readPixels(x,v,1,1,gl.RGBA,gl.UNSIGNED_BYTE,data);out.push([...data]);}return out;};const before=pixels();assert(before.some(c=>c[0]>2*c[2]||c[2]>2*c[0]),'Texture sampling missed mesh '+JSON.stringify(before));
  const backend=new IndexedSceneArchiveBackend(indexedDB,'textured-archive-browser'),archive=new FileSceneArchive(T,backend,{pageMeshes:1,maxPageBytes:2*1024*1024}),ctl=createArchiveController(view,archive);const manifest=await ctl.create('Nested textured districts',{spatial:true});assert(manifest.pages.length===3&&manifest.pages.every(p=>p.meshes===6),'Page subtree split');
  await ctl.load(manifest.id,0,{preserveCamera:true});assert(view.modelRoot.children.length===1&&view.topologyByObject.size===6,'Only actual resident hierarchy expected');
  view.camera.position.set(2.2,1.2,10);view.camera.lookAt(2.2,1.2,0);view.camera.updateMatrixWorld(true);view.renderer.setSize(300,300,false);view.studio.render();const after=pixels(),pageRoot=view.modelRoot.children[0],meshes=pageRoot.children[0].children;assert(before.every((v,i)=>v.every((x,j)=>Math.abs(x-after[i][j])<=3)),'Archive map rendering changed '+JSON.stringify({before,after}));
  assert(meshes.every(m=>m.geometry===meshes[0].geometry&&m.material.map===meshes[0].material.map),'Repeated assets not sharing buffers');
  assert(pageTexturePixels(meshes[0].material.map).length===4096&&pageTexturePixels(meshes[0].material.roughnessMap).length===4096,'Missing texture bytes');
  view.camera.position.set(2.2,1.2,14);view.camera.lookAt(2.2,1.2,0);view.camera.updateMatrixWorld(true);view.studio.render();const full={...view.renderer.info.render};view.previewInstances.render(view.modelRoot,null,()=>view.studio.render());const instanced={...view.renderer.info.render};assert(instanced.calls<full.calls,'Instancing not active');
  view.previewLods.schedule(view.modelRoot,null);const limit=performance.now()+20000;while(view.previewLods.stats().active&&performance.now()<limit)await new Promise(r=>setTimeout(r,25));
  view.previewLods.render(view.modelRoot,null,()=>view.previewInstances.render(view.modelRoot,null,()=>view.studio.render()));const lod={...view.renderer.info.render};assert(lod.triangles<instanced.triangles,'LOD not active '+JSON.stringify({full,lod,stats:view.previewLods.stats()}));
  const oldMap=meshes[0].material.map,oldGPU=view.renderer.properties.get(oldMap).__webglTexture;assert(oldGPU&&gl.isTexture(oldGPU),'Actual archived texture upload missing');
  const selected=meshes[0],old=selected.position.x,sibling=meshes[1].position.x;view.setSelection(selected);view.applyTransform({operation:'move',values:[.25,0,0]});assert(selected.position.x===old+.25&&meshes[1].position.x===sibling,'Selected instance edit affected sibling');
  view.stepHistory('undo');view.stepHistory('redo');const changed=await ctl.commit();await ctl.load(manifest.id,1);assert(!gl.isTexture(oldGPU),'Evicted page texture still has GPU allocation');await ctl.restore(changed.id);
  const all=[];view.modelRoot.traverse(o=>{if(o.isMesh)all.push(o);});assert(all.length===18&&view.modelRoot.children.length===3,'Full hierarchy restore incomplete');view.modelRoot.traverse(o=>{if(o!==view.modelRoot)assert(sceneMetadataFor(o)?.id===ids.get(o.name),'Stable archive object ID lost');});assert(all.find(o=>o.name==='Panel0-0').position.x===old+.25,'Edited instance lost');assert(all.find(o=>o.name==='Panel0-1').position.x===sibling,'Sibling changed');
  const bytes=await view.exportEditedGlb({project:true});const doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+new DataView(bytes.buffer,bytes.byteOffset).getUint32(12,true))));assert(doc.nodes.filter(n=>n.mesh!==undefined).length===18&&doc.images.length>=2,'Full exporter lost textures or meshes');
  await ctl.remove(changed.id);await backend.close();view.dispose();container.remove();return {before,after,pages:manifest.pages.length,pageBytes:manifest.pages[0].bytes,sourceMeshes:18,residentMeshes:6,full,instanced,lod,fullGLB:bytes.length,images:doc.images.length};
 }''');assert not errors,errors;print(r);b.close()
server.shutdown()
