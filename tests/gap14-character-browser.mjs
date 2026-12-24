// Real editor integration, mobile viewport with actual GLB/texture and main history.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!p.startsWith(root+'/'))throw Error();const data=await readFile(p);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const out=process.env.GAP14_QA_DIR??'/tmp/g14/character-qa';await mkdir(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();
 const motion=panel.locator('details').filter({has:page.locator('summary',{hasText:'Rig & motion'})}).first();
 if(process.env.GAP14_EXISTING_PROJECT){
  const data=(await readFile(process.env.GAP14_EXISTING_PROJECT)).toString('base64');
  await page.evaluate(async data=>window.onNativeImport('existing.scultaproject','application/octet-stream',data),data);
 }else{
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Characters & cleanup'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap();
 await c.getByLabel('Preset').selectOption('Investigator');await c.getByLabel('Editable control values').fill('{"surface":"512","height":1.82,"rig":"light","detail":"light"}');
 await c.getByRole('button',{name:'Create rigged character'}).tap();
 await page.waitForFunction(()=>window.__gap14.view()?.modelRoot?.getObjectByName('Body')?.isSkinnedMesh&&window.__gap14.view().riggedMeshes.size>0&&!window.__gap14.busy(),{},{timeout:180000});
 const proof=await page.evaluate(()=>{const v=window.__gap14.view(),body=v.modelRoot.getObjectByName('Body'),state=v.riggedMeshes.get(body);return {name:v.modelRoot.name,bones:state?.rig.bones.length,meshes:v.sceneItems.length,recipe:body.userData.scultaRecipe,clips:v.importedClips.map(c=>c.name),triangles:body.geometry.index.count/3};});
 assert.equal(proof.recipe.spec.heightMeters,1.82);assert.ok(proof.bones>=17);assert.ok(proof.clips.length);
 await page.screenshot({path:out+'/character-editor.png'});console.log('CREATED',proof);
 if(!await motion.evaluate(e=>e.open))await motion.locator('summary').first().tap();
 await motion.getByLabel('Local motion prompt').fill('wave slowly');
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject)?.tracks.size>=2,{},{timeout:60000});
 const result=await page.evaluate(()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),tracks=[...s.tracks.values()],before=tracks.length;v.applyAnimationPose(1);const raised=s.bones.get('shoulder.L').quaternion.z;v.stepHistory('undo');const undone=s.tracks.size;v.stepHistory('redo');return {before,undone,redo:s.tracks.size,raised,tracks};});
 assert.ok(Math.abs(result.raised)>.1);assert.equal(result.undone,0);assert.equal(result.redo,result.before);
 await motion.getByRole('button',{name:'Check combined rig deformation'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('invalidWeights')),{},{timeout:90000});
 const diag=JSON.parse(await motion.locator('pre').textContent());assert.equal(diag.invalidWeights,0);assert.ok(diag.samples>=12);console.log('DIAGNOSTIC',diag);
 await motion.getByRole('button',{name:'Verify current animated rig'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('"maxPosition"')),{},{timeout:60000});
 const verify=await motion.locator('pre').textContent();console.log('MOTION',JSON.stringify({before:result.before,undone:result.undone,redo:result.redo,raised:result.raised,roundTrip:JSON.parse(verify)}));
 await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'),{},{timeout:120000});
 const saved=await page.evaluate(async()=>{const bytes=Uint8Array.from(atob(window.lastExport.data),c=>c.charCodeAt(0));const {unpackProject}=await import('/js/project-core.mjs');const project=unpackProject(bytes).project;return {data:window.lastExport.data,rigs:project.rigs.map(r=>({bones:r.bones.length,tracks:r.tracks.length}))};});
 assert.ok(saved.rigs.some(r=>r.tracks>=2));await writeFile(out+'/investigator.scultaproject',Buffer.from(saved.data,'base64'));
 await page.evaluate(async()=>window.onNativeImport(window.lastExport.name,'application/octet-stream',window.lastExport.data));
 const restored=await page.evaluate(()=>[...window.__gap14.view().riggedMeshes.values()].map(s=>({bones:s.rig.bones.length,tracks:s.tracks.size})));
 assert.deepEqual(restored,saved.rigs);console.log('REOPENED',restored);
 }
 await page.locator('#workspace').selectOption('all');if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();if(!await motion.evaluate(e=>e.open))await motion.locator('summary').first().tap();
 await page.evaluate(()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid);});
 await motion.getByLabel('Reference BVH, GLB, FBX').setInputFiles(resolve('tests/fixtures/gap6-ik-stride.bvh'));
 await motion.getByLabel('Reference scale').fill('0.01');await motion.getByLabel('Root').selectOption('in-place');await motion.getByLabel('Lock feet during walk/reference').check();
 await motion.getByRole('button',{name:'Retarget reference motion'}).tap();await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('contacts, slide')),{},{timeout:120000});
 const reference=JSON.parse(await motion.locator('pre').textContent());assert.ok(reference.tracks>=10);console.log('REFERENCE',reference);
 assert.deepEqual(errors,[]);console.log('PASS reference workflow, no page errors.');
}finally{await browser.close();server.close();}
