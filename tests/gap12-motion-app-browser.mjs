// Actual editor capture/apply and legacy effect target preservation.
import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const file=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!file.startsWith(root+'/'))throw Error();const data=await readFile(file);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(file)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');await page.waitForFunction(()=>['LIVE VIEWPORT','BUILD SUCCESS'].includes(document.querySelector('#preview-state').textContent),{},{timeout:60000});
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
 const capture=await library.locator('details.al-save').filter({hasText:'Capture rig, pose or animation'});if(!await capture.evaluate(e=>e.open))await capture.locator('summary').click();
 await capture.getByLabel('Motion asset name').fill('Captured wave native');await capture.getByLabel('Motion capture kind').selectOption('animation');await capture.getByRole('button',{name:'Capture selected rig motion'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes('Captured wave native')),{},{timeout:60000});
 await library.locator('.al-card').filter({hasText:'Captured wave native'}).first().click();
 await library.getByRole('button',{name:'Apply motion to selected rig'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('Motion applied')),{},{timeout:60000});
 // Capture current pose, change it, then reapply the persistent pose.
 await capture.getByLabel('Motion asset name').fill('Captured rest pose');await capture.getByLabel('Motion capture kind').selectOption('pose');await capture.getByRole('button',{name:'Capture selected rig motion'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(c=>c.textContent.includes('Captured rest pose')),{},{timeout:60000});
 await library.locator('.al-card').filter({hasText:'Captured rest pose'}).first().click();await library.getByRole('button',{name:'Apply motion to selected rig'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root [role=status]')].some(x=>x.textContent.includes('Motion applied')),{},{timeout:60000});
 await make('Electrical spark box');await library.getByRole('button',{name:'Open assembly',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#project-name').value==='Electrical spark box',{},{timeout:60000});
 const fx=page.locator('#effects');if(!await fx.evaluate(e=>e.open))await fx.locator('summary').click();
 const effect=await page.evaluate(()=>({target:document.querySelector('#fx-target')?.value,preset:document.querySelector('#fx-preset')?.value,status:document.querySelector('#fx-status')?.textContent}));
 assert.match(effect.target,/1 · Body/);assert.equal(effect.preset,'sparks');assert.ok(!effect.status?.includes('replacement'));
 assert.deepEqual(errors,[]);console.log({effect,passed:'native asset capture/reuse and effect target'});
}finally{await browser.close();server.close();}
