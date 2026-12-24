// Render real generated Three geometry (not concepts) in headless Chromium.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><title>Sculta benchmark gallery</title><style>*{box-sizing:border-box}body{margin:0;background:#111924;color:#e1ebe9;font-family:Arial}h1{margin:18px 20px 4px;font-size:25px}p{margin:0 20px 16px;color:#8fa7ac}main{display:grid;grid-template-columns:repeat(6,175px);gap:8px;margin:20px}article{background:#1b2934;padding:7px;border-radius:6px}img{width:161px;height:161px;display:block}small{color:#90aab0}h2{font-size:13px;line-height:18px;margin:4px 0 1px;height:36px}</style><h1>SCULTA · GAP 12 EDITABLE BENCHMARKS</h1><p>Original geometry and bundled CC0 character assets · actual WebGL renders · selected animation poses · effects column shows recipe target props</p><main></main>');return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type',({'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:1120,height:2340}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 const result=await page.evaluate(async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {benchmarkAssets,materializeBenchmark}=await import('/js/asset-library-benchmarks.mjs');
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(256,256,false);renderer.setPixelRatio(1);
  renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;
  const main=document.querySelector('main'),reports=[];
  for(let row=0;row<10;row++)for(const category of ['character','animation','prop','environment','procedural','effects']){
   const descriptor=benchmarkAssets.filter(a=>a.category===category)[row],v=await materializeBenchmark(descriptor.id),scene=new T.Scene();scene.background=new T.Color(0x233443);scene.add(v.root);
   if(v.clips.length){const mx=new T.AnimationMixer(v.root),clip=v.clips[0];mx.clipAction(clip).play();mx.setTime(clip.duration*.35);}
   v.root.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(v.root),center=bounds.getCenter(new T.Vector3()),sz=bounds.getSize(new T.Vector3()),radius=sz.length()/2||1;
   const light=new T.DirectionalLight(0xfff1d7,3);light.position.copy(center).add(new T.Vector3(2,3,5).multiplyScalar(radius));scene.add(light,new T.HemisphereLight(0xe7f6ff,0x73685d,2.5));
   const rim=new T.DirectionalLight(0xb1d4ff,1.5);rim.position.copy(center).add(new T.Vector3(-2,1,-3).multiplyScalar(radius));scene.add(rim);
   const scale=category==='environment'||category==='procedural'?radius*1.15:radius*1.12,camera=new T.OrthographicCamera(-scale,scale,scale,-scale,.001,radius*20+100);
   camera.position.copy(center).add(new T.Vector3(category==='character'||category==='animation'?.55:.78,category==='character'||category==='animation'?.18:.67,1.1).normalize().multiplyScalar(radius*4+1));camera.lookAt(center);
   renderer.render(scene,camera);const image=renderer.domElement.toDataURL('image/png'),pixels=new Uint8Array(256*256*4),gl=renderer.getContext();gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   let differing=0;for(let i=0;i<pixels.length;i+=4)if(Math.abs(pixels[i]-pixels[0])+Math.abs(pixels[i+1]-pixels[1])+Math.abs(pixels[i+2]-pixels[2])>10)differing++;
   if(differing<100)throw Error('Blank benchmark '+descriptor.id+': '+differing);
   if(gl.getError())throw Error('WebGL failure '+descriptor.id);
   const article=document.createElement('article'),img=document.createElement('img'),title=document.createElement('h2'),tag=document.createElement('small');img.src=image;title.textContent=descriptor.name;tag.textContent=category.toUpperCase();article.append(img,title,tag);main.append(article);
   reports.push({id:descriptor.id,nonBackgroundPixels:differing,triangles:renderer.info.render.triangles,clips:v.clips.length});
   v.root.traverse(o=>{o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m?.dispose();});
  }
  renderer.dispose();return reports;
 });
 assert.equal(result.length,60);assert.deepEqual(errors,[]);assert.ok(result.every(r=>r.nonBackgroundPixels>100&&r.triangles>0));
 await page.screenshot({path:process.argv[2]??'/tmp/g12/benchmark-gallery.png',fullPage:true});console.log(JSON.stringify({renders:result.length,minPixels:Math.min(...result.map(r=>r.nonBackgroundPixels)),maxTriangles:Math.max(...result.map(r=>r.triangles)),animated:result.filter(r=>r.clips).length,rows:result}));
}finally{await browser.close();server.close();}
