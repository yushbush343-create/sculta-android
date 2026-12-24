import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAudioMixer,renderAudioMixer } from '../app/src/main/assets/js/vfx-audio-mixer.mjs';
const rate=8000, samples=(v,n=rate)=>new Float32Array(n).fill(v), src=(v,n)=>({sampleRate:rate,samples:samples(v,n)});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
test('routes tracks, automated gain, postfader sends and inserts through independent buses',()=>{
 const config={tracks:[{id:'a',source:'a',bus:'dry'},{id:'b',source:'b',bus:'fx',offset:.25}],
 buses:[{id:'dry',gainDb:-6.020599913,sends:[{bus:'fx',gainDb:-6.020599913}]},{id:'fx',effects:[{type:'gain',db:-6.020599913}]}],
 master:{automation:[{time:0,value:0},{time:1,value:-6.020599913}]}};
 const a=src(.4),b=src(.2,2000),r=renderAudioMixer(config,{a,b},{sampleRate:rate,duration:1});
 near(r.samples[0],.25);near(r.samples[rate/4],.35*10**(-6.020599913*.25/20));
 assert.ok(r.samples.at(-1)<.14);
 near(a.samples[0],.4); // no source mutation
 near(r.busMeters.dry.peak,.2);near(r.busMeters.fx.peak,.15);
});
test('sidechain compressor ducks a separate bed and recovers after key ends',()=>{
 const config={tracks:[{id:'bed',source:'bed',bus:'music'},{id:'kick',source:'key',bus:'key',offset:.25}],
 buses:[{id:'music',sidechain:{bus:'key',threshold:-20,ratio:10,attack:.005,release:.05}},{id:'key',gainDb:0,output:null}]};
 const r=renderAudioMixer(config,{bed:src(.3),key:src(1,2000)},{sampleRate:rate,duration:1});
 near(r.samples[0],.3);
 assert.ok(r.samples[rate*.4]<.05,r.samples[rate*.4]);
 assert.ok(r.samples[rate*.6]>.12 && r.samples[rate*.6]<.3);
 assert.ok(r.samples.at(-1)>.29);
 assert.ok(r.busMeters.music.rms<.26);
});
test('cycle, missing route, invalid automation and nonfinite PCM rejected',()=>{
 for(const buses of [[{id:'a',output:'b'},{id:'b',output:'a'}],[{id:'a',sends:[{bus:'a'}]}],[{id:'a',output:'b',sidechain:{bus:'b'}},{id:'b'}],[{id:'a',output:'missing'}]])assert.throws(()=>normalizeAudioMixer({tracks:[],buses}));
 assert.throws(()=>normalizeAudioMixer({tracks:[{id:'a',source:'a',automation:[{time:1,value:0},{time:0,value:0}]}]}));
 assert.throws(()=>renderAudioMixer({tracks:[{id:'a',source:'a'}]},{a:{samples:new Float32Array([NaN]),sampleRate:rate}},{sampleRate:rate}));
});
test('track solo and mute suppress routed samples, empty output and limits are deterministic',()=>{
 const config={tracks:[{id:'a',source:'a',solo:true},{id:'b',source:'b'},{id:'c',source:'b',solo:true,mute:true}]};
 const r=renderAudioMixer(config,{a:src(.2),b:src(.4)},{sampleRate:rate,duration:1});
 near(r.samples[0],.2);
 assert.throws(()=>renderAudioMixer(config,{a:src(.2),b:src(.4)},{sampleRate:rate,duration:11}));
 assert.ok(renderAudioMixer({tracks:[]},{},{sampleRate:rate,duration:.1}).samples.every(x=>x===0));
});
test('trim, repeat, duration and fades apply to clip segment before effects',()=>{
 const wave=Float32Array.from({length:8000},(_,i)=>i<2000?.1:i<4000?.2:i<6000?.3:.4);
 const config={tracks:[{id:'t',source:'x',trimStart:.25,trimEnd:.75,loop:true,duration:1.25,fadeIn:.1,fadeOut:.1,offset:.1}]};
 const r=renderAudioMixer(config,{x:{samples:wave,sampleRate:rate}},{sampleRate:rate});
 assert.equal(r.samples.length,1.35*rate);
 near(r.samples[.1*rate],0);
 near(r.samples[.25*rate],.2);near(r.samples[.45*rate],.3);
 near(r.samples[.75*rate],.2);near(r.samples[.95*rate],.3);
 near(r.samples.at(-1),0);
 assert.throws(()=>normalizeAudioMixer({tracks:[{id:'t',source:'x',loop:true}]}));
 assert.throws(()=>normalizeAudioMixer({tracks:[{id:'t',source:'x',trimStart:.4,trimEnd:.3}]}));
 assert.throws(()=>renderAudioMixer({tracks:[{id:'t',source:'x',trimStart:1.1}]},{x:{samples:wave,sampleRate:rate}},{sampleRate:rate}));
});
test('master limiter runs after automated gain and remains a hard safety ceiling',()=>{
 const config={tracks:[{id:'a',source:'a'}],master:{gainDb:18,automation:[{time:0,value:0},{time:1,value:6}],effects:[{type:'limiter',ceiling:-6}]}};
 const r=renderAudioMixer(config,{a:src(.8)},{sampleRate:rate,duration:1});
 assert.ok(r.meter.peak<=10**(-6/20)+1e-6,r.meter.peak);
});
test('post-fader send automation and insert headroom preserve source and routing',()=>{
 const r=renderAudioMixer({tracks:[{id:'t',source:'a',bus:'dry'}],buses:[
  {id:'dry',output:null,gainDb:-6.020599913,sends:[{bus:'wet',automation:[{time:0,value:0},{time:1,value:-6.020599913}]}]},
  {id:'wet'}]},{a:src(.8)},{sampleRate:rate,duration:1});
 near(r.samples[0],.4);near(r.samples.at(-1),.4*10**(-6.020599913*(rate-1)/rate/20));
 assert.ok(r.busMeters.dry.peak<.401);
});
