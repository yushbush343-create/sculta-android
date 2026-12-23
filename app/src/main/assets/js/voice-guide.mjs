import {bakeMouthCues,MAX_CUE_BYTES} from './mouth-cues.mjs';
import {base64ToBytes} from './core.mjs';
import {readVoice,envelope,correct} from './performance-face.mjs';
import {sample,active,faces} from './morph.mjs';

let audio,source,voice,pending;
const el=id=>document.getElementById('acting-'+id);
const message=text=>el('guide').textContent=text;
function stop(){
  source?.stop();
  source=null;
}
function clear(){
  stop();
  voice=pending=null;
  message('Guide detached. Recorded expression keys are unchanged.');
}

export function syncVoice(view){
  if(!voice) return;
  if(voice.root!==view?.modelRoot) return clear();
  const time=view.animationCurrentTime;
  if(!view.animationPlaying||active(voice.mesh)!==voice.clip||time>=voice.buffer.duration) return stop();
  if(source&&Math.abs(audio.currentTime-voice.origin-time)<.12) return;
  stop();
  audio.resume();
  source=audio.createBufferSource();
  source.buffer=voice.buffer;
  source.connect(audio.destination);
  voice.origin=audio.currentTime-time;
  source.start(0,time);
}

export function bindVoice(getView,changed){
  let request=0;
  async function importCues(file){
    const token=++request;
    try{
      const view=getView(),mesh=view?.selectedObject,data=faces.get(mesh),base=active(mesh);
      if(!data?.performance||!base) throw Error('Select a fitted face first.');
      if(file&&file.size>MAX_CUE_BYTES) throw Error('Choose cue JSON up to 256 KiB.');
      const text=file?await file.text():el('cue-text').value;
      if(token!==request) return;
      if(view!==getView()||mesh!==view.selectedObject||data!==faces.get(mesh)||base!==active(mesh))
        throw Error('Face or clip changed. Choose the cues again.');
      if(data.clips.length>=16) throw Error('Clip limit reached.');
      const clip=bakeMouthCues(text,base,data.performance.start,mesh.morphTargetInfluences);
      let n=1;
      while(data.clips.some(c=>c.name==='Cues '+n)) n++;
      clip.name='Cues '+n;
      view.stopAnimation();
      data.active=data.clips.push(clip)-1;
      if(voice?.mesh===mesh&&voice.root===view.modelRoot) voice.clip=clip;
      view.seekAnimation(0);
      changed(view,mesh);
      message(clip.name+' · '+clip.keyframes.length+' editable keys. Reattach audio after reopening.');
    }catch(error){if(token===request) message(error.message);}
  }
  el('cues').onchange=event=>{
    const file=event.target.files?.[0];
    event.target.value='';
    if(file) return importCues(file);
  };
  el('paste').onclick=()=>importCues();
  el('clear').onclick=clear;
  el('audio').onclick=()=>{
    try{
      audio??=new AudioContext();
      audio.resume();
      pending=getView().selectedObject;
      window.NativeBridge.chooseVoice();
    }catch(error){message(error.message);}
  };
  window.onNativeVoiceError=(_,error)=>message(error);
  window.onNativeVoice=encoded=>{
    try{
      const view=getView();
      if(!pending||pending!==view.selectedObject||!faces.get(pending)?.performance) throw Error('Select the fitted face and load again.');
      const {samples,rate}=readVoice(base64ToBytes(encoded));
      const buffer=audio.createBuffer(1,samples.length,rate);
      buffer.copyToChannel(samples,0);
      stop();
      voice={mesh:pending,root:view.modelRoot,buffer,clip:active(pending),keys:envelope(samples,rate)};
      message(buffer.duration.toFixed(2)+' s loaded. Create a clip or press Play to hear it with the active clip.');
    }catch(error){message(error.message);}
    finally{pending=null;}
  };
  el('bake').onclick=()=>{
    const view=getView(),m=view.selectedObject,data=faces.get(m);
    if(!voice||m!==voice.mesh||!data?.performance) return message('Load a WAV for the selected face first.');
    if(data.clips.length>=16) return message('Clip limit reached.');
    view.stopAnimation();
    const start=data.performance.start,base=active(m);
    const times=new Set([...voice.keys.map(k=>Math.fround(k.time)),...base.keyframes.map(k=>Math.fround(k.time))]);
    if(times.size>1000) return message('Too many combined keys. Start from an empty clip.');
    const keyframes=[...times].sort((a,b)=>a-b).map(time=>{
      const values=sample(base,time)??m.morphTargetInfluences.slice();
      const sampleIndex=Math.min(voice.keys.length-1,Math.floor(time*20+.0001));
      values.fill(0,start+5,start+9);
      values[start+5]=time>=Math.fround(voice.buffer.duration)?0:voice.keys[sampleIndex].value;
      correct(values,start);
      return {time,values};
    });
    let n=1;
    while(data.clips.some(c=>c.name==='Voice '+n)) n++;
    voice.clip={name:'Voice '+n,step:false,keyframes};
    data.active=data.clips.push(voice.clip)-1;
    view.seekAnimation(0);
    changed(view,m);
    message(voice.clip.name+' · '+keyframes.length+' keys. Press Play. Reattach audio after reopening.');
  };
}
