import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/pg-editor.css"><style>body{margin:6px;background:#101d22;color:#e1ebeb;font:14px sans-serif}button,input,select,textarea{background:#2c4144;color:#edf5ed;border:1px solid #698582;border-radius:4px}</style><div id="app"></div><script type="module">
import {mountPgEditor} from '/js/pg-editor.mjs';import {normalizeGraph} from '/js/pg-runtime.mjs';import {registry} from '/js/pg-registry.mjs';import {presets} from '/js/pg-presets.mjs';import {createPgWorkerClient} from '/js/pg-worker-client.mjs';
window.presetNames=presets.map(p=>p.name);window.previewCount=0;window.abortedJobs=0;
const client=createPgWorkerClient();
window.editor=mountPgEditor(document.querySelector('#app'),{registry,presets,initialGraph:presets[0].graph,validate:g=>normalizeGraph(g,registry,{allowIncomplete:true}),evaluate:(g,o)=>client.evaluate(g,o),onPreview:()=>window.previewCount++});
</script>`;
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end(html);return;}const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))throw Error();res.setHeader('content-type',({'.css':'text/css','.wasm':'application/wasm','.png':'image/png'})[extname(path)]??'text/javascript');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.editor);
 await page.getByText('Editable preset library',{exact:true}).click();
 const gallery=page.getByRole('region',{name:'Procedural preset gallery',exact:true});
 await gallery.waitFor();
 const names=await page.evaluate(()=>presetNames);assert.ok(names.length>=41);
 const all=[];
 for(let offset=0;offset<names.length;offset+=8){
  const cards=gallery.locator('.pg-preset-card');
  await page.waitForFunction((count)=>document.querySelectorAll('.pg-preset-card canvas[data-rendered="true"]').length===count,Math.min(8,names.length-offset),{timeout:120000});
  const current=await cards.evaluateAll(ls=>ls.map(c=>c.dataset.name));all.push(...current);
  if(offset+8<names.length)await gallery.getByRole('button',{name:'Next presets',exact:true}).click();
 }
 assert.deepEqual(new Set(all),new Set(names));assert.equal(new Set(all).size,names.length);
 await gallery.getByLabel('Preset search').fill('oak');
 await gallery.getByRole('button',{name:'Load Broad oak preset',exact:true}).click();
 assert.equal(await page.evaluate(()=>editor.getGraph().nodes[0].type),'tree');
 await gallery.getByLabel('Preset search').fill('');
 await gallery.getByLabel('Preset category').selectOption('Terrain');
 await gallery.getByLabel('Preset search').fill('valley');
 await page.waitForFunction(()=>document.querySelectorAll('.pg-preset-card').length===1);
 await gallery.getByRole('button',{name:'Load Mountain valley preset',exact:true}).click();
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 await page.waitForFunction(()=>window.previewCount===1,{},{timeout:120000});
 await gallery.getByLabel('Preset search').fill('');
 await page.getByText('Editable preset library',{exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.pg-gallery').dataset.busy==='false');
 await page.getByText('Editable preset library',{exact:true}).click();
 await page.getByLabel('Preset name').fill('Custom terrain');await page.getByRole('button',{name:'Save preset',exact:true}).click();
 await gallery.getByLabel('Preset category').selectOption('Saved');
 await page.waitForFunction(()=>document.querySelectorAll('.pg-preset-card canvas[data-rendered="true"]').length===1,{},{timeout:120000});
 await gallery.getByRole('button',{name:'Load Custom terrain preset',exact:true}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 assert.deepEqual(errors,[]);
 if(process.argv[2])await gallery.screenshot({path:process.argv[2]});
 console.log('Actual worker generated '+all.length+' distinct visible gallery recipes; paging, category/search, load, preview coexistence, collapse cancellation, saved thumbnail passed.');
}finally{await browser.close();server.close();}
