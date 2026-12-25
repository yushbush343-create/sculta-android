import {createServer} from 'node:http';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve,extname} from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright'),root=resolve('app/src/main/assets'),out=process.env.GAP910_QA_DIR??'/tmp/g910/app-qa';await mkdir(out,{recursive:true});
const server=createServer(async(req,res)=>{try{const file=resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html?workspace=all'));if(!file.startsWith(root+'/'))throw Error();const data=await readFile(file);res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.json':'application/json'})[extname(file)]??'application/octet-stream');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g910/chrome/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),errors=[];page.on('pageerror',e=>{console.log('SCRIPT ERROR',e.message);errors.push(e.message)});page.on('dialog',d=>d.accept());
await page.addInitScript(()=>{window.NativeBridge={saveExport:(name,mime,data)=>window.lastExport={name,mime,data},chooseImport:()=>{},ready:()=>{}};});
await page.goto('http://127.0.0.1:'+server.address().port+'/index.html?workspace=all');await page.waitForFunction(()=>['LIVE VIEWPORT','BUILD SUCCESS'].includes(document.querySelector('#preview-state').textContent),{},{timeout:60000});
const studio=page.locator('#studio');if(!await studio.evaluate(e=>e.open))await studio.locator('summary').first().click();
const panel=page.locator('#production-render');await panel.locator('summary').first().click();
await panel.getByLabel('Render width',{exact:true}).fill('64');await panel.getByLabel('Render height',{exact:true}).fill('48');await panel.getByLabel('Render samples',{exact:true}).fill('2');await panel.getByLabel('Render bounces',{exact:true}).fill('3');
await panel.getByRole('button',{name:'Render now',exact:true}).click();
await page.waitForFunction(()=>document.querySelector('#production-render-root [role=status]')?.textContent.includes('Rendered 64 × 48'),{},{timeout:60000}).catch(async e=>{console.log(await panel.locator('[role=status]').allTextContents());throw e;});
await panel.getByRole('button',{name:'Save displayed PNG'}).click();await page.waitForFunction(()=>window.lastExport?.name.endsWith('.png'));
let saved=await page.evaluate(()=>window.lastExport);await writeFile(out+'/actual-render.png',Buffer.from(saved.data,'base64'));
await panel.getByRole('button',{name:'Add displayed render to timeline'}).click();
const media=page.locator('#media-sequencer');await media.locator('summary').first().click();await page.waitForFunction(()=>document.querySelector('#media-sequencer-root').textContent.includes('Rendered scene'));
await media.screenshot({path:out+'/actual-sequencer.png'});
// Short real timeline: trim visual still to 1 second; add actual PCM from file.
const pcm=Buffer.alloc(44+48000*2);pcm.write('RIFF');pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);pcm.writeUInt32LE(48000,24);pcm.writeUInt32LE(96000,28);pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40);for(let i=0;i<48000;i++)pcm.writeInt16LE(Math.round(8000*Math.sin(i*2*Math.PI*440/48000)),44+i*2);
await media.locator('input[type=file]').first().setInputFiles({name:'tone.wav',mimeType:'audio/wav',buffer:pcm});
await page.waitForFunction(()=>document.querySelector('#media-sequencer-root').textContent.includes('tone.wav'),{},{timeout:30000});
await media.getByRole('button',{name:'Add tone.wav to timeline',exact:true}).click();await media.getByLabel('Export format').selectOption('webm');
await media.getByRole('button',{name:'Export video',exact:true}).click();
await page.waitForFunction(()=>window.lastExport?.name.endsWith('.webm'),{},{timeout:120000}).catch(async e=>{console.log('EXPORT DIAGNOSTIC',await media.locator('[role=status]').allTextContents());throw e;});
saved=await page.evaluate(()=>window.lastExport);await writeFile(out+'/actual-sequence.webm',Buffer.from(saved.data,'base64'));

assert.deepEqual(errors,[]);console.log('Actual Sculta editor CPU render, PNG and timeline ingestion passed.');
}finally{await browser.close();server.close();}
