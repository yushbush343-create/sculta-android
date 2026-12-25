// Actual mobile editor, explicit confirmation, separate repaired copy, undo/redo.
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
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
 await page.addInitScript(()=>window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport(){},ready(){}});
 await page.goto('http://127.0.0.1:'+s.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const original=await page.evaluate(async()=>{const T=await import('/vendor/three/build/three.module.js');
 const n=12,p=[],ix=[],si=[],sw=[];
 const uv=[];for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){uv.push(x/n,y/n);p.push(x/n,y/n,0);si.push(0,1,0,0);sw.push(1-y/n,y/n,0,0);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+1,d=a+n+1;ix.push(a,b,c+1,a,c+1,d);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(ix);g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();
 const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const ctx=canvas.getContext('2d');ctx.fillStyle='#c33';ctx.fillRect(0,0,64,64);ctx.fillStyle='#36c';ctx.fillRect(0,0,32,32);
 const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.flipY=false;
 const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial({map}));mesh.name='Rig LOD grid';
 const {createVerticalRig}=await import('/js/rigging-core.mjs'),v=window.__gap14.view(),rig=createVerticalRig(0,1,2);
 v.insertLibraryMesh(mesh,obj=>v.buildRigForMesh(obj,rig));const state=v.riggedMeshes.get(mesh);state.activeBoneId='root';
 state.bones.get('root').rotation.z=0;v.setRigBoneKeyframe(0);
 state.bones.get('root').rotation.z=.2;v.setRigBoneKeyframe(1);
 v.applyAnimationPose(1);
 const node=state.bones.get('root').uuid;
 v.importedClips.push(new T.AnimationClip('slide right',1,[new T.VectorKeyframeTrack(node+'.position',[0,1],[0,0,0,.2,0,0])]),new T.AnimationClip('slide up',1,[new T.VectorKeyframeTrack(node+'.position',[0,1],[0,0,0,0,.2,0])]));
 return {uuid:mesh.uuid,triangleCount:ix.length/3};});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap({force:true});
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Create from photos'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap({force:true});
 await c.getByRole('button',{name:'Create 50% registered rig LOD copy',exact:true}).tap({force:true});
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('acceptable')),{},{timeout:20000});
 const report=JSON.parse(await c.locator('pre').textContent());assert.equal(report.acceptable,true);assert.equal(report.poses.length,13);assert.equal(report.authoredClips.length,2);assert.ok(report.authoredClips.every(c=>c.samples===5));assert.equal(report.before.triangles,288);assert.ok(report.after.triangles<288);
 const actual=await page.evaluate(original=>{const v=window.__gap14.view(),mesh=v.selectedObject,source=v.modelRoot.getObjectByProperty('uuid',original.uuid),state=v.riggedMeshes.get(mesh),sourceState=v.riggedMeshes.get(source);return {uuid:mesh.uuid,sourceTris:source.geometry.index.count/3,copyTris:mesh.geometry.index.count/3,bones:state.rig.bones.length,tracks:JSON.stringify([...state.tracks]),sourceTracks:JSON.stringify([...sourceState.tracks]),weights:[...mesh.geometry.attributes.skinWeight.array],sourceRotation:sourceState.bones.get('root').rotation.z};},original);
 assert.notEqual(actual.uuid,original.uuid);assert.equal(actual.sourceTris,288);assert.equal(actual.copyTris,144);assert.equal(actual.bones,2);assert.equal(actual.tracks,actual.sourceTracks);assert.ok(actual.weights.some(w=>w>0&&w<1));for(let i=0;i<actual.weights.length;i+=4)assert.ok(Math.abs(actual.weights.slice(i,i+4).reduce((a,b)=>a+b,0)-1)<1e-6);
 await page.locator('#undo-button').tap({force:true});assert.equal(await page.evaluate(id=>!!window.__gap14.view().modelRoot.getObjectByProperty('uuid',id),actual.uuid),false);
 await page.locator('#redo-button').tap({force:true});assert.equal(await page.evaluate(id=>{const v=window.__gap14.view(),mesh=v.modelRoot.getObjectByProperty('uuid',id);return v.riggedMeshes.has(mesh);},actual.uuid),true);
 await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'),{},{timeout:120000});
 const saved=await page.evaluate(()=>window.lastExport);await writeFile(out+'/registered-rig-lod.scultaproject',Buffer.from(saved.data,'base64'));
 await page.evaluate(saved=>{window.__before=window.__gap14.view().modelRoot;}); await page.evaluate(saved=>window.onNativeImport(saved.name,'application/octet-stream',saved.data),saved);
 // Both rigs exist before reopening, so wait for the model root to be replaced.
 await page.waitForFunction(()=>window.__gap14.view().modelRoot!==window.__before&&window.__gap14.view().riggedMeshes.size>=2,{},{timeout:120000,polling:500});
 const reopened=await page.evaluate(()=>[...window.__gap14.view().riggedMeshes].filter(([m])=>/Rig[ _]LOD[ _]grid/.test(m.name)).map(([m,s])=>({name:m.name,tris:m.geometry.index.count/3,bones:s.rig.bones.length,tracks:s.tracks.size})));
 assert.ok(reopened.some(r=>r.tris===144&&r.bones===2&&r.tracks===1));assert.ok(reopened.some(r=>r.tris===288&&r.bones===2&&r.tracks===1));
 await page.evaluate(()=>window.lastExport=null);
 await page.locator('#export-format').selectOption('glb');await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'),{},{timeout:120000});
 const glb=await page.evaluate(()=>window.lastExport);await writeFile(out+'/registered-rig-lod.glb',Buffer.from(glb.data,'base64'));console.log('REOPENED',JSON.stringify(reopened));
 // Exercise the real export preflight and preserve its expected restrictions.
 const preflightReport=await page.evaluate(async()=>{const v=window.__gap14.view(),{preflight}=await import('/js/preflight.mjs');const all=preflight(v,'roblox');const selected=all.animations.find(a=>a.name.includes('slide right'));const one=preflight(v,'roblox',selected.name);return {all:{errors:all.errors,warnings:all.warnings,rows:all.rows},selected:selected.name,one:{errors:one.errors,warnings:one.warnings,rows:one.rows}};});
 assert.ok(preflightReport.all.errors.some(e=>e.includes('one animation')));assert.deepEqual(preflightReport.one.errors,[]);
 await writeFile(out+'/roblox-preflight.json',JSON.stringify(preflightReport,null,2));
 await page.evaluate(()=>window.lastExport=null);
 await page.locator('#export-format').selectOption('roblox');await page.locator('#studio-clip').selectOption(preflightReport.selected);await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'),{},{timeout:120000});
 const studio=await page.evaluate(()=>window.lastExport);await writeFile(out+'/selected-roblox-preflight.glb',Buffer.from(studio.data,'base64'));
 await page.evaluate(()=>window.lastExport=null);
 await page.locator('#export-format').selectOption('binaryfbx');await page.locator('#studio-clip').selectOption(preflightReport.selected);await page.locator('#export-button').evaluate(el=>el.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.fbx'),{},{timeout:120000});
 const binary=await page.evaluate(()=>window.lastExport);const bytes=Buffer.from(binary.data,'base64');assert.equal(bytes.subarray(0,18).toString(),'Kaydara FBX Binary');await writeFile(out+'/selected-rig-lod.fbx',bytes);
 console.log('ROBLOX PREFLIGHT',JSON.stringify(preflightReport));
 assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify({...report,actual:{...actual,weights:actual.weights.length}}));
 await page.screenshot({path:out+'/registered-rig-lod-copy.png',timeout:90000});
}finally{await browser.close();s.close();}
