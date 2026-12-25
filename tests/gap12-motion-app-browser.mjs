// Actual editor capture/apply and legacy effect target preservation.
import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const file=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!file.startsWith(root+'/'))throw Error();const data=await readFile(file);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(file)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');await page.waitForFunction(()=>['LIVE VIEWPORT','BUILD SUCCESS'].includes(document.querySelector('#preview-state').textContent),{},{timeout:60000});
 const library=page.locator('#complete-library-root'),make=async name=>{
   if(!await page.locator('#complete-library').evaluate(e=>e.open))await page.locator('#complete-library > summary').click();
   if(!await page.locator('#al-benchmarks').evaluate(e=>e.open))await page.locator('#al-benchmarks > summary').click();
   await page.waitForFunction(()=>document.querySelector('#al-benchmark-select').options.length===60);
   await page.locator('#al-benchmark-select').selectOption({label:name});await page.locator('#al-benchmark-create').click();
   await page.waitForFunction(n=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes(n)),name,{timeout:60000});
   await library.locator('.al-card').filter({hasText:name}).first().click();
 };
 await make('Wave greeting');await library.getByRole('button',{name:'Open assembly',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#project-name').value==='Wave greeting',{},{timeout:60000});
 // Native rig should be present after assembly open. Choose the named skinned body.
 await page.locator('#workspace').selectOption('all');
 const body=page.locator('.scene-item').filter({hasText:/Body/i}).first();
 await body.click();await page.waitForFunction(()=>document.querySelector('#rigging-status').textContent.includes('BONES'),{},{timeout:30000});
 const marker=page.locator('#rig-motion-events');if(!await marker.evaluate(e=>e.open))await marker.locator('summary').click();
 await marker.getByLabel('Marker time in seconds').fill('0.5');await marker.getByLabel('Marker name').fill('Reach contact');await marker.getByRole('button',{name:'Add marker'}).tap();
 assert.match(await marker.getByRole('status').textContent(),/Marker saved/);
 const capture=await library.locator('details.al-save').filter({hasText:'Capture rig, pose or animation'});if(!await capture.evaluate(e=>e.open))await capture.locator('summary').click();
 await capture.getByLabel('Motion asset name').fill('Captured wave native');await capture.getByLabel('Motion capture kind').selectOption('animation');await capture.getByRole('button',{name:'Capture selected rig motion'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes('Captured wave native')),{},{timeout:60000});
 await library.locator('.al-card').filter({hasText:'Captured wave native'}).first().click();
 await library.getByRole('button',{name:'Apply motion to selected rig'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('Motion applied')),{},{timeout:60000});
 // Export actual project bytes and compare the preserved native track samples.
 const projectBytes=async()=>{await page.locator('#export-format').selectOption('scultaproject');await page.evaluate(()=>window.lastExport=null);await page.locator('#export-button').click();await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'),{},{timeout:60000});return page.evaluate(async()=>{const {unpackProject}=await import('/js/project-core.mjs');return unpackProject(Uint8Array.from(atob(window.lastExport.data),c=>c.charCodeAt(0))).project;});};
 const before=await projectBytes(),track=before.rigs[0].tracks.find(t=>t.objectId==='shoulder.L');
 assert.ok(track?.keyframes.some(k=>Math.abs(k.transform.quaternion[2])>.4));
 const expected=track.keyframes;assert.deepEqual(before.rigs[0].events,[{time:.5,name:'Reach contact'}]);
 // Capture current pose, change it, then reapply the persistent pose.
 await capture.getByLabel('Motion asset name').fill('Captured rest pose');await capture.getByLabel('Motion capture kind').selectOption('pose');await capture.getByRole('button',{name:'Capture selected rig motion'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes('Captured rest pose')),{},{timeout:60000});
 await page.locator('#rig-bone').selectOption('shoulder.L');
 await page.locator('#rig-rotate-z').fill('35');await page.locator('#rig-apply-rotation').click();
 await library.locator('.al-card').filter({hasText:'Captured rest pose'}).first().click();await library.getByRole('button',{name:'Apply motion to selected rig'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('Motion applied')),{},{timeout:60000});
 const after=await projectBytes();assert.deepEqual(after.rigs[0].tracks.find(t=>t.objectId==='shoulder.L').keyframes,expected);
 const restart=await page.evaluate(()=>lastExport);await page.reload();await page.waitForFunction(()=>typeof window.onNativeImport==='function'&&document.querySelector('#engine-status').textContent.includes('ready')&&!document.querySelector('#run-button').disabled&&['LIVE VIEWPORT','BUILD SUCCESS','BUILD FAILED'].includes(document.querySelector('#preview-state').textContent),{},{timeout:90000});await page.evaluate(async f=>window.onNativeImport(f.name,f.mime,f.data),restart);
 await page.waitForFunction(()=>document.querySelector('#project-name').value==='Wave greeting',{},{timeout:20000}).catch(async e=>{console.log('REOPEN DIAGNOSTIC',await page.locator('#message-text').textContent(),await page.locator('#project-name').inputValue());throw e;});
 const reopened=await projectBytes();assert.deepEqual(reopened.rigs[0].tracks.find(t=>t.objectId==='shoulder.L').keyframes,expected);assert.deepEqual(reopened.rigs[0].events,[{time:.5,name:'Reach contact'}]);
 // Independent creature copies use separate stable rig identities.
 await make('Cellar crawler');await library.getByRole('button',{name:'Open assembly',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#project-name').value==='Cellar crawler',{},{timeout:60000});
 const crawlerSaved=await projectBytes();await library.getByRole('button',{name:'Insert independent assembly',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('incoming scene-level extras cannot be merged safely')),{},{timeout:30000});
 const refused=await projectBytes();assert.deepEqual(refused.rigs,crawlerSaved.rigs);
 // Generic native chain fixture without a global monster/character editor semantic role.
 await page.locator('#example-flange').click();await page.locator('#run-button').click();await page.waitForFunction(()=>document.querySelector('#preview-state').textContent==='BUILD SUCCESS',{},{timeout:60000});
 await page.locator('.scene-item').first().click();await page.locator('#rig-kind').selectOption('chain');
 await page.locator('#rig-auto').click();await page.waitForFunction(()=>document.querySelector('#rigging-status').textContent.includes('BONES'),{},{timeout:30000});
 if(!await page.locator('#complete-library').evaluate(e=>e.open))await page.locator('#complete-library > summary').click();
 const saveForm=library.locator('details.al-save').filter({hasText:'Save scene'}).first();
 const first=await saveForm.count()?saveForm:library.locator('details.al-save').first();
 if(!await first.evaluate(e=>e.open))await first.locator('summary').click();
 await first.locator('input').first().fill('Independent chain rig');await first.getByRole('button',{name:'Save asset',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes('Independent chain rig')),{},{timeout:60000});
 await library.locator('.al-card').filter({hasText:'Independent chain rig'}).first().click();
 await library.getByRole('button',{name:'Insert independent assembly',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('independent copy')),{},{timeout:30000}).catch(async e=>{console.log('GENERIC INSERT DIAGNOSTIC',await library.locator('[role=status]').allTextContents());throw e;});
 const copied=await projectBytes();assert.equal(copied.rigs.length,2);assert.notEqual(copied.rigs[0].meshObjectId,copied.rigs[1].meshObjectId);
 await make('Electrical spark box');await library.getByRole('button',{name:'Open assembly',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#project-name').value==='Electrical spark box',{},{timeout:60000});
 const fx=page.locator('#effects');if(!await fx.evaluate(e=>e.open))await fx.locator('summary').click();
 const effect=await page.evaluate(()=>({target:document.querySelector('#fx-target')?.value,preset:document.querySelector('#fx-preset')?.value,status:document.querySelector('#fx-status')?.textContent}));
 assert.match(effect.target,/1 · Body/);assert.equal(effect.preset,'sparks');assert.ok(!effect.status?.includes('replacement'));
 assert.deepEqual(errors,[]);console.log({effect,trackKeys:expected.length,rigCopies:copied.rigs.map(r=>r.meshObjectId),passed:'native asset capture/reuse, persisted motion, independent rigs and effect target'});
}finally{await browser.close();server.close();}
