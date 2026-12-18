import {recipe,groups,trackFields,decode} from './effects-core.mjs';
import {film} from './effects-film.mjs';
import {renderOutput} from './render.mjs';

const saved=new WeakMap();
export const effectsFor=root=>saved.get(root);
let refresh;
export function loadEffects(root,input){
  if(input) saved.set(root,recipe(input));
  refresh?.();
}
function meshes(root){
  const targets=new Map();
  root?.traverse(m=>{
    if(m.isMesh&&!m.userData.componentOverlay) targets.set((targets.size+1)+' · '+(m.name||'Mesh').slice(0,200),m);
  });
  return targets;
}
const el=id=>document.getElementById(id);
export function bindEffects(view,checkpoint,busy,setBusy,save){
  const panel=el('effects'),form=el('fx-fields'),image=el('fx-image');
  let root,o,pending,urls=[],audio,raf,context;
  const status=text=>el('fx-status').textContent=text;
  function stop(){
    cancelAnimationFrame(raf);
    audio?.stop();audio=null;
    el('fx-replay').disabled=true;
    el('fx-replay').onclick=null;
    image.hidden=true;image.removeAttribute('src');
    urls.forEach(url=>URL.revokeObjectURL(url));urls=[];
  }
  function change(){
    stop();
    if(root&&root===view()?.modelRoot){saved.set(root,recipe(o));checkpoint();}
    else refresh();
  }
  function section(title,fields,values,prefix=''){
    const group=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=title;group.append(legend);form.append(group);
    for(const [key,spec] of Object.entries(fields)){
      const label=document.createElement('label'),choice=typeof spec[0]==='string';
      label.textContent=key.replace(/[A-Z]/g,x=>' '+x.toLowerCase());
      const input=document.createElement(choice?'select':'input');
      input.id='fx-'+prefix+key;
      if(choice) for(const value of spec) input.add(new Option(value,value));
      else Object.assign(input,{type:'number',min:spec[1],max:spec[2],step:spec[3]});
      input.value=values[key];
      input.onchange=()=>{
        if(!input.value||!input.checkValidity()){input.value=values[key];status('Use a value from '+input.min+' to '+input.max);return;}
        values[key]=choice?input.value:input.valueAsNumber;
        change();
      };
      label.append(input);group.append(label);
    }
    return group;
  }
  refresh=()=>{
    stop();status('');form.replaceChildren();
    root=view()?.modelRoot;
    const targets=[...meshes(root).keys()];
    o=recipe(saved.get(root));
    if(!targets.length){status('Build a mesh first.');return;}
    if(!o.target) o.target=targets[0];
    section('Scene mesh',{target:targets},o);
    if(!targets.includes(o.target)) status('Choose a replacement mesh.');
    for(const [name,spec] of Object.entries(groups)) section(name,spec,o);
    o.tracks.forEach((t,i)=>{
      const group=section('WAV '+(i+1)+' · start in seconds',trackFields,t,i+'-');
      const remove=document.createElement('button');
      remove.textContent='Remove track';
      remove.onclick=()=>{o.tracks.splice(i,1);change();refresh();};
      group.append(remove);
    });
  };
  panel.ontoggle=()=>panel.open?refresh():stop();
  new MutationObserver(()=>{
    if(panel.open&&root!==view()?.modelRoot) refresh();
  }).observe(el('scene-list'),{childList:true});
  el('fx-add').onclick=()=>{
    if(!root||root!==view()?.modelRoot) return refresh();
    pending=root;
    window.NativeBridge?.chooseEffectsAudio?.();
  };
  window.onNativeEffectsAudioError=(_,message)=>status(message);
  window.onNativeEffectsAudio=data=>{
    try{
      if(!pending||pending!==view()?.modelRoot) throw Error('Scene changed. Import again.');
      pending=null;
      const next=recipe({...o,tracks:[...o.tracks,{data}]});
      decode(data);
      o=next;change();refresh();
    }catch(e){status(e.message);}
  };
  el('fx-stop').onclick=stop;
  for(const preview of [true,false]) el(preview?'fx-preview':'fx-export').onclick=async()=>{
    if(busy()) return;
    stop();
    try{
      setBusy(true);
      if(!root||root!==view()?.modelRoot) return refresh();
      const mesh=meshes(root).get(o.target);
      if(!mesh) throw Error('Choose a scene mesh.');
      if(preview){
        context??=new AudioContext();
        await context.resume();
      }
      const result=await renderOutput(view(),true,el('render-progress'),film(view(),mesh,o));
      status(result.stats);
      if(!preview) return save(new Uint8Array(await result.avi.arrayBuffer()));
      urls=result.frames.map(frame=>URL.createObjectURL(frame));
      const buffer=await context.decodeAudioData(result.wav.buffer);
      function play(){
        cancelAnimationFrame(raf);
        audio?.stop();
        audio=context.createBufferSource();
        audio.buffer=buffer;
        audio.connect(context.destination);
        const start=context.currentTime;
        audio.start(start);
        image.hidden=false;
        function tick(){
          const frame=Math.floor((context.currentTime-start)*result.fps);
          image.src=urls[Math.min(urls.length-1,frame)];
          if(frame<urls.length-1) raf=requestAnimationFrame(tick);
        }
        tick();
      }
      el('fx-replay').disabled=false;
      el('fx-replay').onclick=play;
      play();
    }catch(e){stop();status(e.message||String(e));}
    finally{setBusy(false);}
  };
}
