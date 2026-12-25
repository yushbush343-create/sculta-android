import {createServer,request} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {createAssetLibraryServer} from '../asset-library-server/server.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const data=await mkdtemp(join(tmpdir(),'gap12-browser-server-')),token='a'.repeat(48);
const backend=await createAssetLibraryServer({root:data,accounts:[{id:'alice',token}]});
const root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/v1/')){
   const u=new URL(req.url,backend.url),p=request(u,{method:req.method,headers:req.headers},upstream=>{res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res)});
   p.on('error',()=>res.writeHead(502).end());req.pipe(p);return;
  }
  const path=resolve(root,'.'+url.pathname.replace(/\/$/,'/index.html?workspace=all'));if(!path.startsWith(root+'/'))throw Error('path');
  const b=await readFile(path);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg'})[extname(path)]??'application/octet-stream');res.end(b);
 }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const baseUrl='http://127.0.0.1:'+server.address().port;
try{
 const a=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),b=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const pa=await a.newPage(),pb=await b.newPage();for(const page of [pa,pb])page.on('dialog',d=>d.accept());
 const prepare=async page=>{await page.goto(baseUrl+'/index.html?workspace=all');await page.waitForFunction(()=>['LIVE VIEWPORT','BUILD SUCCESS'].includes(document.querySelector('#preview-state')?.textContent),{},{timeout:60000});};
 await prepare(pa);await prepare(pb);
 async function setup(page){await page.evaluate(async({token})=>{
  const {openAssetLibrary}=await import('/js/asset-library-store.mjs'),{createAssetSyncClient,openAssetSyncJournal,createAssetSyncSession}=await import('/js/asset-library-sync.mjs'),{createRevision,hashBytes,createAssetId}=await import('/js/asset-library-contract.mjs');
  const library=await openAssetLibrary({name:'gap12-two-device'}),client=createAssetSyncClient({baseUrl:location.origin,token});const identity=await client.me();
  const journal=await openAssetSyncJournal({name:'gap12-two-device-journal',scope:location.origin+'|'+identity.account});
  window.fixture={library,journal,client,session:createAssetSyncSession({library,journal,client}),createRevision,hashBytes,createAssetId};
 },{token})}
 await setup(pa);await setup(pb);
 const initial=await pa.evaluate(async()=>{const f=window.fixture,bytes=new Uint8Array([1,2,3,4]),h=await f.hashBytes(bytes),m=await f.createRevision({assetId:f.createAssetId(),name:'Two device prop',kind:'prop',blobs:[{hash:h,size:4,mime:'application/octet-stream',role:'scene'}]});await f.library.saveRevision(m,new Map([[h,bytes]]));await f.session.queue(m.revisionId,{allowUpload:true});await f.session.push();return m});
 await pb.evaluate(async()=>window.fixture.session.pull());
 const m2=await pa.evaluate(async m=>{const f=window.fixture,v=await f.createRevision({...m,name:'Device A',parentRevisionId:m.revisionId});await f.library.saveRevision(v);await f.session.queue(v.revisionId,{allowUpload:true});await f.session.push();return v},initial);
 const m3=await pb.evaluate(async m=>{const f=window.fixture,v=await f.createRevision({...m,name:'Device B',parentRevisionId:m.revisionId});await f.library.saveRevision(v);await f.session.queue(v.revisionId,{allowUpload:true});return v},initial);
 await b.setOffline(true);assert(await pb.evaluate(async()=>{try{await window.fixture.session.push();return false}catch{return true}}));await b.setOffline(false);
 await prepare(pb);await setup(pb);
 const res=await pb.evaluate(async({m2,m3,initial})=>{const f=window.fixture;const before=await f.session.status();await f.session.push();await f.session.pull();let got=await f.library.getRevision(m2.revisionId),local=await f.library.getRevision(m3.revisionId);
  const hash=initial.blobs[0].hash;
  // corrupt the on-disk IndexedDB asset bytes, then pull authorized hash-verified recovery.
  await new Promise((resolve,reject)=>{const req=indexedDB.open('gap12-two-device');req.onsuccess=()=>{const db=req.result,tx=db.transaction('blobs','readwrite');tx.objectStore('blobs').put({hash,size:4,data:new Uint8Array([9,9,9,9]).buffer},hash);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=reject};req.onerror=reject});
  let corrupted=false;try{await f.library.getBlob(hash)}catch{corrupted=true}
  await f.session.pull();const restored=Array.from(await f.library.getBlob(hash));
  return {pendingBefore:before.pending.length,remote:got.name,local:local.name,corrupted,restored,conflicts:(await f.session.status()).conflicts,account:(await f.client.me()).account};
 },{m2,m3,initial});
 assert.equal(res.pendingBefore,2);assert.equal(res.remote,'Device A');assert.equal(res.local,'Device B');assert.equal(res.account,'alice');assert(res.corrupted);assert.deepEqual(res.restored,[1,2,3,4]);assert(res.conflicts.some(c=>c.revisionId===m3.revisionId));
 // Actual editor controls verify signed in account, and reject wrong claimed account.
 await pa.locator('#complete-library > summary').click();await pa.locator('.al-sync > summary').click();
 await pa.getByLabel('Sync server URL').fill(baseUrl);await pa.getByLabel('Sync account',{exact:true}).fill('wrong');await pa.getByLabel('Sync access token').fill(token);
 await pa.getByRole('button',{name:'Connect library',exact:true}).click();await pa.waitForFunction(()=>document.querySelector('.al-sync .al-status')?.textContent.includes('failed'));
 await pa.getByLabel('Sync account',{exact:true}).fill('alice');await pa.getByLabel('Sync access token').fill(token);await pa.getByRole('button',{name:'Connect library',exact:true}).click();await pa.waitForFunction(()=>document.querySelector('.al-sync .al-status')?.textContent.includes('Connected: alice'));
 // Exercise live UI save/push, second device pull and sharing grant.
 const section=pa.locator('#complete-library-root');await section.getByText('Save complete current scene',{exact:true}).click();await section.locator('details.al-save input').first().fill('Live editor assembly');await section.getByRole('button',{name:'Save asset',exact:true}).click();
 await pa.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(x=>x.textContent.includes('Live editor assembly')),{},{timeout:60000});
 await section.locator('.al-card').filter({hasText:'Live editor assembly'}).click();await section.getByRole('button',{name:'Push selected revision',exact:true}).click();
 await pa.waitForFunction(()=>document.querySelector('.al-sync .al-report')?.textContent.includes('Upload result'),{},{timeout:60000});
 await pb.locator('#complete-library > summary').click();await pb.locator('.al-sync > summary').click();await pb.getByLabel('Sync server URL').fill(baseUrl);await pb.getByLabel('Sync account',{exact:true}).fill('alice');await pb.getByLabel('Sync access token').fill(token);await pb.getByRole('button',{name:'Connect library',exact:true}).click();await pb.waitForFunction(()=>document.querySelector('.al-sync .al-status')?.textContent.includes('Connected: alice'));
 await pb.getByRole('button',{name:'Pull authorized assets',exact:true}).click();await pb.waitForFunction(()=>[...document.querySelectorAll('#complete-library-root .al-card')].some(x=>x.textContent.includes('Live editor assembly')),{},{timeout:60000});
 console.log(JSON.stringify(res),'Actual editor account rejection, connection, assembly push and independent-context pull passed');
}finally{await browser.close();await new Promise(r=>server.close(r));await backend.close();await rm(data,{recursive:true,force:true})}
