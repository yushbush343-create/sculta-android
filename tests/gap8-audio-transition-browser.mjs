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
    const graph={version:1,nodes:[{id:'send',type:'event',params:{name:'Flash',stage:'update',once:true},x:0,y:0}],edges:[],subgraphs:{}};
    await h.loadVfx({id:'transition-qa',duration:1,loop:false,emitters:[{id:'jets',name:'Jets',max:8,graph,spawn:{rate:0,bursts:[{time:0,count:1}]},init:{speed:[0,0],lifetime:[2,2]}}],
      audioEvents:{bindings:[{id:'start',event:'effectStart',sound:'impact'},{id:'end',event:'effectEnd',sound:'magic'},{id:'named',event:'graphEvent',name:'Flash',sound:'arc'},{id:'toggle',event:'emitterDisabled',emitter:'jets',sound:'metal'}]}});
  });
  const trace=()=>page.evaluate(()=>({...window.audioTrace}));
  await page.getByRole('button',{name:'Enable sound',exact:true}).tap();
  const restart=page.locator('#vfx-transport').getByRole('button',{name:'Restart',exact:true});
  await restart.tap();await page.waitForFunction(()=>window.audioTrace.starts>=2);
  await page.waitForFunction(()=>window.audioTrace.starts>=3);
  let n=(await trace()).starts;
  assert.equal(n,3,'effect start, graph event and effect end once');
  const root=page.locator('#vfx-root');await root.getByRole('button',{name:'Emitters',exact:true}).tap();
  await root.getByLabel('Jets enabled',{exact:true}).tap();
  await page.waitForFunction(n=>window.audioTrace.starts>n,n);assert.equal((await trace()).starts,n+1);
  await page.getByRole('button',{name:'Mute sound',exact:true}).tap();
  await page.waitForFunction(()=>window.audioTrace.live===0);
  console.log('Actual native graph + effect transition sounds:',JSON.stringify(await trace()));
  assert.deepEqual(errors,[]);
} finally {await browser.close();server.close();}
