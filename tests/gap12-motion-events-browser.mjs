import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright'),root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('Content-type','text/html');res.end('<!doctype html><main></main>');return;}const f=resolve(root,'.'+url.pathname);if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-type','text/javascript');res.end(await readFile(f));}catch{res.writeHead(404).end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async()=>{const {mountMotionEvents}=await import('/js/asset-library-motion-events.mjs');const {createRig}=await import('/js/rigging-core.mjs');const {createAnimationTrack}=await import('/js/animation-core.mjs');const rig=createRig([{id:'root'}]);const track=createAnimationTrack('root',[{time:0,transform:rig.bones[0].restTransform},{time:2,transform:rig.bones[0].restTransform}]);window.rigState={rig,tracks:new Map([['root',track]]),events:[{time:4,name:'Old marker'}]};window.changes=0;window.panel=mountMotionEvents(document.querySelector('main'),{getState:()=>window.rigState,playhead:()=>.75,onChange:()=>window.changes++});});
 assert.match(await page.locator('ol').textContent(),/outside clip/);
 await page.getByRole('button',{name:'Remove marker Old marker'}).tap();
 await page.getByRole('button',{name:'Use playhead'}).tap();assert.equal(await page.getByLabel('Marker time in seconds').inputValue(),'0.75');
 await page.getByLabel('Marker name').fill('Footstep');await page.getByRole('button',{name:'Add marker'}).tap();
 assert.deepEqual(await page.evaluate(()=>rigState.events),[{time:.75,name:'Footstep'}]);
 await page.getByRole('button',{name:'Edit marker Footstep'}).tap();await page.getByLabel('Marker name').fill('Heel');await page.getByLabel('Marker time in seconds').fill('1.25');await page.getByRole('button',{name:'Update marker'}).tap();
 assert.deepEqual(await page.evaluate(()=>rigState.events),[{time:1.25,name:'Heel'}]);
 await page.getByLabel('Marker name').fill('Invalid');await page.getByLabel('Marker time in seconds').fill('4');await page.getByRole('button',{name:'Add marker'}).tap();assert.match(await page.getByRole('status').textContent(),/outside clip/);
 assert.equal(await page.evaluate(()=>changes),3);console.log('Actual marker add/playhead/edit/remove/stale marker/invalid time checks passed');
}finally{await browser.close();server.close();}
