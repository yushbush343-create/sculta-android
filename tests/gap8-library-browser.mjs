// Real Chromium WebGL2 and file/decode/storage check. Run with prepared vendor assets:
// PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-library-browser.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const assets=path.resolve(import.meta.dirname,'../app/src/main/assets');
const script=`
import * as THREE from './vendor/three/build/three.module.js';
import { createVfxLibrary } from './js/vfx-library.mjs';
import { createVfxStore } from './js/vfx-store.mjs';
import { getPreset } from './js/vfx-presets.mjs';
import { renderVfxThumbnail } from './js/vfx-library-thumbnail.mjs';
import { mountLibrary } from './js/vfx-library-panel.mjs';
import { importSpriteSheet, sheetRecord } from './js/vfx-assets.mjs';
const lib=createVfxLibrary({storage:localStorage}), store=createVfxStore();
store.set(getPreset('rain'));
const pictures=[];
const panel=mountLibrary(document.querySelector('#library'),{ library:lib,getAsset:()=>store.asset,
  setAsset:a=>store.set(a), getSheetRecords:()=>store.sheetRecords(), setSheetRecords:r=>store.mergeSheets(r),
  renderThumbnail:(asset,records,{signal})=>renderVfxThumbnail({THREE,asset,records,signal}),
  save:(...args)=>pictures.push(args) });
window.H={lib,store,panel,pictures, async sample(){
  const c=document.createElement('canvas');c.width=c.height=16;
  const ctx=c.getContext('2d');ctx.fillStyle='#ff3232';ctx.fillRect(2,2,12,12);
  const bytes=new Uint8Array(await (await new Promise(ok=>c.toBlob(ok))).arrayBuffer());
  const imported=await importSpriteSheet(bytes,{id:'red',name:'Red smoke',cols:1,rows:1,frames:1,fps:1,licence:'original QA tile'});
  if(!imported.ok) throw Error(JSON.stringify(imported.diagnostics));
  const r=sheetRecord(bytes,imported.sheet); const a={...getPreset('candle'),id:'original',name:'Original effect'};
  a.materials[0].texture={type:'sheet',sheet:'red'};a.materials[0].flipbook={cols:1,rows:1,frames:1,fps:1};
  store.addSheet(imported.sheet,r);store.set(a);panel.refresh();return r;
}, async preview(id='candle'){
  return renderVfxThumbnail({THREE,asset:lib.get(id),records:lib.sheetRecords(id)});
}, async pixels(url){
 const i=new Image();i.src=url;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;
 const ctx=c.getContext('2d');ctx.drawImage(i,0,0);let d=ctx.getImageData(0,0,c.width,c.height).data,n=0;
 for(let k=0;k<d.length;k+=4)if(Math.abs(d[k]-d[0])+Math.abs(d[k+1]-d[1])+Math.abs(d[k+2]-d[2])>25)n++;
 return {n,w:c.width,h:c.height};
}};
window.ready=true;`;
const server=createServer(async(q,r)=>{
const name=q.url.slice(1);
try {
let body=name===''?'<link rel="stylesheet" href="/vfx-editor.css"><link rel="stylesheet" href="/vfx-library.css"><meta charset="utf-8"><div id="library"></div><script type="module" src="/host.mjs"></script>':name==='host.mjs'?script:await readFile(path.join(assets,path.normalize('/'+name)));
r.writeHead(200,{'Content-Type':name.endsWith('.css')?'text/css':name.endsWith('.mjs')||name.endsWith('.js')?'text/javascript':'text/html'}).end(body);
}catch{r.writeHead(404).end()}
}).listen(0,'127.0.0.1');
await new Promise(ok=>server.once('listening',ok));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try {
const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
let errors=[];page.on('pageerror',e=>errors.push(String(e)));
await page.goto('http://127.0.0.1:'+server.address().port+'/');
await page.waitForFunction(()=>window.ready);
await page.getByLabel('Search effects').fill('zzzz'); // suppress background thumbnail work
const record=await page.evaluate(()=>H.sample());
await page.getByLabel('Name to save as').fill('My red sheet');
await page.getByText('Save current effect',{exact:true}).click();
assert.equal(await page.evaluate(()=>H.lib.sheetRecords('my-red-sheet')[0].options.id),'red');
await page.reload();await page.waitForFunction(()=>window.ready);
await page.getByLabel('Search effects').fill('My red sheet');
await page.getByLabel('Apply My red sheet').click();
await page.waitForFunction(()=>H.store.asset.id==='my-red-sheet');
assert.deepEqual(await page.evaluate(()=>H.store.sheetRecords()),[record]);
await page.getByLabel('Export My red sheet').click();
const exported=await page.evaluate(()=>H.pictures[0][2]);
assert.equal(JSON.parse(exported).dependencies.sheets[0].sheets[0].options.id,'red');
await page.locator('input[type=file]').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(exported)});
await page.waitForFunction(()=>H.lib.search({source:'user'}).length===2);
assert.deepEqual(await page.evaluate(()=>H.lib.sheetRecords('my-red-sheet-2')),[record]);
// The card asynchronously replaces its labelled fallback by a real rendered thumbnail.
await page.locator('li img[title="Rendered effect preview"]').first().waitFor({timeout:60000});
const image=await page.locator('li img[title="Rendered effect preview"]').first().getAttribute('src');
const pixels=await page.evaluate(url=>H.pixels(url),image);
assert.ok(pixels.n>5,JSON.stringify(pixels));assert.equal(pixels.w,96);assert.equal(pixels.h,96);
if(process.env.SHOT) await page.screenshot({path: process.env.SHOT});
assert.deepEqual(errors,[]);
console.log('PASS library imported sheet/save/reload/apply/export/package import + rendered thumbnails',pixels);
}finally {await browser.close();server.close()}
