import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {getGap5Fixtures} from './fixtures/gap5-fixtures.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!p.startsWith(root+'/'))throw Error();const data=await readFile(p);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport(name,mime,data){window.lastExport={name,mime,data};},chooseImport(){},ready(){}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Characters & cleanup'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap();
 const out=process.env.GAP14_QA_DIR??'/tmp/g14/r5-motion';await mkdir(out,{recursive:true});
 for(const kind of ['quadruped','spider']){
  await page.locator('#workspace').selectOption('all');
  const {mesh}=getGap5Fixtures()[kind];
  // Actual in-editor insertion of static fixture geometry with no original rig data.
  await page.evaluate(async({name,positions,indices})=>{
   const T=await import('/vendor/three/build/three.module.js');
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();
   const m=new T.Mesh(g,new T.MeshStandardMaterial({color:0x939aab}));m.name=name;
   window.__gap14.insertMesh(m);
   const v=window.__gap14.view();v.selectObject(m.uuid);
  },{name:kind,positions:[...mesh.positions],indices:[...mesh.indices]});
  await c.getByLabel('Optional creature weight refinement joint').fill('');await c.getByLabel('Skeleton type').selectOption('creature');await c.getByLabel('Creature template').selectOption(kind);await c.getByLabel('Joint overrides').fill('{}');
  await c.getByRole('button',{name:'Propose joints on selected mesh'}).tap();
  const status=c.locator('pre');await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('footSurfaceMean')),{},{timeout:30000});
  const report=JSON.parse(await status.textContent());assert.ok(report.fit.accepted);assert.equal(report.fit.contacts,kind==='spider'?8:4);
  const id=kind==='spider'?'leg1.L_foot':'fl_foot',p=report.joints[id].slice();p[1]+=.005;
  await c.getByLabel('Joint overrides').fill(JSON.stringify({[id]:p}));
  if(process.env.GAP14_CREATURE_REFINE_CHECK){
    await c.getByLabel('Optional creature weight refinement joint').fill(kind==='spider'?'leg2.L_coxa':'fl_knee');
    await c.getByRole('button',{name:'Propose joints on selected mesh'}).tap();
    await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('weightRefinement')));
    const refinement=JSON.parse(await status.textContent()).weightRefinement;
    assert.ok(refinement.samples.length===3);if(kind==='spider')assert.ok(refinement.changed>0);
    console.log('REFINEMENT preview',kind,JSON.stringify(refinement));
  }
  await c.getByRole('button',{name:'Bind approved rig copy'}).tap();
  await page.waitForFunction(()=>window.__gap14.view().selectedObject?.isSkinnedMesh,{},{timeout:60000});
  const bound=await page.evaluate(kind=>{const v=window.__gap14.view(),m=v.selectedObject,r=v.riggedMeshes.get(m),a=m.geometry.attributes.skinWeight;
   let error=0;for(let i=0;i<a.count;i++)error=Math.max(error,Math.abs(a.getX(i)+a.getY(i)+a.getZ(i)+a.getW(i)-1));
   const bones=r.rig.bones.length, original=!!v.modelRoot.getObjectByName(kind);
   v.stepHistory('undo');const undone=!m.parent;v.stepHistory('redo');return {bones,original,error,undone,redo:!!m.parent};
  },kind);
  assert.ok(bound.bones>=19);assert.ok(bound.original&&bound.undone&&bound.redo);assert.ok(bound.error<1e-5);console.log(kind,report.fit,bound);
  if(process.env.GAP14_CREATURE_DEFORM_CHECK){
   await page.locator('#workspace').selectOption('animate');
   const bone=kind==='spider'?'leg1.L_foot':'fl_foot';
   await page.locator('#rig-bone').selectOption(bone);const character=page.locator('#character');if(!await character.evaluate(e=>e.open))await character.locator('summary').first().tap();
   const weights=()=>page.evaluate(()=>{const m=window.__gap14.view().selectedObject,g=m.geometry;return [...g.attributes.skinWeight.array,...g.attributes.skinIndex.array];});
   const before=await weights();
   await page.locator('#joint-max').selectOption('1');await page.locator('#joint-radius').fill('100');await page.locator('#joint-strength').fill('95');
   await page.locator('[data-view=front]').tap();await page.locator('[data-joint=paint]').tap();
   // Find a visible triangle on the selected object rather than assuming the
   // unrelated source copy occupies the same screen position.
   const hit=await page.evaluate(()=>{const v=window.__gap14.view(),rect=v.canvas.getBoundingClientRect(),{geometry:g}=v.selectedObject;
    for(let y=20;y<rect.height-20;y+=10)for(let x=20;x<rect.width-20;x+=10){
      const point=v.raycaster.ray.direction.clone();point.set(x/rect.width*2-1,1-y/rect.height*2,0);
      v.raycaster.setFromCamera(point,v.camera);
      if(v.raycaster.intersectObject(v.selectedObject,false).length)return {x,y};
    }return null;});
   assert.ok(hit);await page.locator('#viewport-canvas').tap({position:hit});await page.locator('[data-joint=paint]').tap();
   const painted=await weights();assert.notDeepEqual(painted,before);
   await page.locator('[data-joint=undo]').tap();assert.deepEqual(await weights(),before);
   await page.locator('[data-joint=redo]').tap();assert.deepEqual(await weights(),painted);
   const normalization=await page.evaluate(()=>{const v=window.__gap14.view(),m=v.selectedObject,g=m.geometry;let max=0;for(let i=0;i<g.attributes.skinWeight.count;i++){const w=g.attributes.skinWeight;max=Math.max(max,Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1));}return max;});
   assert.ok(normalization<1e-6);
   await page.locator('#joint-limit').fill('35');await page.locator('[data-joint=edit]').tap();
   await page.locator('#rig-rotate-x').fill('120');await page.locator('#rig-rotate-y').fill('0');await page.locator('#rig-rotate-z').fill('0');await page.locator('#rig-apply-rotation').tap();
   const angle=await page.evaluate(()=>{const v=window.__gap14.view(),r=v.riggedMeshes.get(v.selectedObject);return r.bones.get(r.activeBoneId).rotation.x*180/Math.PI;});
   assert.ok(Math.abs(angle-35)<1e-4);
   await page.locator('#rig-keyframe').tap();await page.locator('#animation-time').fill('1');
   await page.locator('#rig-rotate-x').fill('-120');await page.locator('#rig-apply-rotation').tap();await page.locator('#rig-keyframe').tap();
   await page.locator('[data-joint=scan-rig]').tap();await page.waitForFunction(()=>document.querySelector('#joint-scan-info').textContent.includes('sampled poses show strain'),{},{timeout:60000});
   console.log('DEFORM',kind,{normalization,angle,report:await page.locator('#joint-scan-info').textContent()});
   const current=await page.evaluate(()=>{const v=window.__gap14.view(),m=v.selectedObject;return {name:m.name,tracks:v.riggedMeshes.get(m).tracks.size};});
   await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').evaluate(e=>e.click());await page.waitForFunction(()=>window.lastExport?.name.endsWith('.scultaproject'));
   const saved=await page.evaluate(()=>window.lastExport);await writeFile(out+'/'+kind+'-weighted.scultaproject',Buffer.from(saved.data,'base64'));
   await page.evaluate(async saved=>window.onNativeImport(saved.name,saved.mime,saved.data),saved);
   await page.waitForFunction(()=>window.__gap14.view().riggedMeshes.size>0&&!window.__gap14.busy());
   await page.evaluate(name=>{const v=window.__gap14.view(),m=[...v.riggedMeshes.keys()].find(m=>m.name===name)??[...v.riggedMeshes.keys()].at(-1);v.selectObject(m.uuid);},current.name);
   const restoredWeights=await weights(),n=painted.length/2;assert.equal(restoredWeights.length,painted.length);
   const restoredMax=Math.max(...restoredWeights.slice(0,n).map((w,i)=>Math.abs(w-painted[i])));
   assert.ok(restoredMax<1e-6);assert.deepEqual(restoredWeights.slice(n),painted.slice(n));
   console.log('WEIGHTS REOPEN',kind,restoredMax);
   const reopened=await page.evaluate(id=>{const v=window.__gap14.view(),r=v.riggedMeshes.get(v.selectedObject);return {limit:r.bones.get(id).userData.limit,tracks:r.tracks.size};},bone);
   assert.equal(reopened.limit,35);assert.equal(reopened.tracks,current.tracks);
   await page.evaluate(()=>window.lastExport=null);await page.locator('#export-format').selectOption('glb');await page.locator('#export-button').evaluate(e=>e.click());await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'));const glb=await page.evaluate(()=>window.lastExport);await writeFile(out+'/'+kind+'-weighted.glb',Buffer.from(glb.data,'base64'));
  }
 }
 assert.deepEqual(errors,[]);console.log('PASS creature proposal + bind + preserve original + main undo/redo');
}finally{await browser.close();server.close();}
