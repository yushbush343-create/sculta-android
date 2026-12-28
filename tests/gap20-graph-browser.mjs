// A full 1,024-node graph in the live editor and its worker at 390×844: tap, edit, undo, redo, refusal, reopen.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT??'playwright');
const root=resolve('app/src/main/assets');
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/pg-editor.css"><div id="app"></div><script type="module">
import {mountPgEditor} from '/js/pg-editor.mjs';import {normalizeGraph,GRAPH_LIMITS} from '/js/pg-runtime.mjs';import {registry} from '/js/pg-registry.mjs';import {createPgWorkerClient} from '/js/pg-worker-client.mjs';
const n=GRAPH_LIMITS.nodes,nodes=[],edges=[];
for(let i=0;i<n;i++){nodes.push({id:'n'+i,type:i?'transform':'box',x:(i%32)*230,y:(i/32|0)*170,params:i?{translation:[.001,0,0]}:{}});if(i)edges.push({from:['n'+(i-1),'geometry'],to:['n'+i,'geometry']});}
const saved=sessionStorage.getItem('graph'),client=createPgWorkerClient();
window.client=client;window.count=n;window.current=saved?JSON.parse(saved):{version:1,seed:1,nodes,edges,output:['n'+(n-1),'geometry']};window.previews=0;
const start=performance.now();
mountPgEditor(document.querySelector('#app'),{registry,initialGraph:current,validate:g=>normalizeGraph(g,registry,{allowIncomplete:true}),evaluate:(g,o)=>client.evaluate(g,o),onPreview:()=>{previews++},onBake(){},onChange:g=>{window.current=g;sessionStorage.setItem('graph',JSON.stringify(g));}});
document.body.offsetHeight;window.mountMs=performance.now()-start;window.ready=true;
</script>`;
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end(html);return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type',extname(path)==='.css'?'text/css':'text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM,args:['--no-sandbox']}:{args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  const click=name=>page.getByRole('button',{name,exact:true}).click(),nodes=()=>page.evaluate(()=>current.nodes.length);
  const preview=async()=>{const n=await page.evaluate(()=>previews),t=Date.now();await click('Preview');await page.waitForFunction(n=>previews>n,n);return {ms:Date.now()-t,...await page.evaluate(()=>client.stats)};};
  const cold=await preview(),seed=page.getByLabel('Graph seed');
  assert.equal(cold.misses,1024);
  const again=await preview();assert.equal(again.misses,1024);assert.equal(again.hits,1024);
  // Refusal: node 1,025 is rejected with a message and the graph stays.
  await click('Add node');assert.match(await page.locator('.pg-error').textContent(),/exceeds budget/);assert.equal(await nodes(),1024);
  await seed.fill('9');await seed.dispatchEvent('change');assert.equal(await page.evaluate(()=>current.seed),9);
  await click('Undo');assert.equal(await page.evaluate(()=>current.seed),1);await click('Redo');assert.equal(await page.evaluate(()=>current.seed),9);
  await page.reload();await page.waitForFunction(()=>window.ready);
  assert.equal(await nodes(),1024);assert.equal(await page.locator('.pg-card').count(),1024);assert.equal(await page.locator('.pg-wire').count(),1023);assert.equal(await page.evaluate(()=>current.seed),9);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({coldMs:cold.ms,cachedMs:again.ms,mountMs:Math.round(await page.evaluate(()=>mountMs))}));
}finally{await browser.close();server.close();}
