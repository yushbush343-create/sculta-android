import test from 'node:test';
import assert from 'node:assert/strict';
import {exportRoblox,unpackVfx} from '../app/src/main/assets/js/vfx-roblox.mjs';
import {bakeRobloxPackage} from '../app/src/main/assets/js/vfx-bake.mjs';
import {createAudioDocument,renderAudioDocument,encodeAudioWav} from '../app/src/main/assets/js/vfx-audio-document.mjs';
const asset={id:'sfx',duration:1,loop:false,emitters:[],volumes:[],materials:[],audio:{...createAudioDocument(),mode:'graph',sampleRate:8000,duration:.35},
 audioEvents:{bindings:[{id:'hit',event:'impact',sound:'impact'}],reactive:[{parameter:'x',band:'rms'}],spatial:{enabled:true,doppler:true}}};
const entries=zip=>{
 const out={}; const v=new DataView(zip.buffer,zip.byteOffset,zip.byteLength);
 for(let p=0;v.getUint32(p,true)===0x04034b50;){
  const size=v.getUint32(p+18,true),n=v.getUint16(p+26,true),e=v.getUint16(p+28,true),at=p+30+n+e;
  const name=new TextDecoder().decode(zip.subarray(p+30,p+30+n));out[name]=zip.subarray(at,at+size);p=at+size;
 }
 return out;
};
test('custom audio document exported as exact authored WAV, no automatic cue injection',async()=>{
 const result=await bakeRobloxPackage({asset}),files=entries(result.bytes),text=name=>new TextDecoder().decode(files[name]);
 const expected=renderAudioDocument(asset.audio);
 assert.deepEqual(files['CustomSound.wav'],encodeAudioWav(expected.samples,expected.sampleRate));
 const report=JSON.parse(text('Report.json'));assert.equal(report.customAudio.file,'CustomSound.wav');assert.equal(report.customAudio.timed,false);
 assert.match(text('README.txt'),/CustomSound\.wav/);assert.match(text('README.txt'),/not automatically/i);
 assert.ok(!text('Effect.txt').includes('CustomSound.wav'));
 assert.deepEqual(unpackVfx(files['Effect.json']).audio.mode,'graph');
});
test('audio event bindings, reactive and spatial features are explicit export losses',()=>{
 const r=exportRoblox(asset).report;for(const key of ['audio.events','audio.reactive','audio.spatial'])assert.ok(r.losses.some(l=>l.feature===key&&l.level==='lost'),key);
 assert.equal(r.counts.lost,r.losses.filter(l=>l.level==='lost').length);
 const plain=exportRoblox({...asset,audio:undefined,audioEvents:{bindings:[{id:'off',event:'death',sound:'impact',enabled:false}]}}).report;
 assert.ok(!plain.losses.some(l=>l.feature.startsWith('audio.')));
});
