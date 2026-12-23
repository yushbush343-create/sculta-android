// Desktop offline DSP benchmark; not Android audio latency, battery or thermal.
// Run node tests/gap8-audio-quality-benchmark.mjs
import {createAudioDocument} from '../app/src/main/assets/js/vfx-audio-document.mjs';
import {renderAudioQuality} from '../app/src/main/assets/js/vfx-audio-quality.mjs';
const doc={...createAudioDocument(),mode:'graph',sampleRate:48000,duration:2,effects:[
 {type:'eq',frequency:350,db:4},{type:'chorus'},{type:'distortion',drive:2,mix:.2},
 {type:'delay',time:.1,feedback:.4,mix:.2},{type:'reverb',decay:1.5},{type:'compressor'}]};
for(const quality of ['low','medium','high']){
 const times=[];let result;
 for(let i=0;i<7;i++){const t=performance.now();result=renderAudioQuality(doc,{quality,tail:0});if(i>=2)times.push(performance.now()-t)}
 times.sort((a,b)=>a-b);
 console.log(JSON.stringify({quality,sampleRate:result.sampleRate,medianMs:times[2],maxMs:times.at(-1),metrics:result.metrics,realTimeFactor:2000/times[2]}));
}
