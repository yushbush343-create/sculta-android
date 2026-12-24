// Integrated actual Jolt worker/Three live viewport audio-clock preview.
import assert from 'node:assert/strict';
import {open} from './gap8-browser-kit.mjs';
const {page,errors,close}=await open();
try{
 page.setDefaultTimeout(90000);
 await page.waitForSelector('.scene-item');await page.waitForSelector('#run-button:enabled');
 await page.evaluate(()=>{
  // Observe actual native audio starts/PCM, without replacing AudioContext or renderer.
  window.qaAudio=[];const original=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args){if(this.buffer){const b=this.buffer,data=b.getChannelData(0);let first=-1,peak=0;for(let i=0;i<data.length;i++){const v=Math.abs(data[i]);if(v>.001&&first<0)first=i;peak=Math.max(peak,v)}qaAudio.push({length:b.length,rate:b.sampleRate,first,peak});}return original.apply(this,args);};
 });
 await page.selectOption('#workspace','render');await page.tap('#studio summary');await page.selectOption('#studio-fps','6');await page.tap('#studio summary');
 await page.tap('#effects summary');await page.selectOption('#fx-collider','box');
 const set=async(id,v)=>{await page.fill('#fx-'+id,String(v));await page.locator('#fx-'+id).blur();};
 await set('lift',1.5);await set('bounce',0);await page.selectOption('#fx-contactSound','surface');await page.selectOption('#fx-contactSurface','metal');await set('contactMinSpeed',.5);await set('last',11);await set('contactSlideSpeed',2);await set('contactFrictionGain',.4);
 await page.tap('#fx-live-preview');await page.waitForFunction(()=>window.qaAudio.length>0);
 assert.match(await page.locator('#fx-status').textContent(),/Baked Jolt 3D playback/);
 const data=await page.evaluate(()=>qaAudio.at(-1));assert.ok(data.peak>.006&&data.first>0);console.log('Actual WebAudio',data);
 assert.equal(await page.locator('#fx-image').isVisible(),false,'not JPEG slideshow');
 if(process.argv[2])await page.screenshot({path:process.argv[2]});
 await page.tap('#fx-stop');await page.waitForSelector('#run-button:enabled');
 assert.equal(await page.locator('#fx-image').isVisible(),false);
 await page.tap('#fx-live-preview');await page.waitForFunction(()=>qaAudio.length>1);await page.waitForFunction(()=>document.querySelector('#fx-status').textContent.includes('finished'));
 assert.equal(await page.locator('#run-button').isEnabled(),true);
 console.log('PASS actual 3D preview, stop, replay, natural finish');assert.deepEqual(errors.filter(e=>!/frame-ancestors/.test(e)),[]);
}finally{await close()}
