import test from 'node:test';
import assert from 'node:assert/strict';
import {audioCodecSupport,encodeAudioExport,inspectOggOpus} from '../app/src/main/assets/js/vfx-audio-codecs.mjs';
import {encodeAudioWav} from '../app/src/main/assets/js/vfx-audio-document.mjs';
const sample=Float32Array.from({length:800},(_,i)=>Math.sin(i*.1)*.2);
test('codec absence is explicit and fallback is exact WAV, never a mislabeled OGG',async()=>{
 assert.equal(audioCodecSupport({MediaRecorder:null,AudioContext:null}).ogg,false);
 const w=await encodeAudioExport(sample,8000,{format:'ogg',MediaRecorder:null,AudioContext:null});
 assert.equal(w.extension,'wav');assert.equal(w.mime,'audio/wav');assert.equal(w.requested,'ogg');assert.ok(w.reason);
 assert.deepEqual(w.bytes,encodeAudioWav(sample,8000));
 const direct=await encodeAudioExport(sample,8000,{format:'wav'});assert.equal(direct.reason,null);
 assert.throws(()=>inspectOggOpus(w.bytes));
});
test('bounded request and abort, invalid parameters do not start codec',async()=>{
 const c=new AbortController();c.abort();
 await assert.rejects(encodeAudioExport(sample,8000,{format:'ogg',signal:c.signal}),{name:'AbortError'});
 await assert.rejects(encodeAudioExport(sample,8000,{format:'mp3'}));
 await assert.rejects(encodeAudioExport(new Float32Array(80001),8000,{format:'ogg'}));
});
test('Ogg verification rejects textual signatures and wrong pages',()=>{
 const b=new TextEncoder().encode('OggSOpusHead');
 assert.throws(()=>inspectOggOpus(b));
 assert.throws(()=>inspectOggOpus(new Uint8Array(64)));
});
test('advertised recorder failure falls back without leaking context or stream',async()=>{
 let closed=0,stopped=0,disconnected=0;
 class Context{
  createMediaStreamDestination(){return {stream:{getTracks:()=>[{stop(){stopped++}}]}}}
  createBufferSource(){return {connect(){},disconnect(){disconnected++},stop(){}}}
  createBuffer(){return {copyToChannel(){}}}
  resume(){return Promise.resolve()}
  close(){closed++;return Promise.resolve()}
 }
 class Recorder{
  static isTypeSupported(){return true}
  constructor(){this.mimeType='audio/webm;codecs=opus'}
 }
 const r=await encodeAudioExport(sample,8000,{format:'ogg',MediaRecorder:Recorder,AudioContext:Context});
 assert.equal(r.extension,'wav');assert.match(r.reason,/different container/);assert.equal(closed,1);assert.equal(stopped,1);assert.equal(disconnected,1);
});
test('abort pending recording closes context, stream and source, without WAV fallback',async()=>{
 let closed=0,tracks=0,stops=0;
 class Context{
  createMediaStreamDestination(){return {stream:{getTracks:()=>[{stop(){tracks++}}]}}}
  createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){stops++}}}
  createBuffer(){return {copyToChannel(){}}}
  resume(){return Promise.resolve()}
  close(){closed++;return Promise.resolve()}
 }
 class Recorder{
  static isTypeSupported(){return true}
  constructor(){this.mimeType='audio/ogg;codecs=opus';this.state='inactive'}
  start(){this.state='recording'}
  stop(){this.state='inactive'}
 }
 const c=new AbortController(), promise=encodeAudioExport(sample,8000,{format:'ogg',MediaRecorder:Recorder,AudioContext:Context,signal:c.signal});
 c.abort();await assert.rejects(promise,{name:'AbortError'});
 assert.equal(closed,1);assert.equal(tracks,1);assert.equal(stops,1);
});
test('local independent Opus encoder produces accepted Ogg pages', {skip:!process.env.FFMPEG&&'Set FFMPEG to local ffmpeg binary'},async()=>{
 const {execFileSync}=await import('node:child_process');
 const ogg=execFileSync(process.env.FFMPEG,['-hide_banner','-loglevel','error','-f','wav','-i','pipe:0','-c:a','libopus','-ac','1','-f','ogg','pipe:1'],{input:encodeAudioWav(sample,8000)});
 const result=inspectOggOpus(new Uint8Array(ogg));assert.ok(result.pages>=2);assert.equal(result.channels,1);
 assert.throws(()=>inspectOggOpus(new Uint8Array(ogg.subarray(0,ogg.length-1))));
 // Mock only the browser recorder lifecycle; payload is genuine encoder output.
 let stopped=0,closed=0;
 class Context{
  createMediaStreamDestination(){return {stream:{getTracks:()=>[{stop(){stopped++}}]}}}
  createBufferSource(){return {connect(){},disconnect(){},start(){queueMicrotask(()=>this.onended?.())},stop(){}}}
  createBuffer(){return {copyToChannel(){}}}
  resume(){return Promise.resolve()}
  close(){closed++;return Promise.resolve()}
 }
 class Recorder{
  static isTypeSupported(){return true}
  constructor(){this.mimeType='audio/ogg;codecs=opus';this.state='inactive'}
  start(){this.state='recording'}
  stop(){this.state='inactive';this.ondataavailable?.({data:new Blob([ogg],{type:this.mimeType})});this.onstop?.()}
 }
 const encoded=await encodeAudioExport(sample,8000,{format:'ogg',MediaRecorder:Recorder,AudioContext:Context});
 assert.equal(encoded.extension,'ogg');assert.equal(encoded.reason,null);assert.deepEqual(encoded.bytes,new Uint8Array(ogg));assert.equal(closed,1);assert.equal(stopped,1);
});
