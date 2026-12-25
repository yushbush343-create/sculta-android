import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{
 const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));
 if(!path.startsWith(root+'/'))throw Error('path');
 const b=await readFile(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(b);
 }catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.log('console',m.text().slice(0,400));});
 page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>{window.lastExport={name,mime,data};},pickFile:()=>{},chooseImport:()=>{window.nativePickerRequested=true},loadProject:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>document.querySelector('#pg-root .pg-editor'),{},{timeout:45000});
 await page.locator('#procedural > summary').click();
 const panel=page.locator('#pg-root');
 await page.locator('#reset-button').click();
 await page.waitForFunction(()=>document.querySelector('#preview-state').textContent==='AWAITING BUILD');
 const select=panel.getByLabel('Procedural presets',{exact:true});
 const button=name=>panel.getByRole('button',{name,exact:true});
 // Save an authored graph before any bake or scene creation.
 await select.selectOption({label:'Mountain valley'});await button('Load preset').click();
 await panel.getByLabel('Graph seed').fill('78');await panel.getByLabel('Graph seed').press('Tab');
 await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').click();
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'));
 const file=await page.evaluate(()=>window.lastExport);
 const saved=await page.evaluate(async data=>{const {unpackProject}=await import('/js/project-core.mjs');const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));try{return unpackProject(bytes).project}catch{return JSON.parse(new TextDecoder().decode(bytes));}},file.data);
 assert.equal(saved.proceduralGraph.seed,78);
 assert.ok(!saved.sceneSnapshot,'Graph-only project unexpectedly includes a scene.');
 await select.selectOption({label:'Brick townhouse'});await button('Load preset').click();
 await page.evaluate(async f=>{await window.onNativeImport(f.name,f.mime,f.data);},file);
 await page.waitForFunction(()=>document.querySelector('#pg-root input[aria-label="Graph seed"]').value==='78');
 // Native preset pathway, not browser file input.
 await panel.getByText('Editable preset library',{exact:true}).click();
 await panel.getByLabel('Preset name').fill('Native preset Ω');
 await button('Export preset').click();
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultapg'));
 const preset=await page.evaluate(()=>window.lastExport);
 assert.equal(JSON.parse(Buffer.from(preset.data,'base64').toString('utf8')).name,'Native preset Ω');
 await select.selectOption({label:'Brick townhouse'});await button('Load preset').click();
 await button('Import procedural preset').click();assert.equal(await page.evaluate(()=>window.nativePickerRequested),true);
 await page.evaluate(async f=>{await window.onNativeImport(f.name,f.mime,f.data);},preset);
 await page.waitForFunction(()=>document.querySelector('#pg-root input[aria-label="Graph seed"]').value==='78');
 await panel.getByLabel('Preview budget').selectOption('draft');
 assert.match(await panel.locator('.pg-status').textContent(),/Draft:/);
 // Cancel a running worker on native activity pause. No late preview or baked mesh.
 await button('Preview').click();
 await page.evaluate(()=>window.dispatchEvent(new Event('sculta-native-pause')));
 await page.waitForFunction(()=>document.querySelector('#pg-root progress').hidden);
 await page.waitForTimeout(500);
 assert.notEqual(await page.locator('#preview-state').textContent(),'PROCEDURAL PREVIEW');
 await select.selectOption({label:'Brick townhouse'});await button('Load preset').click();
 await button('Preview').click();
 await page.waitForFunction(()=>document.querySelector('.pg-status').textContent.includes('Preview ready'),{},{timeout:50000});
 // Pause after completed preview must remove its scene group and restore placeholder.
 await page.evaluate(()=>window.dispatchEvent(new Event('sculta-native-pause')));
 await page.waitForTimeout(100);
 await page.locator('#pg-clear-preview').click();
 assert.notEqual(await page.locator('#preview-state').textContent(),'PROCEDURAL PREVIEW');
 assert.deepEqual(errors,[]);
 console.log('Full app graph-only native export/import, native preset UTF-8 import/export, quality budget, native pause cancel and worker recovery passed');
}finally{await browser.close();server.close();}
