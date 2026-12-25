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
 const original=await page.evaluate(async()=>{const T=await import('/vendor/three/build/three.module.js');
 const n=12,p=[],ix=[],si=[],sw=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);si.push(0,0,0,0);sw.push(1,0,0,0);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+1,d=a+n+1;ix.push(a,b,c+1,a,c+1,d);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));g.computeVertexNormals();
 const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial()),bone=new T.Bone();mesh.name='Rig LOD grid';mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));window.__gap14.insertMesh(mesh);bone.rotation.z=.2;return {uuid:mesh.uuid,triangleCount:ix.length/3};});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByRole('button',{name:'Audit 50% rig LOD candidate',exact:true}).tap({force:true});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('acceptable')),{},{timeout:20000});
 const report=JSON.parse(await c.locator('pre').textContent());assert.equal(report.acceptable,true);assert.equal(report.poses.length,3);assert.equal(report.before.triangles,288);assert.ok(report.after.triangles<288);
 const actual=await page.evaluate(()=>{const mesh=window.__gap14.view().selectedObject;return {uuid:mesh.uuid,triangleCount:mesh.geometry.index.count/3,rotation:mesh.skeleton.bones[0].rotation.z};});
 assert.equal(actual.uuid,original.uuid);assert.equal(actual.triangleCount,original.triangleCount);assert.equal(actual.rotation,.2);
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify(report));
 await page.screenshot({path:out+'/rig-lod-audit-editor.png',timeout:90000});
}finally{await browser.close();s.close();}
