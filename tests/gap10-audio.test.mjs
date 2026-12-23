import test from 'node:test';
import assert from 'node:assert/strict';
import {mixMediaAudio,renderAudioBlocks,waveformPeaks,resamplePCM} from '../app/src/main/assets/js/media-audio.mjs';
const T=720000,rate=8000;
const assets=new Map([['voice',{rate,channels:[new Float32Array(rate).fill(.5)]}]]);
const clip={id:'a',assetId:'voice',start:T/2,duration:T,sourceIn:0,rate:{num:1,den:1}};
const project={version:1,tracks:[{id:'t',kind:'audio',clips:[clip]}]};
test('mix exact timeline ticks, sample accurate pan automation and fades',()=>{
 const p={...project,tracks:[{...project.tracks[0],pan:-1,automation:{gain:[{tick:0,value:0},{tick:T,value:1}]},clips:[{...clip,fadeIn:T/4}]}]};
 const m=mixMediaAudio(p,assets,{rate,durationTicks:2*T});
 assert.equal(m.left.length,2*rate);assert.equal(m.left[rate/2],0);assert.equal(m.right[rate],0);assert.ok(Math.abs(m.left[rate]-.5)<1e-6);assert.ok(m.left[rate*2-1]===0);
});
test('streaming DSP block boundary invariant, gain, buses, limiter and delay',()=>{
 const p={...project,masterGain:1,audioBuses:[{id:'music',gain:2,effects:[{type:'delay',time:.05,feedback:.2,mix:.5}]}],tracks:[{...project.tracks[0],bus:'music',gain:2}]};
 const a=mixMediaAudio(p,assets,{rate,durationTicks:2*T,blockFrames:127}),b=mixMediaAudio(p,assets,{rate,durationTicks:2*T,blockFrames:512});
 assert.deepEqual(a.left,b.left);assert.deepEqual(a.right,b.right);assert.ok(Math.max(...a.left)<=1);assert.ok(a.left[12010]>0);
 let count=0;for(const block of renderAudioBlocks(p,assets,{rate,durationTicks:2*T,blockFrames:73})){assert.ok(block.left.length<=73);count+=block.left.length;}assert.equal(count,rate*2);
});
test('resample uses anti-alias lowpass; waveform keeps min/max and deterministic bin edges',()=>{
 const x={rate:48000,channels:[Float32Array.from({length:48000},(_,i)=>Math.sin(2*Math.PI*12000*i/48000))]};
 const y=resamplePCM(x,8000);assert.equal(y.channels[0].length,8000);let energy=0;for(let i=64;i<y.channels[0].length-64;i++)energy+=y.channels[0][i]**2;assert.ok(Math.sqrt(energy/7872)<.01);
 const w=waveformPeaks({rate:8000,channels:[Float32Array.of(-.5,.25,.75,-1)]},2);assert.deepEqual(Array.from(w.channels[0].min),[-.5,-1]);assert.deepEqual(Array.from(w.channels[0].max),[.25,.75]);
});
test('city normalized media sequence and validated serialized mix overlay integrate',async()=>{
 const {normalizeSequence}=await import('../app/src/main/assets/js/media-sequence.mjs'),{applyMediaMixSettings}=await import('../app/src/main/assets/js/media-audio.mjs');
 const seq=normalizeSequence({version:1,assets:[{id:'voice',kind:'audio',duration:T,hash:'a'.repeat(64)}],tracks:[{id:'t',kind:'audio',clips:[{...clip,keyframes:[{tick:0,gain:0},{tick:T,gain:1}]}]}]});
 const settings=JSON.parse(JSON.stringify({tracks:{t:{pan:1,bus:'b'}},audioBuses:[{id:'b',gain:.5}],masterGain:1}));
 const resolved=applyMediaMixSettings(seq,settings),m=mixMediaAudio(resolved,assets,{rate,durationTicks:2*T});
 assert.equal(m.right[rate/2],0);assert.equal(m.left[rate],0);assert.ok(Math.abs(m.right[rate]-.125)<1e-6);assert.equal(seq.tracks[0].pan,0);
 assert.throws(()=>applyMediaMixSettings(seq,{tracks:{t:{bus:'missing'}}}),/bus/);assert.throws(()=>applyMediaMixSettings(seq,{masterGain:NaN}),/gain/);
});
