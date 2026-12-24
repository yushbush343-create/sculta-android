// Desktop offline voice budget benchmark; no physical Android claims.
import {renderAudioMixer} from '../app/src/main/assets/js/vfx-audio-mixer.mjs';
const sr=22050, duration=1, sources={};
for(let i=0;i<32;i++)sources['voice'+i]={sampleRate:sr,samples:Float32Array.from({length:sr},(_,j)=>.15*Math.sin(j*(i+1)*2*Math.PI*80/sr))};
for(const n of [8,16,32]){
 const config={tracks:Array.from({length:n},(_,i)=>({id:'t'+i,source:'voice'+i,bus:i%2?'bed':'detail',gainDb:-6,effects:[{type:'filter',frequency:3000,mode:'lowpass'}]})),
 buses:[{id:'bed',effects:[{type:'reverb',mix:.2}]},{id:'detail',effects:[{type:'compressor',threshold:-18,ratio:4}]}],
 master:{effects:[{type:'limiter',ceiling:-1}]}};
 const times=[];let r;
 for(let i=0;i<7;i++){let start=performance.now();r=renderAudioMixer(config,sources,{sampleRate:sr,duration});if(i>=2)times.push(performance.now()-start)}
 times.sort((a,b)=>a-b);
 let peak=0,clipped=0;for(const x of r.samples){peak=Math.max(peak,Math.abs(x));if(Math.abs(x)>1)clipped++}
 if(clipped||peak>10**(-1/20)+1e-7)throw Error('Master limiter ceiling exceeded');
 console.log(JSON.stringify({tracks:n,sampleRate:sr,medianMs:times[2],p95Ms:times.at(-1),peak,clipped,pcmBytes:r.samples.byteLength,sourceBytes:n*sr*4}));
}
