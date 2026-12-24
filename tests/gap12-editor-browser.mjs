import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/asset-library.css"><style>body{margin:6px;background:#14252a;color:#e7f1ee;font:14px sans-serif}button,input,select{border:1px solid #668887;background:#263b41;color:#e8f6ef;border-radius:5px}</style><details><summary>Asset library</summary><div id="app"></div></details><script type="module">
import {mountAssetLibrary} from '/js/asset-library-editor.mjs';
import {openAssetLibrary} from '/js/asset-library-store.mjs';
import {createRevision,hashBytes} from '/js/asset-library-contract.mjs';
const store=await openAssetLibrary({name:'editor-test'}),canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d');ctx.fillStyle='#81cfc2';ctx.fillRect(0,0,32,32);
const image=new Uint8Array(await (await new Promise(r=>canvas.toBlob(r))).arrayBuffer()),hash=await hashBytes(image);
const raw=new Uint8Array([4,5,6]),rawHash=await hashBytes(raw);
const blobs=new Map([[hash,image],[rawHash,raw]]);
const make=async(i)=>createRevision({assetId:'asset-'+i,name:'Asset '+String(i).padStart(3,'0'),kind:i%2?'mesh':'material',collection:i%3?'Props':'Rooms',tags:i%10?['wood']:['metal'],blobs:[{hash,size:image.length,mime:'image/png',role:'thumbnail'},{hash:rawHash,size:raw.length,mime:'application/octet-stream',role:'assembly'}],dependencies:[],metadata:{},license:'CC0',provenance:{}});
for(let i=0;i<65;i++){const m=await make(i);await store.saveRevision(m,blobs,{expectedHead:null});if(i%5===0)await store.updateAssetMetadata(m.assetId,{favorite:true});}
window.blobReads=0;window.previewReads=0;window.inserted=[];window.exported=[];window.store=store;window.linked=[];window.linkChanges=0;
window.editor=mountAssetLibrary(document.querySelector('#app'),{
 query:({search,...p})=>store.list({...p,query:search}),
 preview:async(item,{signal})=>{previewReads++;await new Promise(r=>setTimeout(r,10));if(signal.aborted)return;const m=await store.getRevision(item.headRevisionId);const b=m.blobs.find(x=>x.role==='thumbnail');blobReads++;return new Blob([await store.getBlob(b.hash)],{type:'image/png'})},
 insert:item=>inserted.push(item.assetId),
 insertLinked:item=>{linked.push({assetId:item.assetId,revisionId:item.revisionId,instanceId:'fixture-link'});return true;},
 currentLinks:()=>linked,
 makeCurrentLinksUnique:()=>{linkChanges++;linked=[];return true;},
 addDependency:async(item,entry)=>{const old=await store.getRevision(item.headRevisionId);const dep=await store.getRevision(entry.revisionId);if(!dep||dep.assetId!==entry.assetId)throw Error('Wrong dependency revision');const next=await createRevision({...old,parentRevisionId:old.revisionId,dependencies:[...old.dependencies,entry],createdAt:new Date(Date.now()+1000).toISOString()});return (await store.saveRevision(next,new Map(),{expectedHead:old.revisionId})).asset;},
 updateMetadata:async(item,b)=>{if('favorite'in b)return store.updateAssetMetadata(item.assetId,b);const old=await store.getRevision(item.headRevisionId);const next=await createRevision({...old,...b,parentRevisionId:old.revisionId,createdAt:new Date(Date.now()+2000).toISOString()});return(await store.saveRevision(next,new Map(),{expectedHead:old.revisionId})).asset;},history:item=>store.listRevisions(item.assetId),dependencies:async item=>({missing:[],manifests:[await store.getRevision(item.headRevisionId)]}),verify:async()=>({present:[hash],missing:[]}),recover:async()=>({present:[hash],recovered:[],missing:[]}),usage:()=>store.usage(),setQuota:n=>store.setQuota(n),exportPackage:item=>exported.push(item.assetId)
});
</script>`;
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end(html);return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type',extname(path)==='.css'?'text/css':'text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.editor);assert.equal(await page.evaluate(()=>previewReads),0);await page.getByText('Asset library',{exact:true}).first().click();
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===24);
 assert.match(await page.getByLabel('Asset page').textContent(),/1–24 of 65/);
 await page.waitForFunction(()=>document.querySelectorAll('.al-thumb img').length===24);
 assert.equal(await page.evaluate(()=>blobReads),24);
 await button('Next').click();await page.waitForFunction(()=>document.querySelector('[aria-label="Asset page"]').textContent.includes('25–48'));
 assert.ok(await page.evaluate(()=>blobReads)<=48);
 await page.getByLabel('Favorites only').check();await page.waitForFunction(()=>document.querySelector('[aria-label="Asset page"]').textContent.includes('of 13'));
 await page.getByLabel('Asset search').fill('Asset 020');await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===1);
 await button('Select Asset 020').tap();await button('Open assembly').tap();assert.deepEqual(await page.evaluate(()=>inserted),['asset-20']);
 await button('Export asset package').tap();assert.deepEqual(await page.evaluate(()=>exported),['asset-20']);
 await button('Insert pinned link').tap();
 await page.waitForFunction(()=>linked.length===1);
 const linkedRevision=await page.evaluate(()=>linked[0].revisionId);
 assert.match(linkedRevision,/^[a-f0-9]{64}$/);
 await page.getByText('Current scene links',{exact:true}).tap();await button('Inspect current links').tap();await page.waitForFunction(()=>document.querySelector('.al-save .al-report')?.textContent.includes('fixture-link'));
 await button('Make current links unique').tap();await page.waitForFunction(()=>linkChanges===1&&linked.length===0);
 await page.getByText('Manage pinned dependencies',{exact:true}).tap();
 assert.equal(await page.getByLabel('Copy asset ID').inputValue(),'asset-20');
 assert.equal(await page.getByLabel('Copy current revision hash').inputValue(),linkedRevision);
 await page.getByLabel('Dependency asset ID').fill('asset-21');
 await page.getByLabel('Dependency revision hash').fill('wrong');
 await button('Add pinned dependency').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status')?.textContent.includes('exact revision hash'));
 const dependencyRevision=await page.evaluate(async()=>(await store.getAsset('asset-21')).headRevisionId);
 await page.getByLabel('Dependency revision hash').fill(dependencyRevision);
 await button('Add pinned dependency').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status')?.textContent.includes('Pinned dependency added'));
 const saved=await page.evaluate(async()=>store.getRevision((await store.getAsset('asset-20')).headRevisionId));
 assert.equal(saved.parentRevisionId,linkedRevision);assert.deepEqual(saved.dependencies,[{assetId:'asset-21',revisionId:dependencyRevision,role:'assembly'}]);
 await page.getByText('License and provenance',{exact:true}).tap();
 await page.getByLabel('Revision license').fill('CC-BY-4.0');
 await button('Set license and provenance').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status')?.textContent.includes('Confirm the rights'));
 await page.getByLabel('Revision provenance').fill('Fixture creator original work');
 await page.getByLabel('Revision rights confirmation').check();
 await button('Set license and provenance').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status')?.textContent.includes('License and provenance saved'));
 const licensed=await page.evaluate(async()=>store.getRevision((await store.getAsset('asset-20')).headRevisionId));
 assert.equal(licensed.parentRevisionId,saved.revisionId);assert.equal(licensed.license,'CC-BY-4.0');assert.equal(licensed.provenance.source,'Fixture creator original work');


 await button('Revision history').tap();await page.waitForFunction(()=>document.querySelector('.al-detail .al-report')?.textContent.includes('Current revision'));
 await button('Inspect dependencies').tap();await page.waitForFunction(()=>document.querySelector('.al-detail .al-report')?.textContent.includes('missing · 0'));
 await button('Check integrity').tap();await page.waitForFunction(()=>document.querySelector('.al-detail .al-report')?.textContent.includes('present · 1'));
 await button('Check local recovery').tap();await page.waitForFunction(()=>document.querySelector('.al-detail .al-report')?.textContent.includes('recovered · 0'));
 await page.getByLabel('Storage quota MiB').fill('2');await button('Set storage quota').tap();await page.waitForFunction(()=>document.querySelector('.al-quota')?.textContent.includes('2.0 MiB'));
 await button('Remove favorite').tap();await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===0);
 await page.getByLabel('Favorites only').uncheck();await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===1);
 await page.getByLabel('Asset search').fill('');await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===24);
 await page.evaluate(()=>window.dispatchEvent(new Event('sculta-native-pause')));const reads=await page.evaluate(()=>blobReads);await page.waitForTimeout(300);assert.ok(await page.evaluate(()=>blobReads)<=reads+1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);assert.deepEqual(errors,[]);
 if(process.argv[2])await page.screenshot({path:process.argv[2],fullPage:true});
 console.log('Actual IndexedDB editor mobile test: 65 assets, paged 24 lazy image blobs, filter/favorite, insert/export callbacks, revision/dependency/recovery, quota and pause cancellation passed.');
}finally{await browser.close();server.close();}
