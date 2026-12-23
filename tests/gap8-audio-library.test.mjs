import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_PRESETS,getAudioPreset,renderAudioPreset,normalizeAudioPreset,AUDIO_LAYER_FIELDS } from '../app/src/main/assets/js/vfx-audio-library.mjs';
test('120 authored editable presets, twelve in each category, distinct layer recipes',()=>{
 assert.equal(AUDIO_PRESETS.length,120);
 assert.equal(new Set(AUDIO_PRESETS.map(p=>p.id)).size,120);
 const categories=Object.groupBy(AUDIO_PRESETS,p=>p.category);
 assert.equal(Object.keys(categories).length,10);
 for(const group of Object.values(categories))assert.equal(group.length,12);
 const shapes=new Set();
 for(const p of AUDIO_PRESETS){
  assert.ok(p.layers.length>=2,p.id);
  assert.ok(p.layers.every(l=>l.type&&Number.isFinite(l.gain)),p.id);
  const tags=JSON.stringify(p.layers);
  assert.ok(!shapes.has(tags),p.id);shapes.add(tags);
  const copy=getAudioPreset(p.id);copy.layers[0].gain=0;
  assert.notEqual(getAudioPreset(p.id).layers[0].gain,0);
 }
});
test('all generated previews are finite, unique, smooth and non-silent',()=>{
 const hashes=new Set();
 for(const p of AUDIO_PRESETS){
  const s=renderAudioPreset(p,{sampleRate:8000,seed:12});
  assert.ok(s instanceof Float32Array&&s.length<=32000&&s.length>100,p.id);
  let peak=0,rms=0,h=0;
  for(const v of s){assert.ok(Number.isFinite(v),p.id);peak=Math.max(peak,Math.abs(v));rms+=v*v;h=Math.imul(31,h)+Math.round(v*65536)|0;}
  assert.ok(peak<=.8&&peak>.03,p.id);assert.ok(Math.sqrt(rms/s.length)>.002,p.id);
  assert.ok(Math.abs(s[0])<1e-8&&Math.abs(s.at(-1))<1e-8,p.id);
  assert.ok(!hashes.has(h),p.id);hashes.add(h);
 }
});
test('parameters are editable, deterministic, and validated before synthesis',()=>{
 const p=getAudioPreset('horror-breath');
 const a=renderAudioPreset(p,{sampleRate:8000,seed:2});
 assert.deepEqual(a,renderAudioPreset(p,{sampleRate:8000,seed:2}));
 p.layers[0].gain=0;assert.notDeepEqual(a,renderAudioPreset(p,{sampleRate:8000,seed:2}));
 assert.throws(()=>renderAudioPreset({...p,duration:Infinity}));
 assert.throws(()=>renderAudioPreset({...p,layers:[{type:'bogus'}]}));
 assert.throws(()=>renderAudioPreset(p,{sampleRate:0}));
 assert.throws(()=>getAudioPreset('missing'));
});

test('canonical editable recipes preserve field data, reject invalid inputs and allow silence',()=>{
 const p=getAudioPreset('horror-breath');p.untrusted='extra';p.layers[0].unused='extra';
 const clean=normalizeAudioPreset(p);
 assert.ok(!Object.hasOwn(clean,'untrusted'));assert.ok(!Object.hasOwn(clean.layers[0],'unused'));
 assert.deepEqual(Object.keys(clean.layers[0]),['type',...AUDIO_LAYER_FIELDS.noise]);
 for(const l of clean.layers)l.gain=0;
 assert.ok(renderAudioPreset(clean,{sampleRate:8000}).every(x=>x===0));
});
