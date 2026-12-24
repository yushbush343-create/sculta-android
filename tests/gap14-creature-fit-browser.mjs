import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {getGap5Fixtures} from './fixtures/gap5-fixtures.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));if(!p.startsWith(root+'/'))throw Error();const data=await readFile(p);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(p)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{window.NativeBridge={saveExport(){},chooseImport(){},ready(){}};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await page.waitForFunction(()=>window.__gap14&&document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/),{},{timeout:120000});
 const panel=page.locator('#gap14-panel');await page.locator('#workspace').selectOption('all');
 if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().tap();
 const c=panel.locator('details').filter({has:page.locator('summary',{hasText:'Characters & cleanup'})}).first();
 if(!await c.evaluate(e=>e.open))await c.locator('summary').first().tap();
 for(const kind of ['quadruped','spider']){
  const {mesh}=getGap5Fixtures()[kind];
  // Actual in-editor insertion of static fixture geometry with no original rig data.
  await page.evaluate(async({name,positions,indices})=>{
   const T=await import('/vendor/three/build/three.module.js');
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();
   const m=new T.Mesh(g,new T.MeshStandardMaterial({color:0x939aab}));m.name=name;
   window.__gap14.insertMesh(m);
   const v=window.__gap14.view();v.selectObject(m.uuid);
  },{name:kind,positions:[...mesh.positions],indices:[...mesh.indices]});
  await c.getByLabel('Skeleton type').selectOption('creature');await c.getByLabel('Creature template').selectOption(kind);await c.getByLabel('Joint overrides').fill('{}');
  await c.getByRole('button',{name:'Propose joints on selected mesh'}).tap();
  const status=c.locator('pre');await page.waitForFunction(()=>[...document.querySelectorAll('#gap14-root pre')].some(x=>x.textContent.includes('footSurfaceMean')),{},{timeout:30000});
  const report=JSON.parse(await status.textContent());assert.ok(report.fit.accepted);assert.equal(report.fit.contacts,kind==='spider'?8:4);
  const id=kind==='spider'?'leg1.L_foot':'fl_foot',p=report.joints[id].slice();p[1]+=.005;
  await c.getByLabel('Joint overrides').fill(JSON.stringify({[id]:p}));
  await c.getByRole('button',{name:'Bind approved rig copy'}).tap();
  await page.waitForFunction(()=>window.__gap14.view().selectedObject?.isSkinnedMesh,{},{timeout:60000});
  const bound=await page.evaluate(kind=>{const v=window.__gap14.view(),m=v.selectedObject,r=v.riggedMeshes.get(m),a=m.geometry.attributes.skinWeight;
   let error=0;for(let i=0;i<a.count;i++)error=Math.max(error,Math.abs(a.getX(i)+a.getY(i)+a.getZ(i)+a.getW(i)-1));
   const bones=r.rig.bones.length, original=!!v.modelRoot.getObjectByName(kind);
   v.stepHistory('undo');const undone=!m.parent;v.stepHistory('redo');return {bones,original,error,undone,redo:!!m.parent};
  },kind);
  assert.ok(bound.bones>=19);assert.ok(bound.original&&bound.undone&&bound.redo);assert.ok(bound.error<1e-5);console.log(kind,report.fit,bound);
 }
 assert.deepEqual(errors,[]);console.log('PASS creature proposal + bind + preserve original + main undo/redo');
}finally{await browser.close();server.close();}
