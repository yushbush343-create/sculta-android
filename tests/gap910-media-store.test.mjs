import {test} from 'node:test';import assert from 'node:assert/strict';import {sniffMedia,mediaHash} from '../app/src/main/assets/js/production-media-store.mjs';
test('media bytes sniffing is not filename based and rejects unknown files',async()=>{const wav=new Uint8Array(44);wav.set(new TextEncoder().encode('RIFF'),0);wav.set(new TextEncoder().encode('WAVE'),8);assert.deepEqual(sniffMedia(wav),{kind:'audio',mime:'audio/wav'});assert.equal((await mediaHash(wav)).length,64);assert.throws(()=>sniffMedia(new Uint8Array(50)),/Unsupported/);});
test('production extension roundtrips old project without new required fields',async()=>{
 const {createProject,serializeProject,parseProject}=await import('../app/src/main/assets/js/project-core.mjs');
 const {normalizeSequence}=await import('../app/src/main/assets/js/media-sequence.mjs');
 const old=createProject({name:'Legacy',script:'cube = box(1,1,1)'});assert.equal(old.production,undefined);
 const sequence=normalizeSequence({version:1,width:320,height:240,fps:{num:30000,den:1001},assets:[],tracks:[]});
 const input=createProject({name:'Media',script:'cube = box(1,1,1)',production:{sequence,render:{width:64,height:48,frameEnd:23},audioSettings:{masterGain:.8}}});const restored=parseProject(serializeProject(input));assert.deepEqual(restored.production,input.production);assert.equal(restored.production.sequence.fps.den,1001);assert.equal(restored.production.audioSettings.masterGain,.8);
});
test('Radiance HDR and AOV preserve linear radiance and exact object ID bytes',async()=>{const{encodeRadianceHDR,encodeAOV}=await import('../app/src/main/assets/js/production-render-formats.mjs');const pixels=new Float32Array([4,2,1,1]);const hdr=encodeRadianceHDR(pixels,1,1);assert.deepEqual([...hdr.slice(-4)],[128,64,32,131]);const raw=encodeAOV({width:1,height:1,passes:{objectIds:new Uint32Array([0xdeadbeef])}},'objectIds');assert.equal(new DataView(raw.buffer).getUint32(raw.length-4,true),0xdeadbeef);});
