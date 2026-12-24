// Standalone, reproducible benchmark with actual Sculta generator meshes, GLB
// exports and WebGL rendering (not generated concept art). Editor mutation is
// tested separately in gap14-character-browser.mjs.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=resolve('app/src/main/assets'),require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#20252b"><canvas width="960" height="960"></canvas></body></html>`;
const server=createServer(async(req,res)=>{if(req.url==='/benchmark'){res.setHeader('Content-Type','text/html');res.end(html);return;}try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error();const data=await readFile(p);res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'})[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const output=process.env.GAP14_QA_DIR??'/tmp/g14/character-qa';await mkdir(output,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:960,height:960}});page.on('pageerror',e=>console.error('PAGE ERROR',e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/benchmark');
 await page.evaluate(async()=>{window.T=await import('/vendor/three/build/three.module.js');window.AI=await import('/js/ai-character.mjs');window.Exporter=(await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js')).GLTFExporter;window.fbx=(await import('/js/binary-fbx.mjs')).binaryFbx;});
 const configs=[
  {type:'human',preset:'Investigator',seed:1,controls:JSON.stringify({surface:'512',rig:'light',detail:'light'}),motion:'walk'},
  {type:'human',preset:'Night nurse',seed:2,controls:JSON.stringify({surface:'512',rig:'light',detail:'light',swing:0}),motion:'wave'},
  {type:'creature',preset:'Hound',seed:3,controls:JSON.stringify({detail:'mobile'}),pose:'Walk'},
  {type:'creature',preset:'Spider',seed:4,controls:JSON.stringify({detail:'mobile'}),pose:'Run'}
 ];
 const stats=[];
 for(const cfg of configs){
  const result=await page.evaluate(async cfg=>{
   const T=window.T,begin=performance.now(),draft=AI.characterRecipe(cfg),made=await AI.buildAiCharacter(draft),{root,clips}=made;
   const elapsed=performance.now()-begin,renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
   renderer.setSize(960,960,false);renderer.setClearColor('#393f46');renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.25;
   const scene=new T.Scene();scene.add(new T.HemisphereLight(0xdceeff,0x5b5650,2.3),root);
   for(const [xyz,color,intensity] of [[[3,5,4],0xffe9d7,4], [[-4,2,1],0xb4d7ff,2.1], [[2,5,-4],0xffffff,3]]){const light=new T.DirectionalLight(color,intensity);light.position.fromArray(xyz);scene.add(light);}
   root.updateMatrixWorld(true);
   const mixer=new T.AnimationMixer(root),clip=clips.find(c=>c.name===cfg.pose)??clips[0],action=mixer.clipAction(clip).play();action.clampWhenFinished=true;
   mixer.setTime(clip.duration*.35);root.updateMatrixWorld(true);
   const box=new T.Box3().setFromObject(root,true),center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3()),d=Math.max(...size.toArray())*2.1;
   const camera=new T.PerspectiveCamera(37,1,.01,100);camera.position.copy(center).add(new T.Vector3(.49,.16,1).normalize().multiplyScalar(d));camera.lookAt(center);
   let meshCount=0,triangles=0,vertices=0,invalid=0,maxWeightError=0;root.traverse(m=>{if(!m.isMesh)return;meshCount++;triangles+=(m.geometry.index?.count??m.geometry.attributes.position.count)/3;vertices+=m.geometry.attributes.position.count;invalid+=Array.from(m.geometry.attributes.position.array).filter(x=>!Number.isFinite(x)).length;if(m.isSkinnedMesh){const a=m.geometry.attributes.skinWeight;for(let i=0;i<a.count;i++)maxWeightError=Math.max(maxWeightError,Math.abs(a.getX(i)+a.getY(i)+a.getZ(i)+a.getW(i)-1));}});
   mixer.setTime(clip.duration*.35);renderer.render(scene,camera);
   const screenshot=renderer.domElement.toDataURL('image/png').split(',')[1];
   mixer.stopAllAction();root.updateMatrixWorld(true);
   const glb=new Uint8Array(await new window.Exporter().parseAsync(root,{binary:true,animations:clips}));
   const pack=bytes=>{let chunks=[];for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));return btoa(chunks.join(''));};const data=pack(glb),fbx=pack(new Uint8Array(window.fbx(root,clips,{axis:'Y'})));
   renderer.dispose();return {screenshot,data,fbx,draft,elapsed,meshCount,triangles,vertices,invalid,maxWeightError,bones:root.getObjectByName('Body').skeleton.bones.length,clip:clip.name,duration:clip.duration,tracks:clip.tracks.length};
  },cfg);assert.equal(result.invalid,0);assert.ok(result.maxWeightError<1e-5);assert.ok(result.triangles>1000&&result.tracks>0&&result.bones>10);
  const stem=cfg.preset.toLowerCase().replaceAll(' ','-');await writeFile(output+'/'+stem+'.png',Buffer.from(result.screenshot,'base64'));await writeFile(output+'/'+stem+'.glb',Buffer.from(result.data,'base64'));await writeFile(output+'/'+stem+'.fbx',Buffer.from(result.fbx,'base64'));delete result.screenshot;delete result.data;delete result.fbx;stats.push(result);console.log(stem,JSON.stringify(result));
 }
 await writeFile(output+'/benchmarks.json',JSON.stringify(stats,null,2));console.log('PASS 4 animated character benchmarks.');
}finally{await browser.close();server.close();}
