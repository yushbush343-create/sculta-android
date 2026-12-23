// Actual desktop Chromium IndexedDB metadata-only benchmark. Creates isolated
// synthetic catalogue entries in batch transactions; one shared tiny blob.
// No physical Android timings are implied.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets'),server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error('path');res.setHeader('Content-Type','text/javascript');res.end(await readFile(p));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/js/asset-library-contract.mjs');
 console.log(JSON.stringify(await page.evaluate(async()=>{
  const {openAssetLibrary}=await import('/js/asset-library-store.mjs'),{createRevision,hashBytes}=await import('/js/asset-library-contract.mjs');
  const data=Uint8Array.of(0,1,2,3),hash=await hashBytes(data),blobs=new Map([[hash,data]]),records=[];
  const target=await createRevision({assetId:'target',name:'Reference target',kind:'assembly',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:4,mime:'model/gltf-binary',role:'scene'}]});
  let previous=0,store=await openAssetLibrary({name:'gap12-bench'});await store.saveRevision(target,blobs);
  for(const count of [100,1000,10000]){
   const start=performance.now();
   for(let i=previous;i<count;){
    const batch=[];
    for(let j=i;j<Math.min(i+500,count);j++)batch.push({manifest:await createRevision({assetId:'asset-'+String(j).padStart(5,'0'),name:'Asset '+String(j).padStart(5,'0'),kind:j%2?'assembly':'material',collection:j%3?'Props':'Architecture',tags:[j%10?'stone':'wood'],dependencies:j%10===0?[{assetId:target.assetId,revisionId:target.revisionId,role:'fixture'}]:[],createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:4,mime:'model/gltf-binary',role:'scene'}]}),blobs});
    await store.importRevisions(batch);i+=batch.length;
   }
   const insertMs=performance.now()-start;previous=count;
   store.close();const cold=performance.now();store=await openAssetLibrary({name:'gap12-bench'});const openMs=performance.now()-cold;
   const times={list:[],query:[],deepPage:[],reverse:[]};
   for(let i=0;i<10;i++)for(const [key,args]of [['list',{limit:50}],['query',{query:'asset 00',tag:'wood',limit:50}],['deepPage',{offset:Math.max(0,count-50),limit:50}]]){
    const at=performance.now();const result=await store.list(args);times[key].push(performance.now()-at);
    if(result.items.length>50)throw Error('Page bound violated');
   }
   for(let i=0;i<10;i++){const at=performance.now(),rows=await store.reverseDependencies(target.assetId,target.revisionId);times.reverse.push(performance.now()-at);if(rows.length!==count/10)throw Error('Reverse index lost dependency edges');}
   const summarize=a=>{a.sort((a,b)=>a-b);return {p50:a[Math.floor(a.length*.5)],p95:a[Math.ceil(a.length*.95)-1]};};
   records.push({count,insertMs,openMs,list:summarize(times.list),query:summarize(times.query),deepPage:summarize(times.deepPage),reverse:summarize(times.reverse),expectedEdges:count/10,usage:await store.usage()});
  }
  store.close();return records;
 }),null,2));
}finally{await browser.close();server.close();}
