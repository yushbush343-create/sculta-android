import test from 'node:test';
import assert from 'node:assert/strict';
import { createClip, editClip, splitClip, renderClip, resample, mixClips, waveformPeaks, measureAudio, spectrum, spectrogram, decodeWav } from '../app/src/main/assets/js/vfx-audio-clip.mjs';
import { encodeWav } from '../app/src/main/assets/js/vfx-sfx-synth.mjs';
const pcm=(...a)=>new Float32Array(a);
const rate=8000;
test('versioned recipe edits are immutable, ordered and JSON round-trip safe',()=>{
 const src=pcm(-.5,.25,.5,-.25,1), original=createClip('sample-a',rate,src.length);
 const trimmed=editClip(original,{type:'trim',start:1,end:4});
 const reversed=editClip(trimmed,{type:'reverse'});
 const gain=editClip(reversed,{type:'gain',gain:2});
 assert.deepEqual([...renderClip(gain,src).samples],[-.5,1,.5]);
 assert.deepEqual([...renderClip(JSON.parse(JSON.stringify(gain)),src).samples],[-.5,1,.5]);
 assert.deepEqual([...renderClip(original,src).samples],[...src]);
 assert.deepEqual([...src],[-.5,.25,.5,-.25,1]);
 assert.deepEqual(gain.sourceId,'sample-a');assert.equal(gain.version,1);
 assert.throws(()=>editClip(original,{type:'trim',start:4,end:1}),RangeError);
 assert.throws(()=>renderClip(gain,pcm(1)),RangeError);
});
test('fades and splits retain exactly the current result; normalization is reversible',()=>{
 const src=pcm(.5,.5,.5,.5,.5,.5), c=createClip('s',rate,src.length);
 const faded=editClip(c,{type:'fade',in:3,out:3});
 assert.deepEqual([...renderClip(faded,src).samples],[0,.25,.5,.5,.25,0]);
 const [a,b]=splitClip(faded,3);assert.deepEqual([...renderClip(a,src).samples,...renderClip(b,src).samples],[0,.25,.5,.5,.25,0]);
 const normal=editClip(faded,{type:'normalize',peak:.8});
 assert.ok(Math.abs(measureAudio(renderClip(normal,src).samples).peak-.8)<1e-6);
 assert.equal(measureAudio(renderClip(faded,src).samples).peak,.5);
 assert.deepEqual([...renderClip(editClip(createClip('z',rate,2),{type:'normalize'}),pcm(0,0)).samples],[0,0]);
});
test('resampling preserves expected duration and controls alias from high-frequency downsampling',()=>{
 const sine=Float32Array.from({length:4800},(_,i)=>Math.sin(2*Math.PI*9000*i/48000));
 const r=resample(sine,48000,8000);
 assert.equal(r.length,800);assert.ok(measureAudio(r.slice(30,-30)).rms<.05);
 const dc=resample(new Float32Array(800).fill(.4),8000,16000);
 assert.equal(dc.length,1600);assert.ok(Math.abs(measureAudio(dc).rms-.4)<1e-5);
});
test('mix applies layer offsets, gain, mute and bounded output without silent clipping concealment',()=>{
 const c=createClip('a',rate,4),src=pcm(.5,.5,.5,.5);
 const result=mixClips([{clip:c,source:src,offset:0,gain:1},{clip:c,source:src,offset:2/rate,gain:2}],{sampleRate:rate});
 assert.deepEqual([...result.samples],[.5,.5,1.5,1.5,1,1]);
 assert.equal(result.meter.clipped,2);assert.equal(result.sampleRate,rate);
 assert.throws(()=>mixClips([{clip:c,source:src,offset:10}],{sampleRate:rate}),RangeError);
});
test('waveform, RMS, peak and FFT spectrum identify real PCM values',()=>{
 const p=pcm(-1,.5,-.25,.75);assert.deepEqual([...waveformPeaks(p,2)],[-1,.5,-.25,.75]);
 assert.equal(measureAudio(p).peak,1);assert.ok(Math.abs(measureAudio(p).rms-Math.sqrt((1+.25+.0625+.5625)/4))<1e-8);
 const wave=Float32Array.from({length:1024},(_,i)=>.5*Math.sin(2*Math.PI*1000*i/rate));
 const spec=spectrum(wave,rate,{fftSize:1024});let max=0;for(let i=1;i<spec.magnitudes.length;i++)if(spec.magnitudes[i]>spec.magnitudes[max])max=i;
 assert.equal(max*spec.binHz,1000);assert.ok(Math.abs(spec.magnitudes[max]-.5)<.005);
 const sg=spectrogram(wave,rate,{fftSize:256,hop:128});assert.equal(sg.bins,129);assert.equal(sg.frames,7);assert.equal(sg.magnitudes.length,sg.bins*sg.frames);
});
test('WAV imports finite PCM16 and refuses malformed headers, lengths and oversized inputs',()=>{
 const wav=encodeWav(pcm(-1,0,.5,1),rate),decoded=decodeWav(wav);
 assert.equal(decoded.sampleRate,rate);assert.equal(decoded.samples.length,4);assert.ok(Math.abs(decoded.samples[2]-.5)<.0001);
 const bad=wav.slice();bad[0]=0;assert.throws(()=>decodeWav(bad),/RIFF/);
 assert.throws(()=>decodeWav(wav.slice(0,-1)),/length|truncated|size/i);
 assert.throws(()=>decodeWav(new Uint8Array(4*1024*1024+1)),RangeError);
});
test('pitch and stretch edits persist non-destructively and update sample lengths',()=>{
 const src=Float32Array.from({length:8000},(_,i)=>.5*Math.sin(i*Math.PI*2*440/8000)),c=createClip('s',8000,src.length);
 const stretched=editClip(c,{type:'stretch',ratio:1.5}),pitched=editClip(stretched,{type:'pitch',semitones:5});
 assert.equal(stretched.length,12000);assert.equal(pitched.length,12000);assert.equal(renderClip(JSON.parse(JSON.stringify(pitched)),src).samples.length,12000);
 assert.equal(renderClip(c,src).samples.length,8000);
});
