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
