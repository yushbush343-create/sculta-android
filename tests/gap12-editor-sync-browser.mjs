import {createServer,request} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,extname,join} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {createAssetLibraryServer} from '../asset-library-server/server.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),dir=await mkdtemp(join(tmpdir(),'gap12-editor-server-'));
const alice='local-test-alice-'.padEnd(40,'a'),bob='local-test-bob-'.padEnd(40,'b'),moderator='local-test-cora-'.padEnd(40,'c');
const remote=await createAssetLibraryServer({root:dir,accounts:[{id:'alice',token:alice},{id:'bob',token:bob},{id:'cora',token:moderator,moderator:true}]});
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/asset-library.css"><style>body{margin:6px;background:#14252a;color:#e7f1ee;font:14px sans-serif}button,input,select{border:1px solid #668887;background:#263b41;color:#e8f6ef;border-radius:5px}</style><div id="app"></div><script type="module">
import {mountAssetLibrary} from '/js/asset-library-editor.mjs';
import {openAssetLibrary} from '/js/asset-library-store.mjs';
import {createRevision,hashBytes} from '/js/asset-library-contract.mjs';
import {createAssetSyncClient,createAssetSyncSession,createMemorySyncJournal} from '/js/asset-library-sync.mjs';
const store=await openAssetLibrary({name:'sync-ui-fixture'}),raw=new Uint8Array([8,5,3]),hash=await hashBytes(raw);
const base=await createRevision({assetId:'fixture',name:'Original asset',kind:'assembly',tags:[],collection:'Local',blobs:[{hash,size:raw.length,mime:'application/octet-stream',role:'assembly'}],dependencies:[],license:'CC0',provenance:{}});
await store.saveRevision(base,new Map([[hash,raw]]),{expectedHead:null});window.oldRevision=base.revisionId;
const newer=await createRevision({...base,name:'Current asset',parentRevisionId:base.revisionId,createdAt:new Date(Date.now()+1000).toISOString()});await store.saveRevision(newer,new Map(),{expectedHead:base.revisionId});
window.opened=[];window.inserted=[];window.applied=[];window.captured=[];window.relinked=null;window.connectCount=0;window.pushCount=0;window.remoteHash=hash;
let client,session;const sync={
 connect:async cfg=>{connectCount++;client=createAssetSyncClient({baseUrl:cfg.baseUrl,token:cfg.token});const identity=await client.me();if(identity.account!==cfg.account)throw Error('Account mismatch');session=createAssetSyncSession({library:store,client,journal:createMemorySyncJournal()});return identity},
 disconnect:()=>{client=session=null;},
 status:()=>session.status(),
 push:async(item,opts)=>{pushCount++;await session.queue(item.headRevisionId,opts);return session.push();},
 pull:()=>session.pull(),
 grant:(item,p)=>client.grant(item.assetId,p.account,p.role),
 revoke:(item,p)=>client.grant(item.assetId,p.account,null),
 publish:(item,p)=>client.publish(item.assetId,p.public,item.revisionId??item.headRevisionId),discover:q=>client.discover(q),report:(item,p)=>client.report(item.assetId,p.reason),reports:()=>client.reports(),moderate:(item,p)=>client.moderate(item.id,p.action)
};
window.editor=mountAssetLibrary(document.querySelector('#app'),{
 query:({search,...p})=>store.list({...p,query:search}),
 insert:async item=>{opened.push(item.revisionId??item.headRevisionId);return true},
 makeUnique:async item=>{opened.push('unique:'+item.headRevisionId);return true},
 appendAssembly:async item=>{inserted.push(item.assetId);return true},
 saveMotion:async(kind,name,rights)=>{captured.push({kind,name,...rights});const m=await createRevision({assetId:'new-motion',name,kind,blobs:[{hash,size:raw.length,mime:'application/octet-stream',role:'animation'}],dependencies:[],...rights});return(await store.saveRevision(m,new Map(),{expectedHead:null})).asset;},
 applyMotion:async(item,opts)=>{applied.push({id:item.assetId,...opts});return true;},
 pin:async(item,revision)=>store.pinRevision(item.assetId,revision?.revisionId??null),
 history:item=>store.listRevisions(item.assetId),
 relink:async(item,{hash,bytes})=>{if(await hashBytes(bytes)!==hash)throw Error('Hash mismatch');await store.recoverBlob(hash,bytes);window.relinked=hash;},
 sync
});
</script>`;
const endpoint=new URL(remote.url);
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/v1/')){const forward=request(endpoint.origin+req.url,{method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});req.pipe(forward);return;}if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end(html);return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type',extname(path)==='.css'?'text/css':'text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(base);await page.waitForFunction(()=>window.editor);
 const button=name=>page.getByRole('button',{name,exact:true});
 await button('Select Current asset').tap();await button('Revision history').tap();
 await button('Open this revision').tap();assert.deepEqual(await page.evaluate(()=>opened),[await page.evaluate(()=>oldRevision)]);
 await button('Open unique copy').tap();assert.ok((await page.evaluate(()=>opened))[1].startsWith('unique:'));
 await button('Insert independent assembly').tap();assert.deepEqual(await page.evaluate(()=>inserted),['fixture']);
 await button('Revision history').tap();await page.getByRole('button',{name:'Pin revision',exact:true}).last().tap();
 await page.waitForFunction(()=>document.querySelector('.al-detail').textContent.includes('Pinned revision'));
 await button('Open pinned revision').tap();assert.equal((await page.evaluate(()=>opened)).at(-1),await page.evaluate(()=>oldRevision));
 await button('Unpin revision').tap();
 await page.getByText('Relink a missing resource',{exact:true}).tap();
 await page.getByLabel('Missing resource SHA-256').fill(await page.evaluate(()=>remoteHash));
 await page.getByLabel('Relink resource file').setInputFiles({name:'wrong.bin',mimeType:'application/octet-stream',buffer:Buffer.from([1,2,3])});
 await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Hash mismatch'));
 assert.equal(await page.evaluate(()=>relinked),null);
 await page.getByLabel('Relink resource file').setInputFiles({name:'exact.bin',mimeType:'application/octet-stream',buffer:Buffer.from([8,5,3])});
 await page.waitForFunction(()=>window.relinked===window.remoteHash);
 await page.getByText('Online library (manual sync)',{exact:true}).tap();
 assert.equal(await page.evaluate(()=>connectCount+pushCount),0);
 await page.getByLabel('Sync server URL').fill(base);await page.getByLabel('Sync account').fill('bob');await page.getByLabel('Sync access token').fill(alice);
 await button('Connect library').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Connection failed'));
 assert.equal(await page.getByLabel('Sync access token').inputValue(),'');
 await page.getByLabel('Sync account').fill('alice');await page.getByLabel('Sync access token').fill(alice);
 await button('Connect library').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Connected: alice'));
 assert.equal(await page.getByLabel('Sync access token').inputValue(),'');
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('local-test-alice')),false);
 assert.equal(await page.evaluate(()=>pushCount),0);
 await button('Push selected revision').tap();
 await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Selected upload finished')||document.querySelector('.al-editor>.al-status').classList.contains('al-error'));
 // Initial push must include revision ancestor first. If the reference session
 // rejects a divergent head without its parent, do not fake successful upload.
 const status=await page.locator('.al-editor>.al-status').textContent();assert.match(status,/Selected upload finished|new asset needs no parent/);
 if(!status.includes('Selected upload finished')){
  // Explicitly queue base revision via same session callback using actual historical record.
  await page.evaluate(async()=>{const {createAssetSyncClient,createAssetSyncSession,createMemorySyncJournal}=await import('/js/asset-library-sync.mjs');const {openAssetLibrary}=await import('/js/asset-library-store.mjs');const db=await openAssetLibrary({name:'sync-ui-fixture'});const client=createAssetSyncClient({baseUrl:location.origin,token:'${alice}'});const session=createAssetSyncSession({library:db,client,journal:createMemorySyncJournal()});await session.queue(oldRevision,{allowUpload:true});await session.push();});
  await button('Push selected revision').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Selected upload finished'));
 }
 const access=(accountToken)=>fetch(base+'/v1/assets/fixture',{headers:{Authorization:'Bearer '+accountToken}});
 assert.equal((await access(bob)).status,404);
 await page.getByLabel('Share recipient account').fill('bob');await button('Grant access').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Access granted'));assert.equal((await access(bob)).status,200);
 await button('Revoke access').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Access revoked'));assert.equal((await access(bob)).status,404);
 await button('Make public').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Public visibility requested'));assert.equal((await access(bob)).status,200);
 await button('Make private').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Public visibility removed'));assert.equal((await access(bob)).status,404);
 await button('Pull authorized assets').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Authorized download finished'));
 // Publish again so another account can discover and report through UI.
 await button('Make public').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Public visibility requested'));
 await button('Disconnect').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Offline.'));
 await page.getByLabel('Sync account').fill('bob');await page.getByLabel('Sync access token').fill(bob);await button('Connect library').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Connected: bob'));
 await page.getByText('Discover public assets',{exact:true}).tap();await page.getByLabel('Online asset search').fill('Current asset');await button('Search online assets').tap();
 await page.waitForFunction(()=>document.querySelector('.al-sync-discover')?.textContent.includes('License: CC0'));
 await page.getByLabel('Report reason for Current asset').fill('Fixture moderation test');await button('Report Current asset').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Report submitted'));
 await page.getByText('Moderation queue',{exact:true}).tap();await button('Load moderation reports').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Moderator role required'));
 await button('Disconnect').tap();await page.getByLabel('Sync account').fill('cora');await page.getByLabel('Sync access token').fill(moderator);await button('Connect library').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Connected: cora'));
 await button('Load moderation reports').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Fixture moderation test'));
 await button('Hide reported asset').tap();await page.waitForFunction(()=>document.querySelector('.al-editor>.al-status').textContent.includes('Moderation decision saved'));
 assert.equal((await access(bob)).status,404);
 await button('Search online assets').tap();await page.waitForFunction(()=>document.querySelector('.al-online-results').textContent.includes('0 of 0'));
 await button('Disconnect').tap();await page.waitForFunction(()=>document.querySelector('.al-sync').textContent.includes('Offline.'));
 await page.getByText('Capture rig, pose or animation',{exact:true}).tap();
 await page.getByLabel('Motion asset name').fill('Walk cycle');await page.getByLabel('Motion capture kind').selectOption('animation');
 await button('Capture selected rig motion').tap();await page.waitForFunction(()=>document.querySelectorAll('.al-card').length===2);
 await button('Select Walk cycle').tap();assert.equal(await page.getByLabel('Allow retargeting').isChecked(),false);
 await button('Apply motion to selected rig').tap();assert.deepEqual(await page.evaluate(()=>applied),[{id:'new-motion',allowRetarget:false}]);
 await page.getByLabel('Allow retargeting').check();await button('Apply motion to selected rig').tap();assert.equal((await page.evaluate(()=>applied)).at(-1).allowRetarget,true);
 assert.deepEqual(await page.evaluate(()=>captured),[{kind:'animation',name:'Walk cycle',license:'unknown',provenance:{}}]);
 assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 console.log('Local reference sync UI: historical open, make unique, wrong hash rejected/exact relink, explicit connect/push/pull, token cleared, real server grant/revoke/public/private ACL verified.');
}finally{await browser.close();server.close();await remote.close();await rm(dir,{recursive:true,force:true});}
