import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><canvas id="canvas"></canvas>');return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type','text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g11/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:600,height:540}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 const report=await page.evaluate(async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const {GLTFLoader}=await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
  const {buildFoliageInstances,realizeFoliageInstances}=await import('/js/pg-scatter.mjs');
  const {instancesToGroup,disposeInstanceGroup,updateInstancePreview}=await import('/js/pg-instance-preview.mjs');
  const {geometryToGroup,disposePgGroup}=await import('/js/pg-host.mjs');
  const points=Array.from({length:16},(_,i)=>({id:'p'+i,x:(i%4-1.5)*3.5,y:0,z:(Math.floor(i/4)-1.5)*3.5,species:'oak',scale:.65+i*.013,rotation:i*.2}));
  const packet=buildFoliageInstances(points,{lod:2,variants:2},9),group=instancesToGroup(T,packet);
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(45,1,.1,100),renderer=new T.WebGLRenderer({canvas:document.getElementById('canvas'),preserveDrawingBuffer:true,antialias:false});
  renderer.setSize(500,500);scene.background=new T.Color(0x243540);
  scene.add(new T.HemisphereLight(0xffffff,0x77775a,3));
  let dl=new T.DirectionalLight(0xffffff,2);dl.position.set(-3,6,4);scene.add(dl);
  cam.position.set(13,11,21);cam.lookAt(0,1,0);
  scene.add(group);renderer.render(scene,cam);
  const calls=renderer.info.render.calls,triangles=renderer.info.render.triangles,instanced=group.children.every(x=>x.isInstancedMesh);
  const image=renderer.domElement.toDataURL('image/png');
  const gl=renderer.getContext(),pixelsA=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,pixelsA);
  let error=gl.getError();let meshes=group.children.length,instanceCount=group.children.reduce((n,m)=>n+m.count,0);
  const bad={...packet,groups:[{...packet.groups[0],matrices:new Float32Array(15)}]};let invalid=false;try{instancesToGroup(T,bad)}catch{invalid=true;}
  const matsDisposed=new Set(),geoDisposed=new Set(),meshDisposed=new Set();
  for(const m of group.children){m.geometry.addEventListener('dispose',()=>geoDisposed.add(m.geometry.uuid));m.material.addEventListener('dispose',()=>matsDisposed.add(m.material.uuid));m.addEventListener('dispose',()=>meshDisposed.add(m.uuid));}
  disposeInstanceGroup(group);renderer.render(scene,cam);
  const baked=realizeFoliageInstances(packet,{maxTriangles:100000}),bakedGroup=geometryToGroup(T,baked);scene.add(bakedGroup);renderer.render(scene,cam);
  const pixelsB=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,pixelsB);error|=gl.getError();
  const different=pixelsA.reduce((n,v,i)=>n+Math.abs(v-pixelsB[i]),0)/pixelsA.length;
  // Exercise LOD and wind on a higher-quality independent packet.
 const highPacket=buildFoliageInstances(points.slice(0,4),{lod:0,variants:1},9),
   highGroup=instancesToGroup(T,highPacket);scene.remove(bakedGroup);scene.add(highGroup);
 cam.position.set(3,5,10);cam.lookAt(0,2,-5);
 updateInstancePreview(highGroup,cam,0,{lod:true,near:20,far:40});renderer.render(scene,cam);
 const highTriangles=highGroup.children.reduce((n,m)=>n+m.geometry.index.count/3*m.count,0);
 const highCount=highGroup.children.reduce((n,m)=>n+m.count,0);
 cam.position.set(45,38,75);cam.lookAt(0,2,-5);
 const farStats=updateInstancePreview(highGroup,cam,0,{lod:true,near:20,far:40});renderer.render(scene,cam);
 const farTriangles=highGroup.children.reduce((n,m)=>n+m.geometry.index.count/3*m.count,0),farCount=highGroup.children.reduce((n,m)=>n+m.count,0);
 // The last tier composites the actual source parts into camera-facing cards.
 cam.far=500;cam.updateProjectionMatrix();cam.position.set(140,25,200);cam.lookAt(0,2,-5);
 const billboardStats=updateInstancePreview(highGroup,cam,0,{lod:true,near:20,far:40,billboardDistance:100});
 renderer.render(scene,cam);
 const cards=highGroup.children.filter(o=>o.visible&&o.userData.pgBillboard);
 const cardCount=cards.reduce((n,m)=>n+m.count,0);
 const cardPixels=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,cardPixels);
 const cardVariance=cardPixels.reduce((sum,v,i)=>sum+Math.abs(v-cardPixels[i%4]),0);
 const cardMatrixBefore=cards[0]?Array.from(cards[0].instanceMatrix.array):[];
 cam.position.set(-180,25,180);cam.lookAt(0,2,-5);
 updateInstancePreview(highGroup,cam,0,{lod:true,near:20,far:40,billboardDistance:100});
 renderer.render(scene,cam);
 const cardMatrixAfter=cards[0]?Array.from(cards[0].instanceMatrix.array):[];
 const cardOrbit=cardMatrixBefore.some((v,i)=>v!==cardMatrixAfter[i]);
 const cardTexture=cards[0]?.material.map;
 const opaqueTexels=cardTexture?cardTexture.image.data.filter((v,i)=>i%4===3&&v>0).length:0;
 const transparentTexels=cardTexture?cardTexture.image.data.filter((v,i)=>i%4===3&&v===0).length:0;
 let cardTextureDisposed=false;cardTexture?.addEventListener('dispose',()=>cardTextureDisposed=true);

 cam.position.set(3,5,10);cam.lookAt(0,2,-5);
 updateInstancePreview(highGroup,cam,0,{wind:0,lod:false});renderer.render(scene,cam);
 const still=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,still);
 updateInstancePreview(highGroup,cam,1.1,{wind:1,lod:false});renderer.render(scene,cam);
 const blowing=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,blowing);
 const windDiff=still.reduce((n,v,i)=>n+Math.abs(v-blowing[i]),0)/still.length;
 updateInstancePreview(highGroup,cam,2,{wind:0,lod:false});renderer.render(scene,cam);
 const reset=new Uint8Array(500*500*4);gl.readPixels(0,0,500,500,gl.RGBA,gl.UNSIGNED_BYTE,reset);
 const resetDiff=still.reduce((n,v,i)=>n+Math.abs(v-reset[i]),0)/still.length;
 const restoredVisibleCards=highGroup.children.filter(o=>o.visible&&o.userData.pgBillboard).length;
 disposeInstanceGroup(highGroup);
 error|=gl.getError();
 const bytes=await new GLTFExporter().parseAsync(bakedGroup,{binary:true});const reopened=await new GLTFLoader().parseAsync(bytes,'');
  let glbTriangles=0;reopened.scene.traverse(m=>{if(m.isMesh)glbTriangles+=(m.geometry.index?.count??m.geometry.attributes.position.count)/3});
  const bakedTriangles=baked.parts.reduce((n,p)=>n+p.indices.length/3,0);
  disposePgGroup(bakedGroup);renderer.dispose();
  return {calls,triangles,instanced,meshCount:meshes,instanceCount,invalid,different,error,bakedTriangles,glbTriangles,glbBytes:bytes.byteLength,geoDisposed:geoDisposed.size,matsDisposed:matsDisposed.size,meshDisposed:meshDisposed.size,image,highTriangles,farTriangles,highCount,farCount,farStats,windDiff,resetDiff,billboardStats,cardCount,cardVariance,cardOrbit,opaqueTexels,transparentTexels,restoredVisibleCards,cardTextureDisposed};
 });
 assert.equal(report.instanced,true);assert.ok(report.calls>0&&report.calls<=report.meshCount);assert.ok(report.triangles>0);assert.equal(report.triangles,report.bakedTriangles);assert.equal(report.glbTriangles,report.bakedTriangles);assert.equal(report.invalid,true);assert.equal(report.error,0);assert.ok(report.different<.15,'preview and baked geometry differ heavily: '+report.different);
 assert.ok(report.billboardStats.billboardPlants===4);assert.equal(report.cardCount,4);assert.ok(report.cardVariance>0);assert.equal(report.cardOrbit,true);assert.ok(report.opaqueTexels>0&&report.transparentTexels>0);assert.equal(report.restoredVisibleCards,0);assert.equal(report.cardTextureDisposed,true);
 assert.ok(report.farTriangles<report.highTriangles*.5);assert.equal(report.farCount,report.highCount);assert.ok(report.windDiff>0.05);assert.ok(report.resetDiff<.001);
 assert.equal(report.meshDisposed,report.meshCount);assert.ok(report.geoDisposed>0&&report.matsDisposed>0);
 if(process.argv[2])await writeFile(process.argv[2],Buffer.from(report.image.split(',')[1],'base64'));delete report.image;
 assert.deepEqual(errors,[]);console.log(JSON.stringify(report,null,2));
}finally{await browser.close();server.close();}
