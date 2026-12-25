// Actual mobile editor, explicit confirmation, separate repaired copy, undo/redo.
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=resolve('app/src/main/assets'),out=process.env.GAP14_QA_DIR??'/tmp/g14/reconstruction-bench';
await mkdir(out,{recursive:true});
const s=createServer(async(req,res)=>{try{const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!path.startsWith(root+'/'))throw Error();const data=await readFile(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>s.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>window.NativeBridge={saveExport(){},ready(){}});
 await page.goto('http://127.0.0.1:'+s.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const original=await page.evaluate(async()=>{const T=await import('/vendor/three/build/three.module.js');const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],3));g.setAttribute('color',new T.Float32BufferAttribute(new Array(24).fill(.8),3));
 g.setIndex([0,1,2,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7,4,5,6,4,6,7]);g.computeVertexNormals();const m=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true}));m.name='Inverted cube';m.position.x=3;window.__gap14.insertMesh(m);console.log('metadata',JSON.stringify(m.userData));return {id:m.uuid,metadata:m.userData};});
 console.log('SOURCE',JSON.stringify(original));
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByRole('button',{name:'Repair winding (copy)',exact:true}).tap({force:true,timeout:60000});
 await page.waitForFunction(()=>document.querySelector('#gap14-root')?.textContent.includes('flippedFaces')||[...document.querySelectorAll('#gap14-root pre')].some(e=>e.textContent.trim()),{},{timeout:20000});console.log('REPORT',await c.locator('pre').textContent());assert.equal(await page.evaluate(()=>window.__gap14.view().selectedObject?.name),'Inverted cube oriented copy');
 const proof=await page.evaluate(async original=>{const v=window.__gap14.view(),from=v.modelRoot.getObjectByProperty('uuid',original),copy=v.selectedObject,{diagnoseMesh,selectedMeshData}=await import('/js/ai-geometry.mjs');return {id:copy.uuid,source:diagnoseMesh(selectedMeshData(from)),repaired:diagnoseMesh(selectedMeshData(copy)),sourceColor:[...from.geometry.attributes.color.array],copyColor:[...copy.geometry.attributes.color.array],sourceX:from.position.x,copyX:copy.position.x};},original.id);
 assert.equal(proof.source.windingEdges,3);assert.equal(proof.repaired.windingEdges,0);assert.equal(proof.source.boundaryEdges,0);assert.equal(proof.repaired.boundaryEdges,0);assert.equal(proof.source.triangles,12);assert.equal(proof.repaired.triangles,12);assert.deepEqual(proof.sourceColor,proof.copyColor);assert.ok(proof.copyX>proof.sourceX);
 await page.locator('#undo-button').tap({force:true});assert.equal(await page.evaluate(id=>!!window.__gap14.view().modelRoot.getObjectByProperty('uuid',id),proof.id),false);
 await page.locator('#redo-button').tap({force:true});assert.equal(await page.evaluate(id=>!!window.__gap14.view().modelRoot.getObjectByProperty('uuid',id),proof.id),true);
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify(proof));
 await page.screenshot({path:out+'/winding-repaired-editor.png',timeout:90000});
}finally{await browser.close();s.close();}
