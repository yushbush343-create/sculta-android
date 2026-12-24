// Real editor film/worker/Jolt → exported AVI PCM, independently decoded via ffmpeg.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {open} from './gap8-browser-kit.mjs';
const {page,errors,close}=await open();
try{
 page.setDefaultTimeout(90000);
 await page.waitForSelector('.scene-item');
 await page.waitForSelector('#run-button:enabled');
 await page.evaluate(()=>window.NativeBridge={saveExport:(name,mime,encoded)=>{window.qaFilm={name,mime,encoded}}});
 await page.selectOption('#workspace','render');
 await page.tap('#studio summary');
 await page.selectOption('#studio-fps','6');
 await page.selectOption('#studio-size','512');
 await page.tap('#studio summary');
 await page.tap('#effects summary');
 await page.selectOption('#fx-collider','box');
 await page.fill('#fx-lift','1.5');await page.locator('#fx-lift').blur();
 await page.fill('#fx-bounce','0');await page.locator('#fx-bounce').blur();
 await page.selectOption('#fx-contactSound','surface');
 await page.selectOption('#fx-contactSurface','metal');
 await page.fill('#fx-contactMinSpeed','0.5');await page.locator('#fx-contactMinSpeed').blur();
 await page.fill('#fx-last','11');await page.locator('#fx-last').blur();
 await page.tap('#fx-export');
 await page.waitForFunction(()=>window.qaFilm?.encoded);
 const {encoded,name}=await page.evaluate(()=>window.qaFilm);
 assert.match(name,/\.avi$/);
 const pcm=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-f','s16le','pipe:1'],{input:Buffer.from(encoded,'base64'),maxBuffer:2*1024*1024});
 let first=-1,peak=0;for(let i=0;i<pcm.length;i+=2){const v=Math.abs(pcm.readInt16LE(i));if(v>16&&first<0)first=i/4;peak=Math.max(peak,v);}
 assert.ok(first>2400&&first<36000,JSON.stringify({first,peak}));
 assert.ok(peak>200);
 assert.deepEqual(errors.filter(e=>!/frame-ancestors.*ignored/.test(e)),[]);
 console.log('PASS actual Effects editor Jolt contact metal sound generated in exported AVI',JSON.stringify({onsetSeconds:first/24000,peak,pcmBytes:pcm.length}));
}finally{await close();}
