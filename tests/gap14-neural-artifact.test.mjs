import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectDiffuseArtifact} from '../app/src/main/assets/js/ai-texture-artifact.mjs';
const pixels=(value)=>new Uint8ClampedArray(512*512*4).map((_,i)=>i%4===3?255:value(i>>2));
test('diffuse artifact rejects flat black/white transparent malformed, reports actual candidate variation',()=>{
 const im=data=>({width:512,height:512,data});
 for(const n of [0,128,255]) assert.throws(()=>inspectDiffuseArtifact(im(pixels(()=>n))),/variation/);
 const p=pixels(i=>i%512);p[3]=0;assert.throws(()=>inspectDiffuseArtifact(im(p)),/opaque/);
 p[3]=255;const result=inspectDiffuseArtifact(im(p));assert.ok(result.luminanceStdDev>20&&result.edgeMean>0);
 assert.throws(()=>inspectDiffuseArtifact({...im(p),width:511}),/dimensions/);
});
test('rejects mismatched provenance and oversized or wrong-dimension PNG before decode',async()=>{
 const {validateDiffuseManifest,validateDiffusePng,SDXL_ARTIFACT_MODEL,SDXL_ARTIFACT_REVISION}=await import('../app/src/main/assets/js/ai-texture-artifact.mjs');
 const manifest={provenance:{provider:'sdxl-material',model:SDXL_ARTIFACT_MODEL,revision:SDXL_ARTIFACT_REVISION,seed:7},metrics:{width:512,height:512},assets:[{name:'basecolor.png',kind:'image',mime:'image/png',bytes:100,sha256:'0'.repeat(64)}]};
 assert.equal(validateDiffuseManifest(manifest,7).name,'basecolor.png');
 assert.throws(()=>validateDiffuseManifest(manifest,6),/provenance/);
 assert.throws(()=>validateDiffuseManifest({...manifest,assets:[{...manifest.assets[0],bytes:5*1024*1024}]},7),/limits/);
 const bytes=new Uint8Array(45);bytes.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);const v=new DataView(bytes.buffer);v.setUint32(16,512);v.setUint32(20,512);assert.throws(()=>validateDiffusePng(bytes),/RGB/);v.setUint32(16,513);assert.throws(()=>validateDiffusePng(bytes),/512/);
});

// Tiny valid PNG envelope fixture: zlib RGB scanlines from known bytes; this
// tests the PNG parser independently of browser-specific error recovery.
test('diffuse PNG rejects corrupt CRC, unknown critical chunks and separated IDATs',async()=>{
 const {deflateSync}=await import('node:zlib');
 const {validateDiffusePng}=await import('../app/src/main/assets/js/ai-texture-artifact.mjs');
 const {crc32}=await import('../app/src/main/assets/js/surface-stream.mjs');
 const chunk=(type,data=Buffer.alloc(0))=>{
  const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);out.write(type,4);
  out.set(data,8);out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out;
 };
 const header=Buffer.alloc(13);header.writeUInt32BE(512);header.writeUInt32BE(512,4);header.set([8,2],8);
 const prefix=[Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header)];
 const compressed=deflateSync(Buffer.alloc((512*3+1)*512)),half=Math.floor(compressed.length/2),end=chunk('IEND');
 const image=Buffer.concat([...prefix,chunk('IDAT',compressed),end]);
 assert.equal(validateDiffusePng(image),image);
 const corrupt=Buffer.from(image);corrupt[corrupt.length-1]^=1;
 assert.throws(()=>validateDiffusePng(corrupt),/crc/i);
 assert.throws(()=>validateDiffusePng(Buffer.concat([...prefix,chunk('BADX'),chunk('IDAT',compressed),end])),/critical/i);
 assert.throws(()=>validateDiffusePng(Buffer.concat([...prefix,chunk('IDAT',compressed.subarray(0,half)),chunk('tEXt',Buffer.from('x\0y')),chunk('IDAT',compressed.subarray(half)),end])),/IDAT/i);
});

test('diffuse manifest binds exact requested prompt/seed and effective SDXL settings and license',async()=>{
 const {validateDiffuseManifest,SDXL_ARTIFACT_MODEL,SDXL_ARTIFACT_REVISION}=await import('../app/src/main/assets/js/ai-texture-artifact.mjs');
 const manifest={provenance:{provider:'sdxl-material',model:SDXL_ARTIFACT_MODEL,revision:SDXL_ARTIFACT_REVISION,seed:7,
  prompt:'  rough stone  ',settings:{prompt:'rough stone',negativePrompt:'',steps:25,seed:7},license:'CreativeML Open RAIL++-M (separate use restrictions)'},
  metrics:{width:512,height:512},assets:[{name:'basecolor.png',kind:'image',mime:'image/png',bytes:100,sha256:'0'.repeat(64)}]};
 assert.equal(validateDiffuseManifest(manifest,7,'  rough stone  ').name,'basecolor.png');
 for(const mutate of [p=>p.settings.steps=40,p=>p.settings.seed=8,p=>p.settings.prompt='another swatch',p=>p.settings.negativePrompt='changed',p=>delete p.settings,p=>p.license='unknown']){
  const changed=structuredClone(manifest);mutate(changed.provenance);
  assert.throws(()=>validateDiffuseManifest(changed,7,'  rough stone  '),/provenance|settings|license/i);
 }
});
