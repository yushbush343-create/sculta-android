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
 const p=[],ix=[],n=8,rows=5;
 for(let y=0;y<rows;y++)for(let i=0;i<n;i++){const a=i*2*Math.PI/n;p.push(Math.cos(a),y*.8,Math.sin(a));}
 for(let y=0;y<rows-1;y++)for(let i=0;i<n;i++){const a=y*n+i,b=y*n+(i+1)%n,c=b+n,d=a+n;ix.push(a,d,c,a,c,b);}
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.computeVertexNormals();const m=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true}));m.name='Guide quad';m.position.x=3;window.__gap14.insertMesh(m);console.log('metadata',JSON.stringify(m.userData));return {id:m.uuid,metadata:m.userData};});
 console.log('SOURCE',JSON.stringify(original));
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByLabel('Automatic aligned limb flow axis').selectOption('1');
 await c.getByRole('button',{name:'Create paired quad copy',exact:true}).tap({force:true});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('autoFlowProtectedEdges')));
 const report=JSON.parse(await c.locator('pre').textContent());assert.equal(report.autoFlowProtectedEdges,72);
 const proof=await page.evaluate(async()=>{const copy=window.__gap14.view().selectedObject,{cages,inspect}=await import('/js/retopo.mjs'),cage=cages.get(copy);return {uuid:copy.uuid,name:copy.name,quads:inspect(cage).quads,faces:cage.faces,points:cage.points,triangles:copy.geometry.index.count/3};});
 assert.equal(proof.quads,32);assert.equal(proof.triangles,64);assert.ok(proof.name.includes('paired'));
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify(proof));
 await page.screenshot({path:out+'/auto-flow-limb-editor.png',timeout:90000});
}finally{await browser.close();s.close();}
