// Chromium actual package export; optional output directory, standalone Luau compiler.
// Run PLAYWRIGHT=... CHROMIUM=... LUAU_COMPILE=... node tests/gap8-audio-roblox-browser.mjs /tmp/evidence
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const {open}=await import('./gap8-browser-kit.mjs');
const folder=resolve(process.argv[2]??'/tmp/sculta-custom-audio-browser');await mkdir(folder,{recursive:true});
const {page,errors,close}=await open();
try{
 const result=await page.evaluate(async()=>{
  const THREE=await import('/vendor/three/build/three.module.js');
  const {getPreset}=await import('/js/vfx-presets.mjs');
  const {createAudioDocument,renderAudioDocument,encodeAudioWav}=await import('/js/vfx-audio-document.mjs');
  const {bakeRobloxPackage}=await import('/js/vfx-bake.mjs');
  const asset=getPreset('electric-arcs'), audio=createAudioDocument();
  audio.mode='graph';audio.sampleRate=44100;audio.duration=1.2;audio.graph.nodes[0].params.frequency=330;
  audio.effects=[{type:'eq',frequency:330,db:6,q:1},{type:'distortion',drive:2,mix:.3},{type:'delay',time:.08,feedback:.2,mix:.2},{type:'limiter',ceiling:-1}];
  asset.audio=audio;
  asset.audioEvents={bindings:[{id:'hit',event:'impact',sound:'metal'}],spatial:{enabled:true,doppler:true}};
  const {samples,sampleRate}=renderAudioDocument(audio),expected=encodeAudioWav(samples,sampleRate);
  const edited=renderAudioDocument({...audio,graph:{...audio.graph,nodes:audio.graph.nodes.map(n=>n.id==='osc'?{...n,params:{...n.params,frequency:660}}:n)}});
  if(!edited.samples.some((v,i)=>v!==samples[i]))throw Error('Editing oscillator did not change waveform');
  let last=0,rising=true;
  const made=await bakeRobloxPackage({THREE,asset,onProgress:p=>{rising&&=p>=last;last=p}});
  const b64=a=>{let s='';for(let i=0;i<a.length;i+=4096)s+=String.fromCharCode(...a.subarray(i,i+4096));return btoa(s)};
  return {zip:b64(made.bytes),expected:b64(expected),sampleRate,length:samples.length,peak:samples.reduce((m,v)=>Math.max(m,Math.abs(v)),0),pictures:made.pictures,sounds:made.sounds,missing:made.missing,report:made.report,last,rising};
 });
 const zip=Buffer.from(result.zip,'base64'),expected=Buffer.from(result.expected,'base64');delete result.zip;delete result.expected;
 const files=new Map();for(let p=0;zip.readUInt32LE(p)===0x04034b50;){
  const size=zip.readUInt32LE(p+18),n=zip.readUInt16LE(p+26),e=zip.readUInt16LE(p+28),at=p+30+n+e;
  const name=zip.toString('utf8',p+30,p+30+n);assert.ok(!files.has(name));files.set(name,zip.subarray(at,at+size));p=at+size;
 }
 assert.deepEqual(files.get('CustomSound.wav'),expected);assert.equal(result.last,1);assert.ok(result.rising);assert.deepEqual(result.missing,[]);
 assert.ok(result.report.customAudio&&!result.report.customAudio.timed&&!result.report.studioChecked);
 assert.ok(result.report.losses.some(l=>l.feature==='audio.events'&&l.level==='lost'));
 assert.ok(!files.get('Effect.txt').toString().includes('CustomSound.wav'));
 assert.equal(expected.readUInt32LE(24),result.sampleRate);assert.equal(expected.readUInt32LE(40),2*result.length);
 await writeFile(folder+'/package.zip',zip);await writeFile(folder+'/expected.wav',expected);
 await writeFile(folder+'/Effect.luau',files.get('Effect.txt'));
 if(process.env.LUAU_COMPILE)console.log(execFileSync(process.env.LUAU_COMPILE,['--null',folder+'/Effect.luau'],{encoding:'utf8'}));
 execFileSync('python',['-c','import sys,zipfile,wave,io; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; w=wave.open(io.BytesIO(z.read("CustomSound.wav"))); assert w.getnchannels()==1 and w.getsampwidth()==2',folder+'/package.zip']);
 assert.deepEqual(errors.filter(e=>!/frame-ancestors|ReadPixels|GPU stall/.test(e)),[]);
 console.log(JSON.stringify({result,entries:[...files.keys()],sha256:createHash('sha256').update(expected).digest('hex')},null,2));
 console.log('PASS actual Chromium ZIP/WAV parity and CRC');
} finally{await close()}
