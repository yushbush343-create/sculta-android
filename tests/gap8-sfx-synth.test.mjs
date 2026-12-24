import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeSound, encodeWav } from '../app/src/main/assets/js/vfx-sfx-synth.mjs';

const IDS=['flame','crackle','wind','arc','sparks','rain','snow','impact','explosion','fireball','cloud','magic','whoosh','splash','ice','dissolve','shock','smoke','rumble','metal'];
test('all twenty procedural SFX are finite, bounded, distinct and smoothly faded',()=>{
 const seen=new Set();
 for(const id of IDS){
  const s=synthesizeSound(id,{sampleRate:8000,seed:42});
  assert.ok(s instanceof Float32Array,id);
  assert.ok(s.length>=800&&s.length<=32000,id);
  assert.ok(s.every(Number.isFinite),id);
  let peak=0,energy=0,hash=0;
  for(let i=0;i<s.length;i++){
   peak=Math.max(peak,Math.abs(s[i]));energy+=s[i]*s[i];
   hash=Math.imul(31,hash)+Math.round(s[i]*10000)|0;
  }
  assert.ok(peak<=.8 && peak>.05,id);
  assert.ok(Math.sqrt(energy/s.length)>.005,id);
  assert.ok(Math.abs(s[0])<1e-6&&Math.abs(s.at(-1))<1e-6,id);
  assert.ok(!seen.has(hash),id);seen.add(hash);
 }
});
test('same seed gives byte-identical output and different seeds change texture',()=>{
 for(const id of IDS){
  const a=synthesizeSound(id,{sampleRate:8000,seed:12}),b=synthesizeSound(id,{sampleRate:8000,seed:12}),c=synthesizeSound(id,{sampleRate:8000,seed:13});
  assert.deepEqual(a,b,id);assert.notDeepEqual(a,c,id);
 }
});
test('sample-rate and request limits reject nonfinite or unsupported input',()=>{
 for(const sampleRate of [0,Infinity,NaN,7999,48001,10000.25]) assert.throws(()=>synthesizeSound('wind',{sampleRate}));
 for(const seed of [NaN,Infinity,-1,1.2,2**32])assert.throws(()=>synthesizeSound('wind',{seed}));
 assert.throws(()=>synthesizeSound('unknown'));
});
test('PCM16 WAV header, size, signs and clipping follow little-endian mono layout',()=>{
 const bytes=encodeWav(new Float32Array([-2,-.5,0,.5,2]),22050),v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const chunk=(at,n)=>String.fromCharCode(...bytes.subarray(at,at+n));
 assert.equal(chunk(0,4),'RIFF');assert.equal(v.getUint32(4,true),bytes.length-8);assert.equal(chunk(8,4),'WAVE');
 assert.equal(chunk(12,4),'fmt ');assert.equal(v.getUint16(20,true),1);assert.equal(v.getUint16(22,true),1);
 assert.equal(v.getUint32(24,true),22050);assert.equal(v.getUint32(28,true),44100);assert.equal(v.getUint16(32,true),2);assert.equal(v.getUint16(34,true),16);
 assert.equal(chunk(36,4),'data');assert.equal(v.getUint32(40,true),10);
 assert.deepEqual(Array.from({length:5},(_,i)=>v.getInt16(44+2*i,true)),[-32768,-16384,0,16384,32767]);
 assert.throws(()=>encodeWav(new Float32Array([NaN]),22050));assert.throws(()=>encodeWav(new Float32Array(1),0));
});
