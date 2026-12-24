import test from 'node:test';import assert from 'node:assert/strict';import {normalizeAudioGraph,renderAudioGraph} from '../app/src/main/assets/js/vfx-audio-graph.mjs';
const n=(id,type,params={})=>({id,type,params});const e=(from,to,input)=>({from,to,...(input?{input}:{})});const g=(nodes,edges=[],output=nodes.at(-1).id)=>({version:1,nodes,edges,output});const render=(graph,settings={})=>renderAudioGraph(graph,{sampleRate:8000,duration:1,...settings});const rms=a=>Math.sqrt(a.reduce((n,x)=>n+x*x,0)/a.length);const amplitude=(a,f,sr=8000)=>{let r=0,i=0;for(let k=0;k<a.length;k++){r+=a[k]*Math.cos(2*Math.PI*f*k/sr);i+=a[k]*Math.sin(2*Math.PI*f*k/sr);}return 2*Math.hypot(r,i)/a.length;};
test('typed graph normalizes and rejects cycles, bad parameters and invalid edges',()=>{const p=g([n('a','oscillator'),n('b','gain')],[e('a','b')]);assert.equal(normalizeAudioGraph(p).edges[0].input,'signal');for(const q of [g([n('a','gain'),n('b','gain')],[e('a','b'),e('b','a')]),g([n('a','oscillator'),n('b','noise')],[e('a','b')]),g([n('a','oscillator'),n('b','fm')],[e('a','b','signal')]),g([n('a','noise'),n('a','gain')]),g([n('a','oscillator',{frequency:Infinity})]),g([n('a','noise'),n('b','noise'),n('c','gain')],[e('a','c'),e('b','c')])])assert.throws(()=>normalizeAudioGraph(q));});
test('sine, gain and branching mix use real numerical DSP',()=>{const graph=g([n('s','oscillator',{frequency:250}),n('a','gain',{gain:.25}),n('b','gain',{gain:.25}),n('m','mix')],[e('s','a'),e('s','b'),e('a','m'),e('b','m')]);const a=render(graph);assert.equal(a.length,8000);assert.ok(Math.abs(amplitude(a,250)-.5)<1e-5);assert.ok(Math.abs(rms(a)-Math.sqrt(.125))<1e-5);});
test('square/saw/triangle high notes reject beyond-Nyquist harmonics',()=>{for(const wave of ['square','saw','triangle']){const a=render(g([n('s','oscillator',{wave,frequency:2000})]));assert.ok(amplitude(a,2000)>.5);for(const f of [1000,3000])assert.ok(amplitude(a,f)<1e-5,wave+' alias '+f);}});
test('noise determinism, lowpass attenuation and envelope terminal zero',()=>{const a=g([n('a','noise')]);assert.deepEqual(render(a),render(a));assert.notDeepEqual(render(a),render(a,{seed:2}));const f=g([n('s','oscillator',{frequency:2000}),n('f','filter',{frequency:50})],[e('s','f')]);assert.ok(rms(render(f))<.04);const env=g([n('s','oscillator',{frequency:251,phase:.25}),n('e','envelope',{attack:.1,release:.2})],[e('s','e')]);const y=render(env);assert.equal(y[0],0);assert.ok(Math.abs(y.at(-1))<1e-7);assert.ok(rms(y.slice(1000,4000))>rms(y.slice(7600)));});
test('FM and additive wavetable produce distinct harmonics',()=>{const a=render(g([n('s','oscillator',{frequency:50}),n('f','fm',{frequency:500,depth:180})],[e('s','f','modulation')]));assert.ok(amplitude(a,550)>.05);const b=render(g([n('w','wavetable',{frequency:250,harmonics:[.5,.25]})]));assert.ok(Math.abs(amplitude(b,250)-.5)<.001);assert.ok(Math.abs(amplitude(b,500)-.25)<.001);});
test('bounded graph output and render settings',()=>{const graph=g([n('s','oscillator')]);for(const settings of [{duration:11},{sampleRate:7999},{sampleRate:48001},{seed:-1}])assert.throws(()=>render(graph,settings));assert.throws(()=>normalizeAudioGraph(g(Array.from({length:65},(_,i)=>n('x'+i,'noise')))));const loud=g([n('s','oscillator'),n('g','gain',{gain:8})],[e('s','g')]);assert.ok(render(loud).every(x=>Number.isFinite(x)&&Math.abs(x)<=1));});
test('LFO amplitude modulation creates bounded sidebands, separate signal/modulation ports and optional headroom',()=>{
 const graph=g([n('s','oscillator',{frequency:500}),n('l','lfo',{frequency:10}),n('g','gain',{gain:1})],[e('s','g','signal'),e('l','g','modulation')]);
 const out=render(graph);assert.ok(Math.abs(amplitude(out,500)-.5)<1e-4);assert.ok(Math.abs(amplitude(out,490)-.25)<1e-4);
 const loud=g([n('s','oscillator'),n('g','gain',{gain:8})],[e('s','g')]);assert.ok(render(loud,{headroom:true}).some(x=>x>7));
});

test('FM oversampling rejects folded out-of-band sidebands while retaining audible carrier',()=>{
 const graph=g([n('m','oscillator',{frequency:1200}),n('f','fm',{frequency:1800,depth:1800})],[e('m','f','modulation')]);
 const a=render(graph),tail=a.slice(800,7200);
 for(const alias of [2600,3800])assert.ok(amplitude(tail,alias)<.015,'FM alias at '+alias+': '+amplitude(tail,alias));
 assert.ok(amplitude(tail,1800)>.35);assert.ok(amplitude(tail,3000)>.25);assert.ok(a.every(Number.isFinite));
 assert.deepEqual(render(graph),a);
});
test('FM extreme sample bounds preserve exact requested count, finite samples and terminal envelope',()=>{
 const graph=g([n('m','oscillator',{frequency:24000}),n('f','fm',{frequency:24000,depth:24000}),n('env','envelope',{attack:0,release:.01})],[e('m','f','modulation'),e('f','env')]);
 const a=render(graph,{sampleRate:48000,duration:10});
 assert.equal(a.length,480000);assert.ok(a.every(x=>Number.isFinite(x)&&Math.abs(x)<=1));assert.ok(Math.abs(a.at(-1))<.005);
 assert.throws(()=>render(graph,{sampleRate:48000,duration:10.001}));
});
