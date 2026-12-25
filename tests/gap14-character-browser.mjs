// Real editor integration, mobile viewport with actual GLB/texture and main history.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!p.startsWith(root+'/'))throw Error();const data=await readFile(p);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const out=process.env.GAP14_QA_DIR??'/tmp/g14/character-qa';await mkdir(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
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
 if(process.env.GAP14_CORRECTIVE_CHECK){
 // Use an actual plain light human without clothing-hidden face differences.
 await page.evaluate(async()=>{const {characterRecipe,buildAiCharacter}=await import('/js/ai-character.mjs');const host=window.__gap14;
 const made=await buildAiCharacter(characterRecipe({type:'human',controls:'{"surface":"0","rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}'}));
 await host.createCharacterScene(made.root,made.animation,made.clips);});
 await page.locator('#workspace').selectOption('animate');
 await page.locator('#rig-bone').selectOption('elbow.L');
 await page.locator('#rig-rotate-x').fill('0');await page.locator('#rig-rotate-y').fill('150');await page.locator('#rig-rotate-z').fill('0');
 await page.locator('#rig-apply-rotation').tap();
 const inspect=()=>page.evaluate(async()=>{const {inspectSkinnedPose}=await import('/js/skinned-pose-diagnostic.mjs'),v=window.__gap14.view(),mesh=v.modelRoot.getObjectByName('Body');const r=inspectSkinnedPose(mesh);return {compressedFaces:r.compressedFaces,collapsedFaces:r.collapsedFaces,stretchedEdges:r.stretchedEdges,compressedEdges:r.compressedEdges,morphs:mesh.morphTargetInfluences?.length??0,rest:[...mesh.geometry.attributes.position.array]};});
 const before=await inspect();
 for(const id of ['#character','#limb-panel']){const detail=page.locator(id);if(!await detail.evaluate(e=>e.open))await detail.locator('summary').first().tap();}
 await page.locator('#limb-end').selectOption('hand.L');
 await page.locator('[data-joint=suggestVolume]').tap();
 const report=await page.locator('#limb-info').textContent();console.log('NATIVE CORRECTIVE SUGGESTION',report,before.compressedFaces);
 assert.match(report,/Suggested.*nearby/);
 await page.locator('[data-joint=previewVolume]').tap();console.log('NATIVE CORRECTIVE PREVIEW',await page.locator('#limb-info').textContent());
 await page.locator('[data-joint=volume]').tap();const after=await inspect();
 assert.ok(after.compressedFaces<before.compressedFaces);
 for(const key of ['collapsedFaces','stretchedEdges','compressedEdges'])assert.ok(after[key]<=before[key]);
 assert.deepEqual(after.rest,before.rest);assert.equal(after.morphs,1);
 await page.screenshot({path:out+'/corrective-pose.png'});
 await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').evaluate(e=>e.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'));
 const saved=await page.evaluate(()=>window.lastExport);await writeFile(out+'/corrective.scultaproject',Buffer.from(saved.data,'base64'));
 await page.evaluate(async saved=>window.onNativeImport(saved.name,saved.mime,saved.data),saved);
 const reopened=await inspect();assert.deepEqual(reopened.rest,before.rest);assert.equal(reopened.morphs,1);
 await page.locator('#export-format').selectOption('glb');await page.locator('#export-button').evaluate(e=>e.click());
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'));
 const glb=await page.evaluate(()=>window.lastExport);await writeFile(out+'/corrective.glb',Buffer.from(glb.data,'base64'));
 console.log('NATIVE CORRECTIVE REOPEN', {before:before.compressedFaces,after:after.compressedFaces,reopened:reopened.compressedFaces});
 assert.deepEqual(errors,[]);
 }else{
 if(process.env.GAP14_SEQUENCE_CHECK){
 await motion.getByLabel('Local motion prompt').fill('wave left then breathe slowly then wave right');
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('Local deterministic stationary sequence')));
 const proof=await page.evaluate(()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),at=t=>{v.applyAnimationPose(t);return ['shoulder.L','shoulder.R','chest'].map(id=>s.bones.get(id).quaternion.toArray());};
 const duration=Math.max(...[...s.tracks.values()].map(t=>t.keyframes.at(-1).time));return {duration,left:at(1),join:at(2),idle:at(2+3.6/.7/2),right:at(duration-1),keys:s.tracks.size};});
 assert.ok(proof.duration>9&&proof.duration<10);assert.ok(Math.abs(proof.left[0][2])>.2&&Math.abs(proof.left[1][2])<1e-7);assert.ok(Math.abs(proof.join[0][2])<1e-7);
 assert.ok(Math.abs(proof.idle[2][0])>.005);assert.ok(Math.abs(proof.right[1][2])>.2&&Math.abs(proof.right[0][2])<1e-7);console.log('LOCAL SEQUENCE',proof);
 await motion.getByRole('button',{name:'Verify current animated rig'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('maxPosition')));
 const verify=JSON.parse(await motion.locator('pre').textContent());console.log('SEQUENCE ROUNDTRIP',verify);// All bones included; 30 fps reimport of off-grid action boundaries incurs interpolation error. 1 mm / .2° budget.
 assert.equal(verify.glb.bones,17);assert.ok(verify.glb.maxPosition<.001&&verify.glb.maxAngleDeg<.2);assert.equal(verify.project.maxPosition,0);
 }
 if(process.env.GAP14_MATRIX_JSON_CHECK){
 await motion.getByLabel('Local motion prompt').fill('wave right quickly');
 await motion.getByLabel('Root').selectOption('prompt');
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject)?.tracks.has('shoulder.R')&&!window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject)?.tracks.has('shoulder.L'));
 const right=await page.evaluate(()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject);return {keys:s.tracks.get('shoulder.R').keyframes.length,duration:s.tracks.get('shoulder.R').keyframes.at(-1).time};});assert.ok(right.duration<2);console.log('LOCAL RIGHT WAVE',right);
 await motion.getByLabel('Reference BVH, GLB, FBX').setInputFiles(process.env.GAP14_MATRIX_JSON_CHECK);
 await motion.getByLabel('Reference scale').fill('1');
 await motion.getByRole('button',{name:'Retarget reference motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('Matched')));
 const result=JSON.parse(await motion.locator('pre').textContent());
 assert.ok(result.tracks>=10);assert.equal(result.duration,1);
 const angle=await page.evaluate(()=>{const v=window.__gap14.view();v.applyAnimationPose(.5);return v.riggedMeshes.get(v.selectedObject).bones.get('shoulder.R').quaternion.z;});
 assert.ok(Math.abs(angle)>.1);console.log('MATRIX REFERENCE',result,angle);
 await motion.getByRole('button',{name:'Verify current animated rig'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('maxPosition')));
 const verify=JSON.parse(await motion.locator('pre').textContent());assert.ok(verify.glb.maxPosition<1e-5);console.log('MATRIX ROUNDTRIP',verify);
 for(const format of ['glb','fbx']){
  await page.evaluate(()=>window.lastExport=null);
  await page.locator('#export-format').selectOption(format==='fbx'?'binaryfbx':format);await page.locator('#export-button').evaluate(e=>e.click());
  await page.waitForFunction(format=>window.lastExport?.name.endsWith('.'+format),format,{timeout:120000});
  const exported=await page.evaluate(()=>window.lastExport);await writeFile(out+'/matrix-motion.'+format,Buffer.from(exported.data,'base64'));
 }

 }
 await motion.getByLabel('Reference BVH, GLB, FBX').setInputFiles(resolve('tests/fixtures/gap6-ik-stride.bvh'));
 await motion.getByLabel('Reference scale').fill('0.01');await motion.getByLabel('Root').selectOption('in-place');await motion.getByLabel('Lock feet during walk/reference').check();
 if(process.env.GAP14_LIMIT_CHECK){
 await page.evaluate(()=>{const v=window.__gap14.view(),state=v.riggedMeshes.get(v.selectedObject);state.bones.get('shoulder.L').userData.limit=20;state.bones.get('elbow.L').userData.limit=0;});
 await motion.getByLabel('Local motion prompt').fill('wave');
 await motion.getByRole('button',{name:'Preview local motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('Joint limits: shoulder.L')));
 const preview=JSON.parse(await motion.locator('pre').textContent()); assert.ok(preview.report.some(x=>x.includes('Joint limits: elbow.L')));
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject).tracks.get('elbow.L')?.keyframes.length===61);
 const limits=await page.evaluate(async()=>{const {Euler,Quaternion}=await import('/vendor/three/build/three.module.js');const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),angle=id=>Math.max(...s.tracks.get(id).keyframes.flatMap(k=>new Euler().setFromQuaternion(new Quaternion().fromArray(k.transform.quaternion)).toArray().slice(0,3).map(x=>Math.abs(x)*180/Math.PI)));v.applyAnimationPose(1);return {shoulder:angle('shoulder.L'),elbow:angle('elbow.L'),pose:s.bones.get('shoulder.L').rotation.z*180/Math.PI};});
 assert.ok(limits.shoulder<=20.00001&&limits.shoulder>19.99);assert.ok(limits.elbow<1e-6);assert.ok(Math.abs(limits.pose)<=20.00001);console.log('LIMIT CHECK',limits);
 }
 if(process.env.GAP14_COLLISION_CHECK){
 await page.evaluate(()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),bone=s.bones.get('shoulder.L');bone.updateWorldMatrix(true,false);const p=bone.matrixWorld.elements.slice(12,15);const host=window.__gap7Physics.host,scene=host.getScene();scene.bodies=[{id:'qaWall',mode:'static',shape:'box',size:[.3,.3,.3],position:p,mass:1}];scene.colliders=[];host.setScene(scene);});
 await motion.getByLabel('Local motion prompt').fill('wave');
 await motion.getByLabel('Check static physics boxes (skeletal proxy)').check();
 await motion.getByRole('button',{name:'Preview local motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('collisionAudit')));
 const audit=JSON.parse(await motion.locator('pre').textContent()).collisionAudit;
 assert.ok(audit.hits>0);assert.equal(audit.first.colliderId,'qaWall');
 const tracks=await page.evaluate(()=>JSON.stringify([...window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject).tracks]));
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('intersects static collider qaWall')));
 assert.equal(await page.evaluate(()=>JSON.stringify([...window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject).tracks])),tracks);
 console.log('COLLISION CHECK',audit);
 if(process.env.GAP14_RELOCATE_CHECK){
 await motion.getByLabel('Maximum horizontal whole-clip relocation (world units; 0 disables)').fill('1');
 await motion.getByRole('button',{name:'Preview local motion'}).tap();
 await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('Proposed whole-clip horizontal root relocation')));
 const preview=JSON.parse(await motion.locator('pre').textContent()).collisionAudit;
 assert.equal(preview.hits,0);assert.ok(preview.beforeHits>0);assert.ok(Math.hypot(...preview.rootShift)<=1.00001);
 await motion.getByRole('button',{name:'Apply local motion'}).tap();
 await page.waitForFunction(()=>window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject).tracks.has('hips')&&window.__gap14.view().riggedMeshes.get(window.__gap14.view().selectedObject).tracks.size===4);
 const offset=await page.evaluate(()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),root=s.rig.bones.find(b=>b.id===s.rig.rootId);return s.tracks.get(root.id).keyframes[0].transform.position.map((p,i)=>p-root.restTransform.position[i]);});
 assert.ok(Math.hypot(...offset)>0);console.log('RELOCATION CHECK',preview,offset);
 }

 await motion.getByLabel('Check static physics boxes (skeletal proxy)').uncheck();
 }
 await motion.getByRole('button',{name:'Retarget reference motion'}).tap();await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('contacts, slide')),{},{timeout:120000});
 const reference=JSON.parse(await motion.locator('pre').textContent());assert.ok(reference.tracks>=10);assert.equal(reference.contactAudit.referenceFrame,'in-place');assert.ok(reference.contactAudit.feet.some(f=>f.contacts>0));console.log('REFERENCE',reference);
 assert.deepEqual(errors,[]);console.log('PASS reference workflow, no page errors.');}
}finally{await browser.close();server.close();}
