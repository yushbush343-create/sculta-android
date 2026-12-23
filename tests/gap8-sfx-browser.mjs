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
  await page.evaluate(async()=>{
    const {loadVfx}=await import('./js/vfx-host.mjs');
    // Lightweight real VFX effect with a time-zero 1.5+ second sound.
    await loadVfx({id:'audio-qa',duration:4,loop:false,emitters:[{id:'e',max:8,spawn:{rate:1},init:{speed:[0,0]}}],sfx:[{id:'sound1',sound:'flame',time:0,gain:.6,pitch:.5,enabled:true}]});
  });
  const trace=()=>page.evaluate(()=>({...window.audioTrace}));
  const restart=page.locator('#vfx-transport').getByRole('button',{name:'Restart',exact:true});
  const play=page.locator('#vfx-transport').getByRole('button',{name:'Play',exact:true});
  const pause=page.locator('#vfx-transport').getByRole('button',{name:'Pause',exact:true});
  const waitStart=async n=>{await page.waitForFunction(n=>window.audioTrace.starts>n,n);return (await trace()).starts;};
  await restart.tap();await page.waitForTimeout(350);
  assert.equal((await trace()).contexts,0,'no audio context before consent');
  assert.equal((await trace()).starts,0,'time zero cue muted initially');
  await page.getByRole('button',{name:'Enable sound',exact:true}).tap();
  await page.getByRole('button',{name:'Mute sound',exact:true}).waitFor();
  assert.equal((await trace()).starts,0,'enabling alone must not replay elapsed cue');
  await restart.tap();let n=await waitStart(0);assert.equal((await trace()).nonzero,n);
  await pause.tap();await page.waitForFunction(()=>window.audioTrace.live===0);
  assert.ok((await trace()).stops>0,'pause stops output');
  await page.getByRole('button',{name:'Sounds',exact:true}).tap();
  const audition=page.getByRole('button',{name:'Preview selected sound',exact:true});await audition.tap();n=await waitStart(n);
  const slider=page.getByLabel('Effect time');await slider.evaluate(e=>{e.value='1';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForFunction(()=>window.audioTrace.live===0);
  assert.equal((await trace()).starts,n,'seek is silent');
  await audition.tap();n=await waitStart(n);
  await page.evaluate(()=>{window.scultaNativePaused=true;window.dispatchEvent(new Event('sculta-native-pause'));});
  await page.waitForFunction(()=>window.audioTrace.live===0);
  await audition.tap();await page.waitForTimeout(200);assert.equal((await trace()).starts,n,'native paused cannot audition');
  await page.evaluate(()=>{window.scultaNativePaused=false;window.dispatchEvent(new Event('sculta-native-resume'));});
  await audition.tap();n=await waitStart(n);
  // A page lifecycle event is deliberately injected, just like native WebView.
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(()=>window.audioTrace.live===0);
  await audition.tap();await page.waitForTimeout(200);assert.equal((await trace()).starts,n,'hidden cannot audition');
  await page.evaluate(()=>{delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'));});
  await audition.tap();n=await waitStart(n);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Save source sound WAV',exact:true}).tap();
  const file=await download;assert.match(file.suggestedFilename(),/\.wav$/);
  const wav=await readFile(await file.path());assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.toString('ascii',8,12),'WAVE');assert.ok(wav.length>44);
  assert.equal(wav.readUInt32LE(24),22050);assert.equal(wav.readUInt16LE(34),16);
  await page.getByRole('button',{name:'Mute sound',exact:true}).tap();await page.waitForFunction(()=>window.audioTrace.live===0);
  assert.equal((await trace()).starts,n);
  assert.equal((await trace()).starts,(await trace()).nonzero);
  // The production studio imports an actual WAV, renders PCM, and starts
  // the real Web Audio source at the user-selected cursor offset.
  await page.locator('#vfx-audio-workspace > summary').tap();
  const studio=page.getByRole('region',{name:'Audio workspace'});
  await studio.getByRole('button',{name:'New audio document',exact:true}).tap();
  const customWav=await page.evaluate(async()=>{
    const {encodeAudioWav}=await import('./js/vfx-audio-document.mjs');
    const p=Float32Array.from({length:16000},(_,i)=>.25*Math.sin(2*Math.PI*330*i/8000));
    return [...encodeAudioWav(p,8000)];
  });
  await studio.getByLabel('Import WAV').setInputFiles({name:'tone.wav',mimeType:'audio/wav',buffer:Buffer.from(customWav)});
  await page.waitForFunction(()=>document.querySelector('#vfx-audio-root input[aria-label="Playhead (s)"]')?.max==='2');
  const cursor=studio.getByLabel('Playhead (s)');await cursor.fill('.75');await cursor.press('Tab');
  await studio.getByRole('button',{name:'Play from cursor',exact:true}).tap();n=await waitStart(n);
  let a=await trace();assert.equal(a.offsets.at(-1),.75);assert.equal(a.rates.at(-1),8000);
  await studio.getByRole('button',{name:'Stop sound',exact:true}).tap();await page.waitForFunction(()=>window.audioTrace.live===0);
  await studio.getByRole('button',{name:'Play from cursor',exact:true}).tap();n=await waitStart(n);
  await page.locator('#vfx-audio-workspace > summary').tap();await page.waitForFunction(()=>window.audioTrace.live===0);
  assert.equal((await trace()).starts,n);
  assert.equal(await page.locator('#vfx-status').textContent(),'');
  assert.deepEqual(errors,[]);
  console.log('PASS actual app WebAudio, mobile viewport, mute/enable/restart/audition/pause/seek/visibility/native pause, WAV and imported studio PCM cursor preview',JSON.stringify({trace:await trace(),wavBytes:wav.length}));
}finally{await browser.close();server.close();}
