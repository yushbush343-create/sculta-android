import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.argv[2]??'/tmp/g11/gallery';
await mkdir(out,{recursive:true});
const pageHTML=`<!doctype html><style>html,body{margin:0;background:#17212b}canvas{display:block}</style><script type="module">
import * as THREE from '/vendor/three/build/three.module.js';import {geometryToGroup,disposePgGroup} from '/js/pg-host.mjs';
import {instancesToGroup,disposeInstanceGroup} from '/js/pg-instance-preview.mjs';import {presets} from '/js/pg-presets.mjs';import {evaluateInWorker} from '/js/pg-worker-client.mjs';
const r=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(720,560);r.setPixelRatio(1);r.outputColorSpace=THREE.SRGBColorSpace;document.body.append(r.domElement);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x19262d);const cam=new THREE.PerspectiveCamera(37,720/560,.01,10000);
scene.add(new THREE.HemisphereLight(0xdbe6ff,0x62503a,2.2));const key=new THREE.DirectionalLight(0xffe2c0,2.8);key.position.set(3,6,4);scene.add(key);
let group=null;window.presetNames=presets.map(p=>p.name);window.renderPreset=async index=>{const p=presets[index];if(group){if(group.userData.scultaProcedural?.instancePreview)disposeInstanceGroup(group);else disposePgGroup(group);}
 const start=performance.now(),result=await evaluateInWorker(p.graph,{quality:'high'});const ms=performance.now()-start;
 group=result.groups?instancesToGroup(THREE,result):geometryToGroup(THREE,result);scene.add(group);
 const b=new THREE.Box3().setFromObject(group),s=b.getBoundingSphere(new THREE.Sphere()),radius=Math.max(.01,s.radius);
 cam.position.copy(s.center).add(new THREE.Vector3(1,.82,1).normalize().multiplyScalar(radius/Math.sin(37*Math.PI/360)*1.23));cam.near=radius/1500;cam.far=radius*50;cam.updateProjectionMatrix();cam.lookAt(s.center);
 r.render(scene,cam);return{ms,draw:r.info.render.triangles,calls:r.info.render.calls,gl:r.getContext().getError()};};
</script>`;
const server=createServer(async(req,res)=>{try{if(req.url==='/gallery'){res.setHeader('Content-Type','text/html');res.end(pageHTML);return;}const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!path.startsWith(root+'/'))throw Error('path');res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'})[extname(path)]??'application/octet-stream');res.end(await readFile(path));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{const page=await browser.newPage({viewport:{width:720,height:560}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/gallery');await page.waitForFunction(()=>window.renderPreset);
 const names=await page.evaluate(()=>presetNames),results=[];
 for(let i=0;i<names.length;i++){const result=await page.evaluate(i=>renderPreset(i),i);assert.equal(result.gl,0,names[i]);assert.ok(result.draw>0,names[i]);console.log(names[i],result);results.push({name:names[i],...result});await page.locator('canvas').screenshot({path:out+'/'+String(i+1).padStart(2,'0')+'-'+names[i].replace(/[^a-z0-9]+/gi,'-')+'.png'});}
 assert.deepEqual(errors,[]);await writeFile(out+'/metrics.json',JSON.stringify(results,null,2));
}finally{await browser.close();server.close();}
