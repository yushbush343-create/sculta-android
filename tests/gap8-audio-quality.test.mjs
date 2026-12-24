import test from 'node:test';
import assert from 'node:assert/strict';
import {createAudioDocument,renderAudioDocument} from '../app/src/main/assets/js/vfx-audio-document.mjs';
import {renderAudioQuality, AUDIO_QUALITY} from '../app/src/main/assets/js/vfx-audio-quality.mjs';
const fixture=()=>({...createAudioDocument(),mode:'graph',duration:.3,sampleRate:48000,effects:[{type:'gain',db:6},{type:'delay',time:.1,feedback:.4,mix:.5}]});
test('quality caps sample rate/tail budget without mutating the authored document',()=>{
 const d=fixture(),before=structuredClone(d);
 for(const [quality,rate,tail] of [['low',16000,.25],['medium',24000,.75],['high',48000,1]]){
  const x=renderAudioQuality(d,{quality,tail:1});
  assert.equal(x.sampleRate,rate);assert.equal(x.metrics.tailSeconds,tail);assert.equal(x.samples.length,Math.round((.3+tail)*rate));
  assert.ok(x.metrics.peak<=10**(-1/20)+1e-7);assert.ok(x.metrics.rms>0);assert.deepEqual(d,before);
 }
 const small={...d,sampleRate:8000};assert.equal(renderAudioQuality(small,{quality:'high'}).sampleRate,8000);
 assert.equal(Object.keys(AUDIO_QUALITY).length,3);
});
test('no tail/high quality with disabled master limiter preserves authored PCM exactly',()=>{
 const d=fixture(),x=renderAudioQuality(d,{quality:'high',ceiling:null}),expected=renderAudioDocument(d);
 assert.deepEqual(x.samples,expected.samples);
 const y=renderAudioQuality(d,{quality:'high',tail:.5,ceiling:null});
 assert.ok(y.samples.subarray(expected.samples.length).some(v=>Math.abs(v)>1e-5));
});
test('duration/memory limits, master ceiling, malformed parameters and deterministic output',()=>{
 const d=fixture(),a=renderAudioQuality(d,{quality:'low',tail:.25,ceiling:-6}),b=renderAudioQuality(d,{quality:'low',tail:.25,ceiling:-6});
 assert.deepEqual(a.samples,b.samples);assert.ok(a.metrics.peak<=10**(-6/20)+1e-7);assert.equal(a.metrics.pcmBytes,a.samples.byteLength);
 const full={...d,duration:10};const y=renderAudioQuality(full,{quality:'low',tail:2});assert.equal(y.samples.length,160000);assert.equal(y.metrics.tailSeconds,0);
 assert.throws(()=>renderAudioQuality(d,{quality:'draft'}));assert.throws(()=>renderAudioQuality(d,{tail:NaN}));assert.throws(()=>renderAudioQuality(d,{ceiling:1}));
});
