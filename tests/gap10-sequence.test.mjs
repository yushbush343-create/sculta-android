import test from 'node:test';import assert from 'node:assert/strict';
import {TIMEBASE,frameTick,normalizeSequence,editSequence,sourceTick} from '../app/src/main/assets/js/media-sequence.mjs';
import {composeFrame} from '../app/src/main/assets/js/media-composite.mjs';
const S=TIMEBASE,H='a'.repeat(64),doc=()=>normalizeSequence({version:1,width:2,height:2,fps:{num:30000,den:1001},assets:[{id:'a',kind:'video',duration:20*S,hash:H},{id:'b',kind:'video',duration:20*S,hash:H}],tracks:[{id:'v',kind:'video',clips:[{id:'c',assetId:'a',start:0,duration:4*S,sourceIn:2*S},{id:'d',assetId:'b',start:4*S,duration:4*S,sourceIn:3*S}]}]});
test('rational frame ticks and source mapping',()=>{assert.equal(frameTick(30000,{num:30000,den:1001}),1001*S);let d=doc();assert.equal(sourceTick(d.tracks[0].clips[0],S),3*S);assert.throws(()=>normalizeSequence({...d,tracks:[{...d.tracks[0],clips:[{...d.tracks[0].clips[0],duration:30*S}]}]}));});
test('split, ripple, roll, slip and slide are immutable and maintain source bounds',()=>{let d=doc(),x=editSequence(d,'split',{trackId:'v',clipId:'c',tick:2*S,newId:'c2'});assert.equal(x.tracks[0].clips.length,3);assert.equal(x.tracks[0].clips[1].sourceIn,4*S);assert.equal(d.tracks[0].clips.length,2);x=editSequence(d,'roll',{trackId:'v',clipId:'c',delta:S});assert.equal(x.tracks[0].clips[0].duration,5*S);assert.equal(x.tracks[0].clips[1].start,5*S);assert.equal(x.tracks[0].clips[1].sourceIn,4*S);x=editSequence(d,'ripple',{trackId:'v',clipId:'c',delta:-S});assert.equal(x.tracks[0].clips[1].start,3*S);x=editSequence(d,'slip',{trackId:'v',clipId:'c',delta:S});assert.equal(x.tracks[0].clips[0].sourceIn,3*S);assert.throws(()=>editSequence(d,'slide',{trackId:'v',clipId:'c',delta:S}));});
test('layered crossfade and missing source are explicit',async()=>{let d=doc();d=normalizeSequence({...d,tracks:[...d.tracks,{id:'overlay',kind:'video',clips:[{id:'o',assetId:'b',start:0,duration:4*S,opacity:.5,transition:{kind:'fade',duration:S}}]}]});let g=await composeFrame(d,2*S,async(a,t)=>({width:2,height:2,rgba:new Uint8ClampedArray(Array.from({length:4},()=>a.id==='a'?[255,0,0,255]:[0,0,255,255]).flat())}));assert.deepEqual([...g.rgba.slice(0,4)],[188,0,188,255]);await assert.rejects(composeFrame(d,S,async()=>null),/missing/i);});
test('reverse-rate source mapping and slip/roll preserve exact sample tick intervals',()=>{
 let d=doc();d=normalizeSequence({...d,tracks:[{...d.tracks[0],clips:[{...d.tracks[0].clips[0],rate:{num:2,den:1},reverse:true},d.tracks[0].clips[1]]}]});const c=d.tracks[0].clips[0];assert.equal(sourceTick(c,0),10*S-1);assert.equal(sourceTick(c,S),8*S-1);let x=editSequence(d,'split',{trackId:'v',clipId:'c',tick:2*S,newId:'c2'});assert.equal(sourceTick(x.tracks[0].clips[0],S),sourceTick(c,S));assert.equal(sourceTick(x.tracks[0].clips[1],3*S),sourceTick(c,3*S));
 x=editSequence(d,'split',{trackId:'v',clipId:'d',tick:6*S,newId:'d2'});x=editSequence(x,'slide',{trackId:'v',clipId:'d',delta:S});assert.equal(x.tracks[0].clips[0].duration,5*S);assert.equal(x.tracks[0].clips[1].start,5*S);assert.equal(x.tracks[0].clips[1].sourceIn,3*S);assert.equal(x.tracks[0].clips[2].start,7*S);
});
test('proxy timing and hashes must match, serialization exact, fade/wipe and keyframe color',async()=>{
 const {verifyProxy,serializeSequence,parseSequence}=await import('../app/src/main/assets/js/media-sequence.mjs');let d=doc();assert.throws(()=>verifyProxy(d.assets[0],{originalHash:'b'.repeat(64),duration:20*S,hash:H}),/proxy/i);
 d.assets[0]=verifyProxy(d.assets[0],{originalHash:H,duration:20*S,hash:'c'.repeat(64)});assert.deepEqual(parseSequence(serializeSequence(d)),d);
 const a=d.tracks[0].clips[0];a.transition={kind:'wipe',duration:2*S};a.keyframes=[{tick:2*S,opacity:.5}];
 const g=await composeFrame(d,S,()=>({width:2,height:2,rgba:Uint8Array.from([255,0,0,255,255,0,0,255,255,0,0,255,255,0,0,255])}));assert.equal(g.rgba[3],191);assert.equal(g.rgba[7],0);
});

test('linear compositing preserves decoded aspect fit and cover',async()=>{
 let d=doc();d.width=4;d.height=4;const provider=()=>({width:4,height:2,rgba:new Uint8Array(4*2*4).fill(255)});
 let f=await composeFrame(d,S,provider);assert.equal(f.rgba[3],0);assert.equal(f.rgba[4*4+3],255);assert.equal(f.rgba[3*4*4+3],0);
 d.tracks[0].clips[0].fit='cover';f=await composeFrame(d,S,provider);assert(f.rgba.every(v=>v===255));
});
test('split and trim preserve animated value continuity at cut and retained source ticks',async()=>{
 const {animatedClip}=await import('../app/src/main/assets/js/media-composite.mjs');let d=doc();let c=d.tracks[0].clips[0];c.keyframes=[{tick:4*S,opacity:0,gain:0,transform:{x:1,y:0,scale:2,rotation:90}}];
 const original=normalizeSequence(d).tracks[0].clips[0],cut=editSequence(d,'split',{trackId:'v',clipId:'c',tick:2*S,newId:'split'});
 for(const t of [S,2*S,3*S,4*S-1]){const clip=cut.tracks[0].clips.find(x=>x.start<=t&&t<x.start+x.duration);const a=animatedClip(original,t),b=animatedClip(clip,t);assert(Math.abs(a.opacity-b.opacity)<1e-6);assert(Math.abs(a.gain-b.gain)<1e-6);assert(Math.abs(a.transform.rotation-b.transform.rotation)<1e-6);}
 const trim=editSequence(d,'trim',{trackId:'v',clipId:'c',start:S,end:3*S});assert(Math.abs(animatedClip(trim.tracks[0].clips[0],2*S).opacity-.5)<1e-6);
});
