// Mobile-size actual Sculta app + real Chromium WebAudio. The instrumentation
// wraps native context/source calls but delegates all DSP/playback to Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT??'playwright');
const assets=process.env.ROOT??path.resolve(import.meta.dirname,'../app/src/main/assets');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.json':'application/json'};
const server=createServer(async(q,r)=>{
  try {
    const relative=decodeURIComponent(new URL(q.url,'http://localhost').pathname).slice(1)||'index.html';
    const file=path.resolve(assets,relative);
    if(!file.startsWith(assets+'/'))throw Error('invalid path');
    r.writeHead(200,{'content-type':mime[path.extname(file)]??'application/octet-stream'}).end(await readFile(file));
  }catch{if(!r.headersSent)r.writeHead(404);r.end();}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,acceptDownloads:true});
  await context.addInitScript(()=>{
    window.audioTrace={contexts:0,starts:0,stops:0,nonzero:0,live:0,offsets:[],rates:[]};
    const Native=window.AudioContext, traces=window.audioTrace;
    if(!Native)return;
    const create=Native.prototype.createBufferSource;
    Native.prototype.createBufferSource=function(){
      const source=create.call(this),start=source.start.bind(source),stop=source.stop.bind(source);
      let active=false;
      source.start=(...args)=>{const result=start(...args);traces.starts++;traces.offsets.push(args[1]??null);traces.rates.push(source.buffer?.sampleRate??null);if(source.buffer?.getChannelData(0).some(x=>Math.abs(x)>1e-5))traces.nonzero++;
        active=true;traces.live++;return result;};
      source.stop=(...args)=>{const result=stop(...args);traces.stops++;if(active){active=false;traces.live--;}return result;};
      source.addEventListener('ended',()=>{if(active){active=false;traces.live--;}});
      return source;
    };
    window.AudioContext=class extends Native {constructor(...a){super(...a);traces.contexts++;}};
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|frame-ancestors.*ignored when delivered via a <meta> element/.test(m.text()))errors.push(m.text());});
  page.setDefaultTimeout(60000);
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.waitForFunction(()=>document.querySelector('#engine-status')?.textContent.includes('ready')).catch(async e=>{console.log('BOOT',await page.locator('#engine-status').textContent(),errors);throw e;});
  // An original minimal animated triangle GLB, produced as binary geometry
  // rather than stubbing the editor imported clip state.
  const binary=Buffer.alloc(68);
  [0,0,0,1,0,0,0,1,0,0,2,0,0,0,0,1,0].forEach((x,i)=>binary.writeFloatLE(x,i*4));
  const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Body',mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{byteLength:68}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36,target:34962},{buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},{bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[2]},{bufferView:2,componentType:5126,count:2,type:'VEC3'}],
    animations:[{name:'Walk',samplers:[{input:1,output:2,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}]};
  let j=Buffer.from(JSON.stringify(json));j=Buffer.concat([j,Buffer.alloc((4-j.length%4)%4,32)]);
  const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(20+j.length+8+binary.length,8);header.writeUInt32LE(j.length,12);header.write('JSON',16);
  const bh=Buffer.alloc(8);bh.writeUInt32LE(binary.length,0);bh.write('BIN',4);
  const encoded=Buffer.concat([header,j,bh,binary]).toString('base64');
  await page.waitForSelector('.scene-item'); // imports are refused until the startup build finishes
  page.on('dialog',d=>d.accept());
  await page.evaluate(encoded=>window.onNativeImport('CharacterCue.glb','model/gltf-binary',encoded),encoded);
  await page.locator('#run-button').tap();await page.waitForFunction(()=>document.querySelector('#animation-time-readout')?.textContent.includes('2.00s'));
  await page.locator('#vfx > summary').tap();
  await page.getByLabel('Effect quality').selectOption('low');
  await page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs');await h.loadVfx({id:'character-qa',duration:4,loop:true,emitters:[{id:'e',max:8,spawn:{rate:0}}]});});
  await page.locator('#vfx-audio-workspace > summary').tap();
  const studio=page.locator('#vfx-audio-root'),button=n=>studio.getByRole('button',{name:n,exact:true});
  const value=async(n,v)=>{await studio.getByLabel(n,{exact:true}).fill(String(v));await page.keyboard.press('Tab');};
  const state=()=>page.evaluate(async()=>(await import('./js/vfx-host.mjs')).vfxAsset());
  await button('New audio document').tap();
  await button('Mixer').tap();await button('Add mix track').tap();await button('Add mix track').tap();
  await studio.getByText(/^track2 ·/).tap();await value('track2 gain',-12);
  await button('Timeline').tap();
  assert.equal(await studio.locator('.vfx-aw-lane').count(),3);
  await studio.getByLabel('Sync mix to model animation').check();
  await value('Model time (s)',.5);await button('Add marker at model time').tap();
  let a=await state();assert.equal(a.audioEvents.syncAudio,true);assert.equal(a.timeline.markers[0].clip,'Walk');assert.equal(a.timeline.markers[0].time,.5);
  await value('audio-marker1 time',.75);await button('Seek to marker1').tap();
  assert.equal(await page.locator('#animation-time').inputValue(),'0.75');
  await button('Undo audio edit').tap();assert.equal((await state()).timeline.markers[0].time,.5);
  await button('Redo audio edit').tap();assert.equal((await state()).timeline.markers[0].time,.75);
  if(process.env.SHOT)await studio.screenshot({path:process.env.SHOT});
  // Real native WebAudio source calls: first model start should begin at seek offset.
  await page.getByRole('button',{name:'Enable sound',exact:true}).tap();
  const trace=()=>page.evaluate(()=>({...window.audioTrace}));
  const n=(await trace()).starts;
  await page.locator('#animation-play').evaluate(e=>e.click());
  await page.waitForFunction(n=>window.audioTrace.starts>n,n);
  let run=await trace();
  assert.ok(run.nonzero>0);assert.ok(run.offsets.at(-1)>=.5&&run.offsets.at(-1)<1.5,JSON.stringify(run));
  await page.locator('#animation-stop').evaluate(e=>e.click());
  await page.waitForFunction(()=>window.audioTrace.live===0);
  const silent=(await trace()).starts;
  await value('Model time (s)',1.2);await page.waitForTimeout(200);assert.equal((await trace()).starts,silent,'stopped model scrubbing remains silent');
  await page.locator('#animation-play').evaluate(e=>e.click());
  await page.waitForFunction(n=>window.audioTrace.starts>n,silent);
  run=await trace();assert.ok(run.offsets.at(-1)>=1&&run.offsets.at(-1)<1.9,JSON.stringify(run));
  await page.locator('#animation-stop').evaluate(e=>e.click());await page.waitForFunction(()=>window.audioTrace.live===0);
  // Enable loop and start close to clip end; wrap must restart from zero.
  await page.locator('#face-loop').evaluate(e=>{e.checked=true;});
  await value('Model time (s)',1.9);
  const beforeWrap=(await trace()).starts;
  await page.locator('#animation-play').evaluate(e=>e.click());
  await page.waitForFunction(n=>window.audioTrace.starts>=n+2,beforeWrap);
  run=await trace();assert.ok(run.offsets.slice(beforeWrap).some(x=>x<.4),JSON.stringify(run));
  await page.locator('#animation-stop').evaluate(e=>e.click());await page.waitForFunction(()=>window.audioTrace.live===0);
  // Actual project export+reopen persists sync and marker.
  await page.evaluate(()=>{window.qaProject=null;window.NativeBridge={...window.NativeBridge,saveExport(name,mime,encoded){qaProject={name,mime,encoded};}};});
  const expected=await state();
  await page.locator('#project-name').fill('SFX Model Sync QA');await page.locator('#export-format').selectOption('scultaproject');await page.locator('#export-button').tap();
  await page.waitForFunction(()=>qaProject?.name.endsWith('.scultaproject'));
  const file=await page.evaluate(()=>qaProject);
  await page.evaluate(async()=> (await import('./js/vfx-host.mjs')).loadVfx(null));
  await page.evaluate(f=>onNativeImport(f.name,f.mime,f.encoded),file);
  await page.waitForFunction(async()=> (await import('./js/vfx-host.mjs')).vfxAsset()?.audioEvents?.syncAudio===true);
  const restored=await state();assert.deepEqual(restored.audio,expected.audio);assert.deepEqual(restored.timeline.markers,expected.timeline.markers);
  assert.deepEqual(errors,[]);
  console.log('PASS model sync audio: actual WebAudio starts/stops, seek offsets, loop wrap, lanes, marker undo/persistence',JSON.stringify(run));
}finally{await browser.close();server.close();}
