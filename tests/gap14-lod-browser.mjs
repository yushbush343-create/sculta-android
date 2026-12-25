// Actual mobile editor, explicit confirmation, separate repaired copy, undo/redo.
import {createServer} from 'node:http';
import {readFile,mkdir,access} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.env.GAP14_QA_DIR??'/tmp/g14/reconstruction-bench';
await mkdir(out,{recursive:true});
try{await access(out+'/stepped-multi.mesh.json');}catch{
 await new Promise((ok,bad)=>spawn('python',['tests/gap14-reconstruction-http.py',out],{stdio:'ignore'}).on('exit',c=>c?bad(Error('Fixture generation failed')):ok()));
}
const s=createServer(async(req,res)=>{try{const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!path.startsWith(root+'/'))throw Error();const data=await readFile(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>s.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>window.NativeBridge={saveExport(){},ready(){}});
 await page.goto('http://127.0.0.1:'+s.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const fixture=JSON.parse(await readFile(out+'/stepped-multi.mesh.json','utf8'));
 const original=await page.evaluate(async data=>{const {createAiMesh}=await import('/js/ai-mesh-result.mjs');const T=await import('/vendor/three/build/three.module.js');const m=createAiMesh(data,T);m.name='Reconstructed stepped source';window.__gap14.insertMesh(m);return m.uuid;},fixture);
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByRole('button',{name:'Create 50% LOD copy',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(e=>e.textContent.trim()),{},{timeout:60000});
 console.log('REPORT',await c.locator('pre').textContent());assert.equal(await page.evaluate(()=>window.__gap14.view().selectedObject?.name),'Reconstructed stepped source LOD copy');
 const proof=await page.evaluate(async orig=>{const v=window.__gap14.view(),from=v.modelRoot.getObjectByProperty('uuid',orig),copy=v.selectedObject;return {id:copy.uuid,source:from.geometry.index.count/3,lod:copy.geometry.index.count/3,sourceCount:from.geometry.attributes.position.count,copyCount:copy.geometry.attributes.position.count,copyX:copy.position.x,sourceX:from.position.x};},original);
 assert.equal(proof.source,4616);assert.equal(proof.lod,2308);assert.ok(proof.copyCount<proof.sourceCount);assert.ok(proof.copyX>proof.sourceX);
 await page.locator('#undo-button').tap({force:true});assert.equal(await page.evaluate(id=>!!window.__gap14.view().modelRoot.getObjectByProperty('uuid',id),proof.id),false);
 await page.locator('#redo-button').tap({force:true});assert.equal(await page.evaluate(id=>!!window.__gap14.view().modelRoot.getObjectByProperty('uuid',id),proof.id),true);
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify(proof));
 await page.screenshot({path:out+'/lod-reconstructed-editor.png',timeout:90000});
}finally{await browser.close();s.close();}
