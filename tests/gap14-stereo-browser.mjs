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
const root=resolve('app/src/main/assets'),out=process.env.GAP14_QA_DIR??'/tmp/g14/stereo-bench';
const tmp=await mkdtemp(join(tmpdir(),'gap14-reconstruction-browser-'));
const token='qa-fixture-'+'z'.repeat(32);
await mkdir(out,{recursive:true});
// Synthetic depth-known, rectified left/right observations.
const fixtureGenerator=spawn('python',['-c',`
import sys;sys.path.insert(0,'tests');import importlib
from pathlib import Path
m=importlib.import_module('gap14-stereo');t=m.StereoTest();t.setUp()
from PIL import Image
import numpy as np
for key,path in t.files.items():Path(sys.argv[1],key+'.png').write_bytes(path.read_bytes())
another=np.zeros_like(t.left)
for rows,d in [(slice(0,32),9),(slice(32,64),18)]:another[rows,:-d]=t.left[rows,d:]
Image.fromarray(another).save(Path(sys.argv[1],'r2.png'))
displaced=np.zeros_like(t.right);displaced[3:]=t.right[:-3]
Image.fromarray(displaced).save(Path(sys.argv[1],'shifted.png'))
source=np.pad(np.random.default_rng(10).integers(20,245,(64,96,3),dtype=np.uint8),((0,0),(0,20),(0,0)),mode="wrap")
for k,o in [('g0',0),('g1',6),('g2',6),('g3',12)]:Image.fromarray(source[:,o:o+96]).save(Path(sys.argv[1],k+'.png'))
import json
depthmod=importlib.import_module('gap14-tsdf-closed');depthViews=[]
for i,(depth,valid,_,_,k,r,tr) in enumerate(depthmod.camera_samples(8,diagonal=True)):
 key='d'+str(i);Image.fromarray(np.where(valid,np.rint(depth/.0001),0).astype(np.uint16)).save(Path(sys.argv[1],key+'.png'))
 depthViews.append({'depthFile':key,'depthScale':.0001,**dict(zip(('fx','fy','cx','cy'),k)),'cameraToWorld':{'rotation':r.ravel().tolist(),'translation':tr.tolist()}})
Path(sys.argv[1],'depthViews.json').write_text(json.dumps(depthViews))
t.tearDown()
`,tmp],{stdio:'inherit'});
await new Promise((resolve,reject)=>fixtureGenerator.on('exit',code=>code?reject(Error('Fixture generation failed')):resolve()));
// Bind a true worker to an ephemeral port and communicate only over its HTTP API.
const child=spawn('python',['-u','-c',`import sys;sys.path.insert(0,'ai-worker');from server import Worker,make_server; from providers.reconstruction_stereo import PROVIDERS;w=Worker(sys.argv[1],sys.argv[2],PROVIDERS);s=make_server(w,'127.0.0.1',0);print(s.server_port,flush=True);s.serve_forever()`,join(tmp,'worker'),token],{stdio:['ignore','pipe','inherit']});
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
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.stack);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 await page.evaluate(token=>window.__gap14.jobs.configure({url:'/ai-worker',token}),token);
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap();
 const inputs=c.locator('input[type=file]');
 await inputs.nth(0).setInputFiles(join(tmp,'l.png'));await inputs.nth(1).setInputFiles(join(tmp,'shifted.png'));await inputs.nth(2).setInputFiles(join(tmp,'r2.png'));
 await c.getByRole('button',{name:'Refresh available providers'}).tap();
 await c.getByLabel('Reconstruction provider').selectOption('local-calibrated-stereo');
 await c.getByLabel('maxDisparity',{exact:true}).fill('24');
 await c.getByLabel('minDisparity',{exact:true}).fill('2');
 await c.getByLabel('Estimate residual vertical offset').check();await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Consistent stereo matches:')),{},{timeout:120000});
 const report=await c.locator('[role=status]').textContent();assert.match(report,/1.000 – 2.000/);assert.match(report,/offset: 3px/);assert.match(report,/Fused 3 cameras/);
 const canvas=c.locator('canvas');const png=await canvas.evaluate(e=>e.toDataURL('image/png'));await writeFile(join(out,'stereo-preview.png'),Buffer.from(png.split(',')[1],'base64'));
 await c.getByRole('button',{name:'Insert editable mesh'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.__gap14.view().selectedObject?.name==='Calibrated stereo surface',{},{timeout:30000});
 const inserted=await page.evaluate(()=>{const m=window.__gap14.view().selectedObject;return {name:m.name,vertices:m.geometry.attributes.position.count,triangles:m.geometry.index.count/3,colors:m.geometry.attributes.color.count,provenance:m.userData.scultaProvenance};});
 assert.ok(inserted.triangles>8500);assert.ok(inserted.vertices<96*64);assert.equal(inserted.colors,inserted.vertices);assert.equal(inserted.provenance.provider,'local-calibrated-stereo');
 await page.locator('#undo-button').tap({force:true,timeout:60000});assert.equal(await page.evaluate(()=>!!window.__gap14.view().modelRoot.getObjectByName('Calibrated stereo surface')),false);
 await page.locator('#redo-button').tap({force:true,timeout:60000});assert.equal(await page.evaluate(()=>!!window.__gap14.view().modelRoot.getObjectByName('Calibrated stereo surface')),true);
 await page.locator('#export-format').selectOption('glb');await page.locator('#export-button').tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'),{},{timeout:120000});
 const raw=Buffer.from(await page.evaluate(()=>window.lastExport.data),'base64');
 await writeFile(join(out,'stereo-editor.glb'),raw);
 assert.ok(JSON.parse(raw.subarray(20,20+raw.readUInt32LE(12)).toString()).nodes.some(n=>n.name==='Calibrated stereo surface'));
 await page.screenshot({path:join(out,'stereo-editor.png'),timeout:90000});assert.deepEqual(errors,[]);
 console.log('PASS',JSON.stringify({inserted,glbBytes:raw.length,report}));
 // Submit via real typed automation handler; load and apply via editor panel.
 const groupFiles={};for(const name of ['g0','g1','g2','g3'])groupFiles[name]=[...await readFile(join(tmp,name+'.png'))];
 const groupJob=await page.evaluate(async refs=>{
   const host=window.__gap14,files={};
   for(const [key,bytes] of Object.entries(refs))files[key]=await host.jobs.upload(Uint8Array.from(bytes),{consent:true});
   const {tools}=await import('/js/ai-reconstruct.mjs');
   const stereo={fx:120,fy:120,cx:48,cy:32,baseline:.1,minDisparity:2,maxDisparity:18};
   const rotation=[1,0,0,0,1,0,0,0,1];
   const groups=[{stereo:{...stereo,left:'g0',right:'g1'},cameraToWorld:{rotation,translation:[0,0,0]}},{stereo:{...stereo,left:'g2',right:'g3'},cameraToWorld:{rotation,translation:[.1,0,0]}}];
   const r=await tools.find(t=>t.name==='ai_stereo_submit').run(host,{groups:JSON.stringify(groups),voxelSize:.01,files:JSON.stringify(files),idempotencyKey:'group-fusion-browser',consent:true},()=>{});
   return host.jobs.wait(r.id);
 },groupFiles);
 assert.equal(groupJob.state,'succeeded');assert.ok(groupJob.manifest.metrics.mergedVertices>3000);
 await c.getByLabel('Previous job').fill(groupJob.id);
 await c.getByRole('button',{name:'Load existing result'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Calibrated group fusion:')),{},{timeout:120000});
 await c.getByRole('button',{name:'Insert editable mesh'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.__gap14.view().selectedObject?.name==='Calibrated stereo group fusion',{},{timeout:30000});
 const fusion=await page.evaluate(()=>{const m=window.__gap14.view().selectedObject;return {vertices:m.geometry.attributes.position.count,triangles:m.geometry.index.count/3};});
 assert.equal(fusion.vertices,groupJob.manifest.metrics.vertices);assert.equal(fusion.triangles,groupJob.manifest.metrics.triangles);
 await page.screenshot({path:join(out,'stereo-group-fusion.png'),timeout:90000});
 assert.deepEqual(errors,[]);
 console.log('GROUP FUSION PASS',JSON.stringify({fusion,metrics:groupJob.manifest.metrics}));
 const volumeJob=await page.evaluate(async refs=>{
   const host=window.__gap14,files={};
   for(const [key,bytes] of Object.entries(refs))files[key]=await host.jobs.upload(Uint8Array.from(bytes),{consent:true});
   const {tools}=await import('/js/ai-reconstruct.mjs');
   const stereo={fx:120,fy:120,cx:48,cy:32,baseline:.1,minDisparity:2,maxDisparity:18};
   const rotation=[1,0,0,0,1,0,0,0,1];
   const groups=[{stereo:{...stereo,left:'g0',right:'g1'},cameraToWorld:{rotation,translation:[0,0,0]}},{stereo:{...stereo,left:'g2',right:'g3'},cameraToWorld:{rotation,translation:[.1,0,0]}}];
   const r=await tools.find(t=>t.name==='ai_stereo_submit').run(host,{groups:JSON.stringify(groups),volume:JSON.stringify({min:[-.65,-.4,-2.2],max:[.65,.4,-1.8],resolution:32,truncation:.08}),files:JSON.stringify(files),idempotencyKey:'volume-fusion-browser',consent:true},()=>{});
   return host.jobs.wait(r.id);
 },groupFiles);
 assert.equal(volumeJob.state,'succeeded');assert.equal(volumeJob.manifest.metrics.nonManifoldEdges,0);assert.ok(volumeJob.manifest.metrics.boundaryEdges>0);
 await c.getByLabel('Previous job').fill(volumeJob.id);
 await c.getByRole('button',{name:'Load existing result'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Observed TSDF:')),{},{timeout:120000});
 await c.getByRole('button',{name:'Insert editable mesh'}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>window.__gap14.view().selectedObject?.name==='Calibrated observed TSDF surface',{},{timeout:30000});
 const volumeFusion=await page.evaluate(()=>{const m=window.__gap14.view().selectedObject;return {vertices:m.geometry.attributes.position.count,triangles:m.geometry.index.count/3};});
 assert.equal(volumeFusion.vertices,volumeJob.manifest.metrics.vertices);assert.equal(volumeFusion.triangles,volumeJob.manifest.metrics.triangles);
 await page.screenshot({path:join(out,'stereo-tsdf.png'),timeout:90000});
 assert.deepEqual(errors,[]);
 console.log('TSDF FUSION PASS',JSON.stringify({fusion:volumeFusion,metrics:volumeJob.manifest.metrics}));
 // Same volume request through human-facing controls, including explicit world bounds.
 await inputs.nth(0).setInputFiles(join(tmp,'g0.png'));await inputs.nth(1).setInputFiles(join(tmp,'g1.png'));
 await inputs.nth(2).setInputFiles(join(tmp,'g2.png'));await inputs.nth(3).setInputFiles(join(tmp,'g3.png'));
 await c.getByLabel('Fuse two calibrated stereo groups as observed TSDF').check();
 await c.getByLabel('Volume minimum X').fill('-.65');await c.getByLabel('Volume maximum X').fill('.65');
 await c.getByLabel('Volume minimum Y').fill('-.4');await c.getByLabel('Volume maximum Y').fill('.4');
 await c.getByLabel('Volume minimum Z').fill('-2.2');await c.getByLabel('Volume maximum Z').fill('-1.8');
 await c.getByLabel('Volume grid resolution').fill('32');await c.getByLabel('Volume truncation').fill('.08');
 await c.getByLabel('Group 2 matching 3D or image-pixel landmarks JSON (optional)').fill(JSON.stringify({cameraPoints:[[0,0,-2],[.3,0,-2],[0,.3,-2],[0,0,-1.7],[.2,.2,-2]],worldPoints:[[.1,0,-2],[.4,0,-2],[.1,.3,-2],[.1,0,-1.7],[.8,.2,-2]],threshold:.005}));
 await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Observed TSDF:')),{},{timeout:120000});
 const formReport=await c.locator('[role=status]').textContent();
 assert.match(formReport,/38% observed grid/);assert.match(formReport,/248 boundary edges/);assert.match(formReport,/4\/5 inliers, RMS 0.00000/);
 await page.screenshot({path:join(out,'stereo-tsdf-panel.png'),timeout:90000});
 assert.deepEqual(errors,[]);console.log('TSDF FORM PASS',formReport);
 // Image-pixel correspondences to measured world points estimate the same pose.
 const cameraPoints=[[-.32,-.21,-2.4],[.32,-.21,-2.4],[-.32,.21,-2.4],[.32,.21,-2.4],[-.23,-.17,-1.6],[.23,-.17,-1.6],[-.23,.17,-1.6],[.23,.17,-1.6],[.12,.04,-2.1],[-.14,-.05,-1.9]];
 const worldPoints=cameraPoints.map(([x,y,z])=>[x+.1,y,z]);
 const imagePoints=cameraPoints.map(([x,y,z])=>[120*x/-z+48,32-120*y/-z]);
 imagePoints[3]=[imagePoints[3][0]+20,imagePoints[3][1]-15];
 await c.getByLabel('Group 2 matching 3D or image-pixel landmarks JSON (optional)').fill(JSON.stringify({imagePoints,worldPoints,threshold:.5}));
 await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('9/10 inliers')),{},{timeout:120000});
 const pixelReport=await c.locator('[role=status]').textContent();assert.match(pixelReport,/9\/10 inliers, RMS 0.00000 px/);
 assert.match(pixelReport,/248 boundary edges/);
 await page.screenshot({path:join(out,'stereo-pnp-panel.png'),timeout:90000});
 assert.deepEqual(errors,[]);console.log('PNP FORM PASS',pixelReport);
 const referencePoints=[];for(const y of [12,24,38,50])for(const x of [15,35,55,75])referencePoints.push([x,y]);
 const anchorWorld=referencePoints.map(([x,y],j)=>{const z=1.75+.12*(j%3);return [(x-48)*z/120+.1,(32-y)*z/120,-z];});
 // Use the actual group 1 right camera as anchor reference (same pose as group 2 left in fixture), not a prefilled target match.
 await c.getByLabel('Group 2 matching 3D or image-pixel landmarks JSON (optional)').fill(JSON.stringify({referenceFile:'back',referencePoints,worldPoints:anchorWorld,radius:6,threshold:.5}));
 await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('16/16 anchored matches')),{},{timeout:120000});
 const anchorReport=await c.locator('[role=status]').textContent();assert.match(anchorReport,/16\/16 inliers, RMS 0.00000 px/);
 await page.screenshot({path:join(out,'stereo-anchored-panel.png'),timeout:90000});
 assert.deepEqual(errors,[]);console.log('ANCHOR FORM PASS',anchorReport);
 // Infer group-2 intrinsics from noncoplanar metric calibration target pixel pairs.
 const targetCam=[];for(let j=0;j<20;j++)targetCam.push([-.3+.15*(j%5),-.2+.13*(Math.floor(j/5)%4),-1.7-.2*(j%3)]);
 const targetWorld=targetCam.map(([x,y,z])=>[x+.1,y,z]);const targetPixels=targetCam.map(([x,y,z])=>[120*x/-z+48,32-120*y/-z]);targetPixels[2]=[targetPixels[2][0]+15,targetPixels[2][1]-8];
 await c.getByLabel('Group 2 matching 3D or image-pixel landmarks JSON (optional)').fill(JSON.stringify({imagePoints:targetPixels,worldPoints:targetWorld,threshold:.5,estimateIntrinsics:true}));
 await c.getByLabel('Allow these specific files').check();
 await c.getByRole('button',{name:'Reconstruct',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('fx 120.00')),{},{timeout:120000});
 const calibReport=await c.locator('[role=status]').textContent();assert.match(calibReport,/19\/20 inliers, RMS 0.00000 px/);assert.match(calibReport,/fy 120.00, cx 48.00, cy 32.00/);
 await page.screenshot({path:join(out,'stereo-intrinsics-panel.png'),timeout:90000});assert.deepEqual(errors,[]);
 console.log('INTRINSICS FORM PASS',calibReport);
 // Actual eight-view metric depth attachments from calibrated synthetic sphere.
 const depthViews=JSON.parse(await readFile(join(tmp,'depthViews.json'),'utf8'));const depths={};
 for(const v of depthViews)depths[v.depthFile]=[...await readFile(join(tmp,v.depthFile+'.png'))];
 const sphereJob=await page.evaluate(async({depthViews,depths})=>{
   const host=window.__gap14,files={};
   for(const [key,bytes] of Object.entries(depths))files[key]=await host.jobs.upload(Uint8Array.from(bytes),{consent:true});
   const {tools}=await import('/js/ai-reconstruct.mjs');
   const volume={min:[-.65,-.65,-.65],max:[.65,.65,.65],resolution:32,truncation:.08,integration:'observed-free-space'};
   const queued=await tools.find(t=>t.name==='ai_stereo_submit').run(host,{depthViews:JSON.stringify(depthViews),volume:JSON.stringify(volume),files:JSON.stringify(files),idempotencyKey:'measured-sphere-browser',consent:true},()=>{});
   return host.jobs.wait(queued.id);
 },{depthViews,depths});
 assert.equal(sphereJob.state,'succeeded');assert.equal(sphereJob.manifest.metrics.boundaryEdges,0);assert.equal(sphereJob.manifest.metrics.nonManifoldEdges,0);assert.equal(sphereJob.manifest.metrics.inconsistentWindingEdges,0);
 await c.getByLabel('Previous job').fill(sphereJob.id);await c.getByRole('button',{name:'Load existing result'}).tap({timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root [role=status]')].some(e=>e.textContent.includes('Closed consistent surface edges.')),{},{timeout:120000});
 const oldSelected=await page.evaluate(()=>window.__gap14.view().selectedObject?.uuid);
 await c.getByRole('button',{name:'Insert editable mesh'}).tap({timeout:60000});
 await page.waitForFunction(({oldSelected,vertices})=>{const m=window.__gap14.view().selectedObject;return m?.uuid!==oldSelected&&m?.name?.startsWith('Calibrated observed TSDF surface')&&m.userData?.scultaProvenance?.settings?.method==='measured-depth-tsdf'&&m.geometry?.attributes?.position?.count===vertices;},{oldSelected,vertices:sphereJob.manifest.metrics.vertices},{timeout:30000});
 const sphereMesh=await page.evaluate(()=>{const m=window.__gap14.view().selectedObject,p=m.geometry.attributes.position.array;const r=[];for(let i=0;i<p.length;i+=3)r.push(Math.abs(Math.hypot(...p.slice(i,i+3))-.5));r.sort((a,b)=>a-b);return {vertices:p.length/3,triangles:m.geometry.index.count/3,radialMedian:r[Math.floor(r.length/2)]};});
 assert.equal(sphereMesh.vertices,sphereJob.manifest.metrics.vertices);assert.ok(sphereMesh.radialMedian<.005);
 await page.screenshot({path:join(out,'measured-sphere.png'),timeout:90000});assert.deepEqual(errors,[]);
 console.log('MEASURED SPHERE PASS',JSON.stringify({sphereMesh,metrics:sphereJob.manifest.metrics}));
 // Round-trip the actual measured mesh through native project persistence and export.
 const before=await page.evaluate(async()=>{
  const v=window.__gap14.view(),m=v.selectedObject,g=m.geometry;
  return {uuid:m.uuid,name:m.name,position:[...g.attributes.position.array],index:[...g.index.array],colors:[...g.attributes.color.array],origin:m.userData.scultaProvenance};
 });
 await page.locator('#export-format').selectOption('scultaproject');await page.evaluate(()=>window.lastExport=null);await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'),{},{timeout:120000});
 const saved=await page.evaluate(()=>window.lastExport);await writeFile(join(out,'measured-sphere.scultaproject'),Buffer.from(saved.data,'base64'));
 await page.waitForFunction(()=>!document.querySelector('#export-button').disabled);await page.evaluate(saved=>window.onNativeImport(saved.name,'application/octet-stream',saved.data),saved);
 const reopenStatus=await page.locator('#message-text').textContent();assert.match(reopenStatus,/Opened project:/);console.log('REOPEN STATUS',reopenStatus);
 const reopened=await page.evaluate(expected=>{
  const v=window.__gap14.view();let selected=null;v.modelRoot.traverse(m=>{if(m.isMesh&&m.uuid!==expected.uuid&&m.geometry.attributes.position.count===expected.position.length/3&&m.userData.scultaProvenance?.settings?.method==='measured-depth-tsdf')selected=m;});
  if(!selected)throw Error('Reopened measured sphere missing: '+v.modelRoot.children.map(x=>x.name).join(','));
  const m=selected,g=m.geometry;v.selectObject(m.uuid);return {name:m.name,position:[...g.attributes.position.array],index:[...g.index.array],colors:[...g.attributes.color.array],origin:m.userData.scultaProvenance};
 },before);
 assert.deepEqual(reopened.position,before.position);assert.deepEqual(reopened.index,before.index);assert.deepEqual(reopened.colors,before.colors);assert.deepEqual(reopened.origin,before.origin);
 await page.locator('#export-format').selectOption('glb');await page.evaluate(()=>window.lastExport=null);await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'),{},{timeout:120000});
 const roundtrip=await page.evaluate(()=>window.lastExport);const glb=Buffer.from(roundtrip.data,'base64');await writeFile(join(out,'measured-sphere-scene.glb'),glb);
 const gltf=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());assert.ok(gltf.nodes.some(n=>n.name===reopened.name));
 assert.deepEqual(errors,[]);console.log('MEASURED ROUNDTRIP PASS',JSON.stringify({name:before.name,vertices:reopened.position.length/3,triangles:reopened.index.length/3,projectBytes:Buffer.from(saved.data,'base64').length,glbBytes:glb.length,provenance:reopened.origin}));







}finally{await browser.close();server.close();child.kill();await rm(tmp,{recursive:true,force:true});}
