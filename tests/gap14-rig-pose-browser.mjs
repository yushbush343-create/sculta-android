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
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));g.setIndex([0,1,2,0,2,3]);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,1,0,0,0,0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));g.computeVertexNormals();
 g.morphTargetsRelative=true;g.morphAttributes.position=[new T.Float32BufferAttribute(Array(12).fill(.01),3)];
 const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial({side:T.DoubleSide})),root=new T.Bone(),tip=new T.Bone();
 mesh.name='Rig pose fixture';mesh.add(root);root.add(tip);tip.position.x=1;mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([root,tip]));
 window.__gap14.insertMesh(mesh);mesh.morphTargetInfluences[0]=.3;tip.position.x=3.2;
 return {id:mesh.uuid,weights:[...mesh.geometry.attributes.skinWeight.array]};});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByRole('button',{name:'Diagnose selected rig pose',exact:true}).tap({force:true});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('invalidWeightVertices')),{},{timeout:20000});
 const report=JSON.parse(await c.locator('pre').textContent());assert.equal(report.invalidWeightVertices,0);assert.equal(report.invalidBoneReferences,0);assert.equal(report.morphTargets,1);assert.ok(report.pose.stretchedEdges>=2);
 const actual=await page.evaluate(()=>{const mesh=window.__gap14.view().selectedObject;return {id:mesh.uuid,weights:[...mesh.geometry.attributes.skinWeight.array],tip:mesh.skeleton.bones[1].position.x,morph:mesh.morphTargetInfluences[0]};});
 assert.equal(actual.id,original.id);assert.deepEqual(actual.weights,original.weights);assert.equal(actual.tip,3.2);assert.equal(actual.morph,.3);
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify(report));
 await page.screenshot({path:out+'/rig-pose-diagnostic-editor.png',timeout:90000});
}finally{await browser.close();s.close();}
