import test from 'node:test';import assert from 'node:assert/strict';
import {createNativeCodecClient,encodeNativeMp4} from '../app/src/main/assets/js/native-media-encoder.mjs';
function mock(){const host={},messages=[];host.NativeBridge={productionCodec(id,op,json,encoded){messages.push({id,op,args:JSON.parse(json),encoded});queueMicrotask(()=>host.onNativeProductionCodec(id,true,JSON.stringify(op==='probe'?{supported:true}:op==='finish'?{mime:'video/mp4',data:'AAAAHGZ0eXBpc29t'}:{})));}};return {host,messages};}
test('native codec adapter serializes start/video/audio/finish with exact interleaved boundaries',async()=>{
 const {host,messages}=mock();
 const client=createNativeCodecClient(host),audio={left:new Float32Array(4800).fill(.5),right:new Float32Array(4800).fill(-.5),rate:48000};
 const blob=await encodeNativeMp4({width:2,height:2,fps:30,frameCount:3,audio,frameAt:()=>({width:2,height:2,rgba:new Uint8Array(16)}),client});
 assert.equal(blob.type,'video/mp4');
 assert.deepEqual(messages.map(m=>m.op),['probe','start','audio','video','audio','video','audio','video','finish']);
 assert.deepEqual(messages.filter(m=>m.op==='video').map(m=>m.args.index),[0,1,2]);
 assert.deepEqual(messages.filter(m=>m.op==='audio').map(m=>m.args.offset),[0,1600,3200]);
 assert.equal(messages[1].args.includeAudio,true);client.dispose();
});
test('native encoder cancels failed frame provider and ignores late response',async()=>{
 const {host,messages}=mock(),client=createNativeCodecClient(host);
 await assert.rejects(encodeNativeMp4({width:2,height:2,fps:30,frameCount:1,frameAt:()=>{throw Error('bad frame');},client}),/bad frame/i);
 assert.equal(messages.at(-1).op,'cancel');client.dispose();
});
