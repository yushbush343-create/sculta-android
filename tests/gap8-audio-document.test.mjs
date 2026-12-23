import test from 'node:test'; import assert from 'node:assert/strict';
import { createAudioDocument, normalizeAudioDocument, renderAudioDocument, importAudioSample, encodeAudioWav } from '../app/src/main/assets/js/vfx-audio-document.mjs';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { packVfx, unpackVfx } from '../app/src/main/assets/js/vfx-roblox.mjs';
import { editClip, decodeWav } from '../app/src/main/assets/js/vfx-audio-clip.mjs';
test('editable audio preset and effects survive effect package; legacy does not acquire audio document',()=>{
 const a=createAudioDocument();a.effects=[{type:'gain',db:-6}];const fx=normalizeAsset({id:'audio',audio:a});
 assert.deepEqual(unpackVfx(packVfx(fx)).audio,fx.audio);
 const before=renderAudioDocument(fx.audio),again=renderAudioDocument(unpackVfx(packVfx(fx)).audio);
 assert.deepEqual(before.samples,again.samples);assert.ok(before.samples.some(x=>x!==0));
 assert.equal(normalizeAsset({id:'old'}).audio,undefined);
 assert.throws(()=>normalizeAudioDocument({...a,version:99}));
});
test('WAV import, immutable trim, and re-export use original sample data',()=>{
 const src=Float32Array.from({length:8000},(_,i)=>.5*Math.sin(i/10)),d=importAudioSample(encodeAudioWav(src,8000),'sample.wav');
 d.clip=editClip(d.clip,{type:'trim',start:100,end:500});d.sampleRate=8000;
 const normalized=normalizeAudioDocument(d),result=renderAudioDocument(normalized);
 assert.equal(result.samples.length,400);assert.ok(Math.abs(result.samples[3]-src[103])<.0001);
 assert.equal(decodeWav(encodeAudioWav(result.samples,result.sampleRate)).samples.length,400);
 assert.throws(()=>normalizeAudioDocument({...d,sample:{...d.sample,data:'oops'}}));
});
test('graph mode renders editable graph and changes PCM after parameter edits',()=>{
 const d=createAudioDocument();d.mode='graph';d.duration=.2;d.sampleRate=8000;
 const before=renderAudioDocument(d);d.graph.nodes[0].params.frequency=320;
 assert.notDeepEqual(renderAudioDocument(d).samples,before.samples);
 assert.throws(()=>normalizeAudioDocument({...d,duration:11}));
});
