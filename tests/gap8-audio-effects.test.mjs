import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAudioEffects,processAudioEffects} from '../app/src/main/assets/js/vfx-audio-effects.mjs';
const rate=8000, sine=(hz,n=rate)=>Float32Array.from({length:n},(_,i)=>Math.sin(2*Math.PI*hz*i/rate)*.3);
const rms=(x,skip=1000)=>Math.sqrt(x.subarray(skip).reduce((a,b)=>a+b*b,0)/(x.length-skip));
test('bounded chain validation, immutable identity and disabled effects',()=>{
 const x=sine(200);const y=processAudioEffects(x,rate,[]);assert.deepEqual(y,x);assert.notEqual(y,x);
 const chain=[{type:'gain',db:6,enabled:false}];assert.deepEqual(processAudioEffects(x,rate,chain),x);
 assert.throws(()=>normalizeAudioEffects([{type:'bad'}]));assert.throws(()=>normalizeAudioEffects([{type:'delay',feedback:1}]));assert.throws(()=>normalizeAudioEffects([{type:'gain',db:NaN}]));
 assert.throws(()=>processAudioEffects(new Float32Array([NaN]),rate,[]));assert.throws(()=>processAudioEffects(x,0,[]));assert.throws(()=>normalizeAudioEffects(Array(17).fill({type:'gain'})));
});
test('frequency response low/high pass and peaking EQ at reference frequency',()=>{
 const low=sine(100), high=sine(2800), lp=x=>processAudioEffects(x,rate,[{type:'filter',mode:'lowpass',frequency:500,q:.707}]),hp=x=>processAudioEffects(x,rate,[{type:'filter',mode:'highpass',frequency:500,q:.707}]);
 assert.ok(rms(lp(low))/rms(low)>.93);assert.ok(rms(lp(high))/rms(high)<.1);assert.ok(rms(hp(high))/rms(high)>.93);assert.ok(rms(hp(low))/rms(low)<.1);
 const x=sine(1000),y=processAudioEffects(x,rate,[{type:'eq',frequency:1000,q:1,db:6}]);assert.ok(Math.abs(rms(y)/rms(x)-10**(.3))<.03);
});
test('delay impulse taps, reverb tail and deterministic modulated filters',()=>{
 const x=new Float32Array(rate*2);x[0]=.5;
 const d=processAudioEffects(x,rate,[{type:'delay',time:.1,feedback:.5,mix:1}]);assert.equal(d[800],.5);assert.equal(d[1600],.25);assert.equal(d[0],0);
 const r=processAudioEffects(x,rate,[{type:'reverb',room:.7,decay:1,damping:.4,mix:1}]);assert.ok(r.subarray(1000).some(v=>Math.abs(v)>1e-5));
 for(const type of ['chorus','flanger','phaser']){const z=sine(230),y=processAudioEffects(z,rate,[{type}]);assert.notDeepEqual(y,z);assert.deepEqual(y,processAudioEffects(z,rate,[{type}]));assert.ok(y.every(Number.isFinite))}
});
test('compressor and limiter bound sustained signal; transient and gain automation respond',()=>{
 const x=new Float32Array(rate).fill(.9),c=processAudioEffects(x,rate,[{type:'compressor',threshold:-18,ratio:8,attack:.001,release:.05}]);assert.ok(c.at(-1)<.2);
 const l=processAudioEffects(x,rate,[{type:'limiter',ceiling:-6}]);assert.ok(l.every(v=>Math.abs(v)<=.501188));
 const s=sine(1000),a=processAudioEffects(s,rate,[{type:'gain',db:0,automation:[{time:0,value:-20},{time:1,value:0}]}]);assert.ok(Math.abs(a[2])<Math.abs(s[2])*.11);assert.ok(Math.abs(a.at(-2))/Math.abs(s.at(-2))>.99);
 const t=processAudioEffects(x,rate,[{type:'transient',amount:1}]);assert.ok(Math.abs(t[0])>Math.abs(x[0]));assert.ok(t.every(Number.isFinite));
 const w=processAudioEffects(s,rate,[{type:'distortion',drive:10,mix:1}]);assert.notDeepEqual(w,s);assert.ok(w.every(v=>Math.abs(v)<=1));
});
test('all twelve effects remain finite and deterministic across Android-relevant rates',()=>{
 for(const sr of [8000,22050,44100,48000]){
  const x=Float32Array.from({length:Math.round(sr*.12)},(_,i)=>.3*Math.sin(i*2*Math.PI*440/sr));
  const types=['gain','filter','eq','distortion','delay','chorus','flanger','phaser','reverb','compressor','limiter','transient'];
  const chain=types.map(type=>({type}));
  const out=processAudioEffects(x,sr,chain);
  assert.ok(out.every(Number.isFinite));assert.deepEqual(out,processAudioEffects(x,sr,chain));
  assert.equal(out.length,x.length);
 }
 assert.throws(()=>normalizeAudioEffects([{type:'gain',automation:[{time:1,value:0},{time:1,value:3}]}]));
 assert.throws(()=>normalizeAudioEffects([{type:'chorus',depth:.03}]));
 assert.throws(()=>processAudioEffects(new Float32Array(80001),8000,[]));
});
test('notch suppresses centered tone and bandpass rejects out of band energy',()=>{
 const x=sine(1000),n=processAudioEffects(x,rate,[{type:'filter',mode:'notch',frequency:1000,q:1}]);
 assert.ok(rms(n)<.001);
 const low=sine(100),b=processAudioEffects(low,rate,[{type:'filter',mode:'bandpass',frequency:1000,q:2}]);assert.ok(rms(b)<rms(low)*.1);
});
