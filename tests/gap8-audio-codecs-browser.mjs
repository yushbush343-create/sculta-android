// Actual platform capability and export. No mocked codec capability.
// PLAYWRIGHT=... CHROMIUM=... ROOT=... node tests/gap8-audio-codecs-browser.mjs [folder]
import {open} from './gap8-browser-kit.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {page,errors,close}=await open();
try {
 const result=await page.evaluate(async()=>{
  const {audioCodecSupport,encodeAudioExport}=await import('/js/vfx-audio-codecs.mjs');
  const support=audioCodecSupport(),rate=22050,samples=Float32Array.from({length:Math.round(rate*.3)},(_,i)=>.2*Math.sin(i*Math.PI*2*440/rate));
  const answer=await encodeAudioExport(samples,rate,{format:'ogg'}),data=String.fromCharCode(...answer.bytes);
  return {support,mime:answer.mime,extension:answer.extension,reason:answer.reason,bytes:btoa(data),webm:globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus')??false};
 });
 if(result.extension==='ogg'){assert.equal(result.mime,'audio/ogg;codecs=opus');assert.equal(result.reason,null);}
 else {assert.equal(result.extension,'wav');assert.equal(result.mime,'audio/wav');assert.ok(result.reason);}
 if(process.argv[2]){await mkdir(process.argv[2],{recursive:true});await writeFile(process.argv[2]+'/codec.'+result.extension,Buffer.from(result.bytes,'base64'));}
 delete result.bytes;console.log(result);assert.deepEqual(errors.filter(e=>!/frame-ancestors|ReadPixels/.test(e)),[]);
}finally{await close()}
