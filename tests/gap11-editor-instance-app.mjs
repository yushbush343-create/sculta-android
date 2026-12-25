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
 // Observe actual application scene objects at Three's scene boundary.
 await page.evaluate(async()=>{
   const T=await import('/vendor/three/build/three.module.js'),add=T.Scene.prototype.add;
   T.Scene.prototype.add=function(...nodes){
    for(const group of nodes)if(group.userData?.scultaProcedural?.instancePreview){
      window.pgLiveGroup=group;window.pgWindUniforms=[];
      for(const item of group.children){
        const material=item.material;
        if(material.userData?.pgTestObserved)continue;
        material.userData.pgTestObserved=true;const compile=material.onBeforeCompile;
        material.onBeforeCompile=function(shader,...rest){compile.call(this,shader,...rest);if(shader.uniforms.pgWindStrength)window.pgWindUniforms.push(shader.uniforms.pgWindStrength);};
      }
    }
    return add.apply(this,nodes);
   };
   const update=T.PerspectiveCamera.prototype.updateMatrixWorld;
   T.PerspectiveCamera.prototype.updateMatrixWorld=function(...args){if(this.aspect>0)window.pgCamera=this;return update.apply(this,args);};
 });
 const select=panel.getByLabel('Procedural presets',{exact:true}),button=name=>panel.getByRole('button',{name,exact:true});
 await select.selectOption({label:'Instanced woodland preview'});await button('Load preset').click();await button('Preview').click();
 await page.waitForFunction(()=>document.querySelector('.pg-status').textContent.includes('Preview ready'),{},{timeout:50000});
 await page.waitForFunction(()=>window.pgLiveGroup&&window.pgCamera&&window.pgWindUniforms.length>0);
 const stats=await page.evaluate(()=>({triangles:pgLiveGroup.children.filter(o=>o.visible).reduce((a,o)=>a+o.count*o.geometry.index.count/3,0),count:pgLiveGroup.children.filter(o=>o.isInstancedMesh).reduce((a,o)=>a+o.count,0),parts:pgLiveGroup.children.length,wind:pgWindUniforms[0].value,allInstanced:pgLiveGroup.children.every(o=>o.isInstancedMesh)}));
 assert.ok(stats.triangles>0&&stats.count>0&&stats.allInstanced);
 await page.locator('#pg-instance-lod').check();await page.evaluate(()=>{pgCamera.position.set(160,120,180);pgCamera.updateMatrixWorld();});
 await page.waitForFunction(()=>pgLiveGroup.children.some(o=>o.visible&&o.userData.pgBillboard),{},{timeout:50000});
 const billboard=await page.evaluate(()=>({count:pgLiveGroup.children.filter(o=>o.visible&&o.userData.pgBillboard).reduce((a,o)=>a+o.count,0),triangles:pgLiveGroup.children.filter(o=>o.visible&&o.geometry?.index).reduce((a,o)=>a+o.count*o.geometry.index.count/3,0)}));
 assert.ok(billboard.count>0&&billboard.triangles<stats.triangles);
 await page.locator('#pg-instance-lod').uncheck();await page.waitForFunction(()=>!pgLiveGroup.children.some(o=>o.visible&&o.userData.pgBillboard));
 await page.evaluate(()=>{const e=document.querySelector('#pg-instance-wind');e.value='1';e.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.waitForFunction(()=>pgWindUniforms.some(u=>u.value===1));
 await page.evaluate(()=>{const e=document.querySelector('#pg-instance-wind');e.value='0';e.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.waitForFunction(()=>pgWindUniforms.every(u=>u.value===0));
 await page.locator('#pg-clear-preview').click();assert.equal(await page.evaluate(()=>pgLiveGroup.parent===null),true);
 // Deliberately request ZIP during the same task as Bake (before the worker can respond).
 await page.evaluate(()=>{const root=document.querySelector('#pg-root');[...root.querySelectorAll('button')].find(b=>b.textContent==='Bake').click();document.querySelector('#pg-export-roblox').click();});
 assert.equal(await page.evaluate(()=>!document.querySelector('#pg-root progress').hidden),true,'ZIP attempt cancelled the active bake.');
 await page.waitForFunction(()=>document.querySelector('#preview-state').textContent==='LIVE VIEWPORT'&&document.querySelector('#pg-root progress').hidden&&document.querySelector('#inspector-output').textContent.includes('Procedural'),{},{timeout:50000});
 await page.locator('#pg-stud-scale').fill('2');await page.locator('#pg-export-roblox').click();
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.zip'),{},{timeout:50000});
 const zip=Buffer.from(await page.evaluate(()=>window.lastExport.data),'base64');
 assert.equal(zip.readUInt32LE(0),0x04034b50);
 const files={};for(let at=0;zip.readUInt32LE(at)===0x04034b50;){
   const size=zip.readUInt32LE(at+18),name=zip.subarray(at+30,at+30+zip.readUInt16LE(at+26)).toString('utf8'),base=at+30+zip.readUInt16LE(at+26)+zip.readUInt16LE(at+28);
   files[name]=zip.subarray(base,base+size);at=base+size;
 }
 for(const name of ['Procedural.glb','Manifest.json','Graph.json','README.txt','PlaceImported.luau'])assert.ok(files[name]?.length,name);
 const manifest=JSON.parse(files['Manifest.json']),graph=JSON.parse(files['Graph.json']);
 assert.equal(manifest.studsPerUnit,2);assert.equal(graph.output[1],'instances');assert.equal(manifest.parts.reduce((a,p)=>a+p.triangles,0),stats.triangles);
 assert.equal(files['Procedural.glb'].toString('ascii',0,4),'glTF');
 await page.locator('#export-format').selectOption('glb');await page.evaluate(()=>{window.lastExport=null});await page.locator('#export-button').click();
 await page.waitForFunction(()=>window.lastExport?.name.endsWith('.glb'));
 const baked=Buffer.from(await page.evaluate(()=>window.lastExport.data),'base64');
 const json=JSON.parse(baked.subarray(20,20+baked.readUInt32LE(12)).toString('utf8'));
 assert.equal(json.meshes.reduce((a,m)=>a+m.primitives.reduce((n,p)=>n+json.accessors[p.indices].count/3,0),0),stats.triangles);
 console.log(JSON.stringify({stats,billboard,bakedTriangles:stats.triangles,zipBytes:zip.length,glbBytes:baked.length,files:Object.keys(files)},null,2));
 const {writeFile}=await import('node:fs/promises');await writeFile('/tmp/g11/pg-native-woodland.zip',zip);
 assert.deepEqual(errors,[]);
 console.log('Real app instanced preview, distance LOD, shader wind/restore, exact bake and native Roblox ZIP passed.');
}finally{await browser.close();server.close();}
