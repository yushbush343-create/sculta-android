// Mobile-size actual Sculta app + real Chromium WebAudio. The instrumentation
// wraps native context/source calls but delegates all DSP/playback to Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT??'playwright');
const assets=path.resolve(import.meta.dirname,'../app/src/main/assets');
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
  await page.waitForFunction(()=>document.querySelector('#engine-status')?.textContent.includes('ready'));
  await page.locator('#vfx > summary').tap();
  await page.getByLabel('Effect quality').selectOption('low');
  await page.getByLabel('Particle backend').selectOption('gpu');
  await page.evaluate(async()=>{
    const h=await import('./js/vfx-host.mjs');
    window.qaFiles=[];window.NativeBridge={...window.NativeBridge,saveExport(name,mime,encoded){qaFiles.push({name,mime,encoded});},chooseImport(){}};
    await h.loadVfx({id:'event-qa',duration:4,loop:false,emitters:[{id:'jets',name:'Jets',max:16,spawn:{rate:12},init:{speed:[0,0],lifetime:[.4,.4]}}]});
  });
  await page.locator('#vfx-audio-events > summary').tap();
  const panel=page.locator('#vfx-audio-events-root'),field=n=>panel.getByLabel(n,{exact:true});
  await panel.getByRole('button',{name:'Add audio event',exact:true}).tap();
  await field('Event trigger').selectOption('birth');
  await field('Event sound').selectOption('arc');
  await field('Event emitter').selectOption('jets');
  await field('Event gain').fill('.5');await page.keyboard.press('Tab');
  await field('Event cooldown (s)').fill('1');await page.keyboard.press('Tab');
  const get=()=>page.evaluate(async()=>(await import('./js/vfx-host.mjs')).vfxAsset());
  const saved=(await get()).audioEvents;
  assert.equal(saved.bindings[0].event,'birth');assert.equal(saved.bindings[0].emitter,'jets');assert.equal(saved.bindings[0].sound,'arc');
  await page.waitForFunction(()=>document.querySelector('#vfx-quality').textContent.includes('Particle simulation: CPU'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const small=await panel.evaluate(el=>[...el.querySelectorAll('button,select,input:not([type=checkbox]),label.vfxe-check')].map(e=>[e.getAttribute('aria-label')||e.textContent,e.offsetWidth,e.offsetHeight]).filter(([,w,h])=>w<44||h<44));assert.deepEqual(small,[]);
  const trace=()=>page.evaluate(()=>({...window.audioTrace}));
  const restart=page.locator('#vfx-transport').getByRole('button',{name:'Restart',exact:true});
  const pause=page.locator('#vfx-transport').getByRole('button',{name:'Pause',exact:true});
  const waitStart=async n=>{await page.waitForFunction(n=>window.audioTrace.starts>n,n);return (await trace()).starts;};
  await page.getByRole('button',{name:'Enable sound',exact:true}).tap();
  await restart.tap();let n=await waitStart(0);assert.equal((await trace()).nonzero,n);
  await pause.tap();await page.waitForFunction(()=>window.audioTrace.live===0);n=(await trace()).starts;
  const slider=page.getByLabel('Effect time');await slider.evaluate(e=>{e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForTimeout(300);assert.equal((await trace()).starts,n,'seek must not trigger prior birth events');
  await restart.tap();await page.locator('#vfx-transport').getByRole('button',{name:'Play',exact:true}).tap();n=await waitStart(n);await pause.tap();await page.waitForFunction(()=>window.audioTrace.live===0);
  await page.getByRole('button',{name:'Mute sound',exact:true}).tap();
  await page.locator('#project-name').fill('Gap8 event project QA');
  await page.locator('#export-format').selectOption('scultaproject');
  await page.locator('#export-button').tap();await page.waitForFunction(()=>qaFiles.some(f=>f.name.endsWith('.scultaproject')));
  const project=await page.evaluate(()=>qaFiles.findLast(f=>f.name.endsWith('.scultaproject')));
  await page.evaluate(async()=>{const h=await import('./js/vfx-host.mjs');await h.loadVfx(null);});
  await page.evaluate(p=>window.onNativeImport(p.name,p.mime,p.encoded),project);
  await page.waitForFunction(async()=> (await import('./js/vfx-host.mjs')).vfxAsset()?.audioEvents?.bindings?.length===1);
  assert.deepEqual((await get()).audioEvents,saved);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile event panel, authored birth CPU fallback, actual nonzero WebAudio, pause seek restart, project roundtrip',JSON.stringify(await trace()));
}finally{await browser.close();server.close();}
