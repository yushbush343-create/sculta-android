"""Real Chromium worker, IndexedDB, WebGL preview/authoritative GLB tests."""
import functools, http.server, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
 page=b.new_page(has_touch=True, viewport={'width':390,'height':844});page.set_default_timeout(30000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
 result=page.evaluate('''async()=>{
 const T=await import('/vendor/three/build/three.module.js');
 const {ScultaViewport}=await import('/js/viewport.mjs');
 const {MeshJobPool,runMeshJob}=await import('/js/gap18-jobs.mjs');
 const {ChunkGeometryStore,IndexedChunkBackend}=await import('/js/gap18-chunks.mjs');
 const {FrameDiagnostics,geometryResources}=await import('/js/gap18-performance.mjs');
 const assert=(v,msg)=>{if(!v)throw Error(msg);};
 const pool=new MeshJobPool({size:2,maxPending:4}),p=new Float32Array([0,0,0,2,0,0,0,4,0]),i=new Uint32Array([0,1,2]);
 const [bounds,normal]=await Promise.all([pool.submit('bounds',{positions:p}),pool.submit('normals',{positions:p,indices:i})]);
 const ref=runMeshJob('normals',{positions:p,indices:i});assert(JSON.stringify(bounds.max)==='[2,4,0]'&&normal.normals.every((x,k)=>x===ref.normals[k])&&pool.stats().workers===2,'worker parity');
 assert(p.byteLength===36,'source detached');const abort=new AbortController();const pending=pool.submit('bounds',{positions:p},{signal:abort.signal});abort.abort();try{await pending;throw Error('cancel published');}catch(e){assert(e.name==='AbortError','cancel failed');}
 pool.dispose();
 const key='gap18-test-'+Date.now(),backend=new IndexedChunkBackend(indexedDB,key),store=new ChunkGeometryStore(backend,{chunkVertices:4,cacheBytes:48});
 const coords=Float32Array.from({length:36},(_,k)=>k/10);await store.put('mesh',coords);
 await store.edit('mesh',1,[{offset:3,values:new Float32Array([2,3,4])}]);await backend.close();
 const reopened=new IndexedChunkBackend(indexedDB,key),store2=new ChunkGeometryStore(reopened,{cacheBytes:48});const restored=await store2.read('mesh');assert(restored[3]===2&&restored[5]===4&&restored[6]===coords[6]&&store2.stats().cacheBytes<=48,'IDB reopen');await store2.remove('mesh',2);await reopened.close();
 const container=document.createElement('div'),canvas=document.createElement('canvas');container.style.cssText='width:300px;height:200px;position:fixed;left:0;top:0;background:#111';document.body.append(container);container.append(canvas);
 const v=new ScultaViewport({container,canvas});v.resize();
 const mesh=new T.Mesh(new T.PlaneGeometry(8,8,70,70),new T.MeshStandardMaterial({color:0x4899aa,roughness:.55,side:T.DoubleSide}));mesh.name='Gap18DenseGrid';
 const original=mesh.geometry;v.modelRoot=new T.Group();v.modelRoot.add(mesh);v.scene.add(v.modelRoot);v.prepareEditableMeshes();v.fit();
 const bytes=await v.exportEditedGlb({project:true});
 v.setPerformance({name:'battery'});v.previewLods.schedule(v.modelRoot,null);
 for(let n=0;n<200&&v.previewLods.stats().active;n++)await new Promise(r=>setTimeout(r,20));
 const stats=v.previewLods.stats();assert(stats.entries===1,'no preview LOD');
 let previewTriangles;v.previewLods.render(v.modelRoot,null,()=>{previewTriangles=mesh.geometry.index.count/3;v.studio.render();});
 assert(previewTriangles<original.index.count/3*.85&&mesh.geometry===original,'preview not restored');
 v.previewLods.render(v.modelRoot,mesh,()=>assert(mesh.geometry===original,'selected mesh must retain original'));
 const bytes2=await v.exportEditedGlb({project:true});assert(bytes.every((x,k)=>x===bytes2[k])&&bytes.length===bytes2.length,'export changed');
 const resource=geometryResources(v.modelRoot);assert(resource.geometryBytes>0,'resource accounting');
 const previewData=v.previewLods.stats();
 original.attributes.position.setX(0,original.attributes.position.getX(0)-.01);original.attributes.position.needsUpdate=true;
 v.previewLods.render(v.modelRoot,null,()=>assert(mesh.geometry===original,'stale preview applied'));v.previewLods.prune(v.modelRoot);assert(v.previewLods.stats().entries===0,'stale preview retained');
 v.setPerformance({name:'quality'});v.updatePerformance(100,false);const full=canvas.width;
 const png=await v.exportPngBytes();assert(new DataView(png.buffer).getUint32(16)===full,'PNG quality inconsistent');
 let d=0;v.onDiagnostics=r=>{d=r.geometryBytes};v.setPerformance({name:'quality'});v.updatePerformance(performance.now(),false);assert(d>0,'missing diagnostics');
 await v.setModel(bytes,{project:true});assert(v.modelRoot.getObjectByName(mesh.name).geometry.index.count===original.index.count,'source export topology changed');
 v.clearModel();
 const sharedGeometry=new T.BoxGeometry(),sharedMaterial=new T.MeshStandardMaterial({color:0x7a9f62});
 v.modelRoot=new T.Group();v.scene.add(v.modelRoot);const instances=[];
 for(let k=0;k<40;k++){const object=new T.Mesh(sharedGeometry,sharedMaterial);object.name='Shared-'+k;object.position.set(k%8-3.5,Math.floor(k/8)-2,0);object.scale.setScalar(.45);instances.push(object);v.modelRoot.add(object);}
 v.prepareEditableMeshes();v.fit();v.studio.render();const callsBefore=v.renderer.info.render.calls;
 v.previewInstances.render(v.modelRoot,null,()=>v.studio.render());const callsAfter=v.renderer.info.render.calls;
 assert(callsAfter<callsBefore-20&&v.previewInstances.stats().instances===40&&instances.every(o=>o.visible),'actual WebGL instancing');
 const originalBytes=await v.exportEditedGlb({project:true});const copy=instances[0],sibling=instances[1],beforePosition=sibling.geometry.attributes.position.array.slice();
 v.setSelection(copy);v.setComponentMode('vertex');assert(copy.geometry!==sibling.geometry,'copy-on-write did not detach');
 v.componentSelections.vertex=new Set([0]);v.applyTransform({operation:'move',values:[.2,0,0]});
 assert(sibling.geometry.attributes.position.array.every((x,k)=>x===beforePosition[k]),'neighbor geometry edited');
 v.undoEdit();assert(copy.geometry.attributes.position.array.every((x,k)=>x===beforePosition[k]),'copy undo failed');
 v.setComponentMode('object');v.updateMaterial({color:'#112233'});assert(sibling.material.color.getHexString()==='7a9f62','neighbor material changed');
 v.undoEdit();const glb=await v.exportEditedGlb({project:true});await v.setModel(glb,{project:true});
 const names=[];v.modelRoot.traverse(o=>{if(o.isMesh&&o.name.startsWith('Shared-'))names.push(o.name)});assert(names.length===40,'instance export lost meshes');
 v.clearModel();
 const lifecycleG=new T.BoxGeometry(),lifecycleTexture=new T.Texture(),lifecycleM=new T.MeshStandardMaterial({map:lifecycleTexture});
 v.modelRoot=new T.Group();v.scene.add(v.modelRoot);const liveA=new T.Mesh(lifecycleG,lifecycleM),liveB=new T.Mesh(lifecycleG,lifecycleM);
 v.modelRoot.add(liveA);v.prepareEditableMeshes();v.textureLifetime.observe(v.modelRoot);
 let geometryReleased=0,materialReleased=0,textureReleased=0;
 lifecycleG.addEventListener('dispose',()=>geometryReleased++);lifecycleM.addEventListener('dispose',()=>materialReleased++);lifecycleTexture.addEventListener('dispose',()=>textureReleased++);
 v.insertLibraryMesh(liveB);v.undoEdit();v.discardRedo();
 assert(geometryReleased===0&&materialReleased===0&&textureReleased===0,'discarding redo freed live shared resources');
 v.clearModel();assert(geometryReleased===1&&materialReleased===1&&textureReleased===1,'scene teardown must release shared resources once: '+[geometryReleased,materialReleased,textureReleased]);
 v.dispose();container.remove();return {resourceDisposal:[geometryReleased,materialReleased,textureReleased],callsBefore,callsAfter,instanceExport:40,workerParity:true,indexedStore:true,sourceTriangles:original.index.count/3,previewTriangles,previewBytes:previewData.bytes,originalGeometryBytes:resource.geometryBytes,full};
 }''')
 print(result);assert not errors,errors
 b.close()
s.shutdown()
