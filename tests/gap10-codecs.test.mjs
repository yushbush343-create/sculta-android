import test from 'node:test';import assert from 'node:assert/strict';
import {frameTimestamp,frameDuration,normalizeMediaSettings,probeMediaCodecs} from '../app/src/main/assets/js/media-codecs.mjs';
import {muxWebM,muxMp4} from '../app/src/main/assets/js/media-mux.mjs';
const packet=(timestamp,duration,data,key=true)=>({timestamp,duration,data:Uint8Array.from(data),key});
test('integer rational timestamps preserve contiguous frame duration for NTSC and 24/30 fps',()=>{
 for(const fps of [{num:30000,den:1001},{num:24,den:1},{num:30,den:1}]){
  let last=0;for(let i=0;i<10000;i++){assert.equal(frameTimestamp(i,fps),last);last+=frameDuration(i,fps);}
  assert.equal(last,Math.round(1e6*10000*fps.den/fps.num));
 }
});
test('media settings reject invalid dimensions, unsupported format, and excessive output budget',()=>{
 const o={format:'webm',width:640,height:360,fps:{num:24,den:1},frameCount:12};
 assert.equal(normalizeMediaSettings(o).frameCount,12);
 for(const change of [{width:0},{width:641},{height:10000},{fps:{num:1,den:0}},{frameCount:0},{format:'avi'},{maxBytes:1e10}])assert.throws(()=>normalizeMediaSettings({...o,...change}));
});
test('codec probing reports absent platform without misrepresenting support',async()=>{
 const result=await probeMediaCodecs({width:640,height:360},{VideoEncoder:null,AudioEncoder:null});
 assert.equal(result.mp4.supported,false);assert.equal(result.webm.supported,false);assert.match(result.webm.reason,/unavailable/i);
});
test('WebM mux validates packets, metadata and produces EBML signature',async()=>{
 const data={width:320,height:240,video:[packet(0,33333,[0,1,2])],audio:[],duration:33333,maxBytes:10000};
 const out=muxWebM(data);assert.equal(out.type,'video/webm');assert.deepEqual(new Uint8Array(await out.arrayBuffer()).slice(0,4),Uint8Array.of(0x1a,0x45,0xdf,0xa3));
 assert.throws(()=>muxWebM({...data,maxBytes:1}),/budget/i);
 assert.throws(()=>muxWebM({...data,video:[packet(2,1,[0]),packet(1,1,[0])]}),/timestamp/i);
});
test('MP4 mux produces ftyp/moov/mdat and rejects missing H264 config',async()=>{
 const data={width:320,height:240,video:[packet(0,33333,[0,0,0,1,0x65])],audio:[],videoConfig:Uint8Array.of(1,66,0,31,0xff,0xe1,0,1,0x67,1,0,1,0x68),duration:33333,maxBytes:10000};
 const out=muxMp4(data);assert.equal(out.type,'video/mp4');
 const bytes=new Uint8Array(await out.arrayBuffer()),str=String.fromCharCode(...bytes);
 assert.equal(str.slice(4,8),'ftyp');assert(str.includes('moov')&&str.includes('mdat'));
 assert.throws(()=>muxMp4({...data,videoConfig:null}),/config/i);
});
test('ISO BMFF parser distinguishes MP4 video and M4A audio track from actual sample handlers',async()=>{
 const {inspectIsoBmff}=await import('../app/src/main/assets/js/media-codecs.mjs');
 const data={width:320,height:240,video:[packet(0,33333,[0,0,0,1,0x65])],audio:[packet(0,21333,[0x21,0x10])],videoConfig:Uint8Array.of(1,66,0,31,0xff,0xe1,0,1,0x67,1,0,1,0x68),audioConfig:Uint8Array.of(0x11,0x90),duration:33333,maxBytes:10000};
 const blob=muxMp4(data),bytes=new Uint8Array(await blob.arrayBuffer());const info=inspectIsoBmff(bytes);
 assert.equal(info.kind,'video');assert.equal(info.tracks.length,2);assert(info.tracks.some(t=>t.codec==='avc1'&&t.width===320&&t.height===240));assert(info.tracks.some(t=>t.codec==='mp4a'));
 // Build a minimal, valid size-bounded audio-only moov from real mux output.
 const dv=new DataView(bytes.buffer);let moovAt=0,moovSize=0;for(let i=0;i<bytes.length;){const n=dv.getUint32(i),type=String.fromCharCode(...bytes.subarray(i+4,i+8));if(type==='moov'){moovAt=i;moovSize=n;break;}i+=n;}
 const tracks=[];for(let i=moovAt+8;i<moovAt+moovSize;){const n=dv.getUint32(i),type=String.fromCharCode(...bytes.subarray(i+4,i+8));if(type==='trak')tracks.push(bytes.slice(i,i+n));i+=n;}
 const audioOnly=new Uint8Array(8+tracks[1].length);new DataView(audioOnly.buffer).setUint32(0,audioOnly.length);audioOnly.set(Uint8Array.from('moov',x=>x.charCodeAt(0)),4);audioOnly.set(tracks[1],8);
 assert.equal(inspectIsoBmff(audioOnly).kind,'audio');
 assert.throws(()=>inspectIsoBmff(Uint8Array.of(0,0,0,40,109,111,111,118)),/box/i);
});
test('bounded WebM metadata identifies audio/video tracks and rejects invalid EBML size',async()=>{
 const {inspectWebM}=await import('../app/src/main/assets/js/media-codecs.mjs');
 const blob=muxWebM({width:320,height:240,video:[packet(0,33333,[0,1,2])],audio:[packet(0,20000,[0x11])],duration:33333});
 const bytes=new Uint8Array(await blob.arrayBuffer()),info=inspectWebM(bytes);
 assert.equal(info.kind,'video');assert.equal(info.mime,'video/webm');assert(info.tracks.some(t=>t.type==='video'&&t.width===320&&t.height===240));assert(info.tracks.some(t=>t.type==='audio'&&t.codec==='A_OPUS'));
 assert.throws(()=>inspectWebM(Uint8Array.of(0x1a,0x45,0xdf,0xa3,0xfe)),/EBML/i);
 // Minimal audio-only Matroska: header, unknown-sized segment, one Opus track.
 const audioOnly=Uint8Array.of(0x1a,0x45,0xdf,0xa3,0x87,0x42,0x82,0x84,0x77,0x65,0x62,0x6d,0x18,0x53,0x80,0x67,0xff,0x16,0x54,0xae,0x6b,0x8d,0xae,0x8b,0x83,0x81,0x02,0x86,0x86,0x41,0x5f,0x4f,0x50,0x55,0x53);
 assert.equal(inspectWebM(audioOnly).kind,'audio');assert.equal(inspectWebM(audioOnly).mime,'audio/webm');
});
test('MP4 handles packet table lengths over JavaScript spread argument limit',()=>{
 const count=140000, data=Uint8Array.of(0x21),samples=Array.from({length:count},(_,i)=>({timestamp:i*20000,duration:20000,data,key:false}));
 const blob=muxMp4({width:16,height:16,video:[packet(0,2800000000,[0,0,0,1,0x65])],audio:samples,duration:2800000000,videoConfig:Uint8Array.of(1,66,0,31,0xff,0xe1,0,1,0x67,1,0,1,0x68),audioConfig:Uint8Array.of(0x11,0x90),maxBytes:4*1024*1024});
 assert(blob.size>count);
});
test('media duration and rational timebase are numerically bounded',()=>{
 assert.throws(()=>normalizeMediaSettings({fps:1,frameCount:72000}),/duration/i);
 assert.equal(normalizeMediaSettings({fps:30,frameCount:18000}).frameCount,18000);
 const f={num:3000000000000001,den:100000000000000};
 assert.throws(()=>frameTimestamp(99999,f),/rational/i);
});
