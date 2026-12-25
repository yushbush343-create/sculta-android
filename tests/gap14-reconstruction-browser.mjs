// Mobile-size Chromium, real worker HTTP proxy, upload/preview/editor insert/undo/redo/export.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve,extname,join} from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.env.GAP14_QA_DIR??'/tmp/g14/reconstruction-bench';
const tmp=await mkdtemp(join(tmpdir(),'gap14-reconstruction-browser-'));
const token='qa-fixture-'+'z'.repeat(32);
await mkdir(out,{recursive:true});
// Generate known 32px orthographic source PNGs in-code through Python fixture module.
const fixtureGenerator=spawn('python',['-c',`
import sys; sys.path.insert(0,'tests'); import importlib
m=importlib.import_module('gap14-reconstruction-http')
from pathlib import Path
import io,numpy as np
from PIL import Image
p=Path(sys.argv[1])
for i,(d,raw) in enumerate(m.masks(m.fixtures()['arch']).items()):
 x0,y0=10+i*3,14+i; x1,y1=x0+64,y0+64
 data=np.zeros((108,112,4),np.uint8)
 data[y0:y1,x0:x1]=np.array(Image.open(io.BytesIO(raw)).resize((64,64),Image.Resampling.NEAREST))
 for (x,y),clr in zip([(x0,y0),(x1,y0),(x0,y1),(x1,y1)],[(255,0,255),(0,255,255),(255,255,0),(0,255,0)]):
  data[y-2:y+3,x-2:x+3]=[*clr,255]
 Image.fromarray(data).save(p/(d+'.png'))
`,tmp],{stdio:'inherit'});
await new Promise((resolve,reject)=>fixtureGenerator.on('exit',code=>code?reject(Error('Fixture generation failed')):resolve()));
// Bind a true worker to an ephemeral port and communicate only over its HTTP API.
const child=spawn('python',['-u','-c',`import sys;sys.path.insert(0,'ai-worker');from server import Worker,make_server; from providers.reconstruction_visual_hull import PROVIDERS;w=Worker(sys.argv[1],sys.argv[2],PROVIDERS);s=make_server(w,'127.0.0.1',0);print(s.server_port,flush=True);s.serve_forever()`,join(tmp,'worker'),token],{stdio:['ignore','pipe','inherit']});
const port=await new Promise((resolve,reject)=>{let s='';child.stdout.on('data',b=>{s+=b;if(s.includes('\n'))resolve(Number(s.split('\n')[0]));});child.on('exit',code=>reject(Error('Worker exited '+code)));});
assert.ok(Number.isInteger(port)&&port>0);
const server=createServer(async(req,res)=>{try{
 if(req.url.startsWith('/ai-worker/')){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const headers={};for(const k of ['authorization','content-type','content-range','range'])if(req.headers[k])headers[k]=req.headers[k];
  const result=await fetch('http://127.0.0.1:'+port+req.url.slice('/ai-worker'.length),{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
  const body=Buffer.from(await result.arrayBuffer());
  for(const k of ['content-type','content-range','x-received-bytes','x-upload-complete','accept-ranges'])if(result.headers.has(k))res.setHeader(k,result.headers.get(k));
  res.writeHead(result.status);res.end(body);return;
 }
 const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));
 if(!path.startsWith(root+'/'))throw Error('path');
 const b=await readFile(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(b);
}catch(e){res.writeHead(500).end(String(e));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 await page.evaluate(token=>window.__gap14.jobs.configure({url:'/ai-worker',token}),token);
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap();
 const inputs=c.locator('input[type=file]');
 await inputs.nth(0).setInputFiles(join(tmp,'front.png'));await inputs.nth(2).setInputFiles(join(tmp,'right.png'));
 await c.getByLabel('Width X').fill('2');await c.getByLabel('Height Y').fill('2');await c.getByLabel('Depth Z').fill('2');
 await c.getByLabel('Register from four colored frame markers').check();
 await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Silhouette agreement:')),{},{timeout:120000});
 const report=await c.locator('[role=status]').textContent();console.log('REPORT',report);assert.match(report,/Hull edge audit:/);
 assert.match(report,/front 100%/);assert.match(report,/front 0.00px marker residual/);assert.match(report,/right 100%/);assert.match(report,/not recovered hidden geometry/);
 const canvas=c.locator('canvas');const png=await canvas.evaluate(e=>e.toDataURL('image/png'));await writeFile(join(out,'reconstruction-preview.png'),Buffer.from(png.split(',')[1],'base64'));
 const confidenceToggle=c.getByLabel('Show observed-surface map');await confidenceToggle.check({force:true,timeout:60000});
 const heat=await canvas.evaluate(e=>e.toDataURL('image/png'));assert.notEqual(heat,png);await writeFile(join(out,'reconstruction-confidence.png'),Buffer.from(heat.split(',')[1],'base64'));
 await confidenceToggle.uncheck({force:true,timeout:60000});
 const initial=await page.evaluate(()=>window.__gap14.view().modelRoot.children.length);
 await c.getByRole('button',{name:'Insert editable mesh'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.__gap14.view().selectedObject?.name.startsWith('Visual hull'),{},{timeout:30000});
 const inserted=await page.evaluate(()=>{const v=window.__gap14.view(),m=v.selectedObject;return {id:m.uuid,name:m.name,verts:m.geometry.attributes.position.count,triangles:m.geometry.index.count/3,colors:m.geometry.attributes.color.count,children:v.modelRoot.children.length,provenance:m.userData.scultaProvenance};});
 assert.ok(inserted.triangles>100);assert.equal(inserted.verts,inserted.colors);assert.equal(inserted.children,initial+1);assert.equal(inserted.provenance.provider,'local-visual-hull');
 await page.locator('#undo-button').tap({force:true,timeout:60000});
 assert.equal(await page.evaluate(()=>!!window.__gap14.view().modelRoot.getObjectByName('Visual hull')),false);
 await page.locator('#redo-button').tap({force:true,timeout:60000});
 assert.equal(await page.evaluate(()=>!!window.__gap14.view().modelRoot.getObjectByName('Visual hull')),true);
 // Exercise native color atlas on the reconstructed object, with exact triangle positions.
 // Exact quad pairing from the default planar cube is separately verified with a
 // clean indexed fixture, because stair-step reconstructed surfaces can have
 // intentional disconnected vertex fans and should explicitly reject pairing.
 const quad=await page.evaluate(async()=>{const T=await import('/vendor/three/build/three.module.js'),v=window.__gap14.view();
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));g.setIndex([0,1,2,0,2,3]);
 const m=new T.Mesh(g,new T.MeshStandardMaterial());m.name='QA Quad Source';window.__gap14.insertMesh(m);
 const {tools}=await import('/js/ai-reconstruct.mjs'),r=await tools.find(t=>t.name==='ai_reconstruct_quad_copy').run(window.__gap14,{},()=>{});
 const p=v.modelRoot.getObjectByProperty('uuid',r.uuid);return {...r,copyTag:p.userData.scultaQuadPanels,sourceCount:m.geometry.index.count,copyCount:p.geometry.index.count};});
 assert.equal(quad.quadPanels,1);assert.equal(quad.copyTag,true);assert.equal(quad.sourceCount,quad.copyCount);
 console.log('QUAD',JSON.stringify(quad));
 const uvBefore=await page.evaluate(()=>{const v=window.__gap14.view(); const m=v.modelRoot.getObjectByName('Visual hull');v.selectObject(m.uuid);return {triangles:m.geometry.index.count/3,positions:[...m.geometry.attributes.position.array]};});
 await c.getByRole('button',{name:'Bake selected colors to UV atlas'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.__gap14.view().selectedObject?.material?.map?.name==='Atlas',{},{timeout:120000});
 const uvProof=await page.evaluate(async()=>{const v=window.__gap14.view(),m=v.selectedObject,g=m.geometry,uv=g.attributes.uv,p=g.attributes.position;
 const {overlaps}=await import('/js/uv.mjs');const packed=[];for(let i=0;i<g.index.count;i++){let j=g.index.getX(i);packed.push(uv.getX(j),uv.getY(j));}
 const image=m.material.map.image,rgba=image.getContext('2d').getImageData(0,0,image.width,image.height).data;
 return {uvCount:uv.count,triangleCount:g.index.count/3,coverage:rgba.filter((x,i)=>i%4===3&&x>0).length/(image.width*image.height),hasOverlap:overlaps(Float32Array.from(packed)),textureWidth:image.width,vertices:[...p.array],report:[...document.querySelectorAll('#gap14-root pre')].find(e=>e.textContent.includes('"islands"'))?.textContent};});
 assert.equal(uvProof.triangleCount,uvBefore.triangles);assert.equal(uvProof.textureWidth,512);assert.ok(uvProof.uvCount>=inserted.verts);assert.ok(uvProof.coverage>0);assert.equal(uvProof.hasOverlap,0);
 // UV splits must not introduce displaced points.
 const old=new Set();for(let i=0;i<uvBefore.positions.length;i+=3)old.add(uvBefore.positions.slice(i,i+3).join(','));
 for(let i=0;i<uvProof.vertices.length;i+=3)assert.ok(old.has(uvProof.vertices.slice(i,i+3).join(',')));
 delete uvProof.vertices;console.log('UV',JSON.stringify(uvProof));
 await page.locator('#export-format').selectOption('glb');await page.locator('#export-button').tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'),{},{timeout:120000});
 const raw=Buffer.from(await page.evaluate(()=>window.lastExport.data),'base64');
 await writeFile(join(out,'reconstruction-editor.glb'),raw);
 const doc=JSON.parse(raw.subarray(20,20+raw.readUInt32LE(12)).toString());
 assert.ok(doc.nodes.some(n=>n.name==='Visual hull'));
 await page.screenshot({path:join(out,'reconstruction-editor.png'),timeout:90000});
 assert.deepEqual(errors,[]);
 console.log('PASS',JSON.stringify({inserted,glbBytes:raw.length,report}));
}finally{await browser.close();server.close();child.kill();await rm(tmp,{recursive:true,force:true});}
