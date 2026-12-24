// Touch-friendly authoring for the actual bounded VFX audio event router.
// The host owns persistence, preview playback, and external undo/redo.
import {make} from './vfx-editor-fields.mjs';
import {normalizeAudioScene,AUDIO_EVENT_LIMITS,AUDIO_EVENT_TYPES} from './vfx-audio-events.mjs';
import {SFX_IDS} from './vfx-sfx.mjs';

const title=x=>x[0].toUpperCase()+x.slice(1).replace(/[A-Z]/g,m=>' '+m.toLowerCase());
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));

export function mountAudioEventPanel(root,{getAsset,setAsset}) {
 const doc=root.ownerDocument,h=(tag,props,...children)=>make(doc,tag,props,...children);
 const status=h('p',{className:'vfxe-status',role:'status'});
 const body=h('div',{className:'vfx-aw-stack'});
 const panel=h('section',{className:'vfxe vfx-aw','aria-label':'Audio events and spatial controls'},status,body);
 let selected=null,closed=false,writing=false,last=null;
 const scene=()=>normalizeAudioScene(getAsset()?.audioEvents);
 const snapshot=()=>JSON.stringify([getAsset()?.id,getAsset()?.audioEvents,getAsset()?.emitters?.map(e=>[e.id,e.name]),getAsset()?.timeline?.tracks?.map(t=>[t.id,t.emitter,t.property]),getAsset()?.parameters,getAsset()?.audio?.mode]);
 const say=(message,bad=false)=>{status.textContent=message;status.classList.toggle('vfxe-bad-text',bad);};
 const guard=fn=>()=>{try{fn();}catch(e){draw();say(e.message,true);}};
 const button=(name,fn,extra={})=>h('button',{type:'button',textContent:name,onclick:guard(fn),...extra});
 const line=(label,control)=>h('label',{className:'vfxe-field'},h('span',{className:'vfxe-label',textContent:label}),control);
 const select=(name,options,value,fn)=>{
  const entries=options.map(o=>Array.isArray(o)?o:[o,title(o)]);
  const s=h('select',{'aria-label':name,onchange:guard(()=>fn(s.value))},...entries.map(([key,text])=>h('option',{value:key,textContent:text})));
  s.value=value??'';return line(name,s);
 };
 const number=(name,value,min,max,fn,step='any')=>{
  const n=h('input',{type:'number',inputMode:step===1?'numeric':'decimal','aria-label':name,value:String(value),min:String(min),max:String(max),step:String(step),onchange:guard(()=>{
   if(!Number.isFinite(n.valueAsNumber))throw Error('Enter a number for '+name+'.');
   const v=clamp(n.valueAsNumber,min,max);fn(step===1?Math.round(v):v);
  })});return line(name,n);
 };
 const checkbox=(name,value,fn)=>{const c=h('input',{type:'checkbox','aria-label':name,checked:value,onchange:guard(()=>fn(c.checked))});return h('label',{className:'vfxe-check'},c,h('span',{textContent:name}));};
 const note=text=>h('p',{className:'vfxe-note',textContent:text});
 const fieldset=(label,...children)=>h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:label}),...children);
 const write=(fn,label)=>{
  const asset=getAsset();if(!asset)throw Error('Open an effect before editing audio.');
  const next=scene();fn(next);const normalized=normalizeAudioScene(next);
  writing=true;try{setAsset({...asset,audioEvents:normalized},label);}finally{writing=false;}
  last=snapshot();draw();say(label);
 };
 const change=(id,fn,label)=>write(next=>{
  const b=next.bindings.find(x=>x.id===id);if(!b)throw Error('Audio event no longer exists.');
  fn(b);
 },label);
 const set=(id,key,value)=>change(id,b=>{b[key]=value;},'Edit '+key);
 const add=()=>{const s=scene();if(s.bindings.length>=AUDIO_EVENT_LIMITS.bindings)throw Error('Audio event limit reached.');
  let n=1;while(s.bindings.some(b=>b.id==='audio'+n))n++;
  const id='audio'+n;write(next=>{next.bindings.push({id,event:'start',sound:'impact'});},'Add audio event');selected=id;draw();
 };
 const remove=id=>write(next=>{next.bindings=next.bindings.filter(b=>b.id!==id);},'Delete audio event');
 const spatial=(key,value)=>write(next=>{next.spatial[key]=value;},'Edit spatial '+key);
 const matchingChoices=(any,list,current)=>{
  const choices=[['',any],...list];
  if(current!=null&&!choices.some(([key])=>key===current))choices.push([current,'Unavailable: '+current]);
  return choices;
 };
 function draw(){
  if(closed)return;
  const focus=body.contains(doc.activeElement)?doc.activeElement?.getAttribute('aria-label'):null;
  const asset=getAsset();
  if(!asset){body.replaceChildren(note('Open an effect to define its audio events.'));return;}
  const s=scene(),bindings=s.bindings;
  if(!bindings.some(b=>b.id===selected))selected=bindings[0]?.id??null;
  const b=bindings.find(b=>b.id===selected);
  const bar=h('div',{className:'vfxe-bar'},button('Add audio event',add,{disabled:bindings.length>=AUDIO_EVENT_LIMITS.bindings}));
  if(b)bar.append(button('Delete selected audio event',()=>remove(b.id)));
  const children=[note('Events trigger sound during playback. Cooldown and minimum count reduce repeated overlapping voices.'),bar,note(bindings.length+' / '+AUDIO_EVENT_LIMITS.bindings+' audio bindings')];
  if(b){
   children.push(select('Select audio event',bindings.map(x=>[x.id,x.id+' · '+title(x.event)+' / '+title(x.sound)]),b.id,v=>{selected=v;draw();}));
   const emitters=matchingChoices('Any emitter',(asset.emitters??[]).map(e=>[e.id,e.name||e.id]),b.emitter);
   const tracks=matchingChoices('Any timeline track',(asset.timeline?.tracks??[]).filter(t=>b.emitter==null||t.emitter===b.emitter).map(t=>[t.id,t.id+(t.property?' · '+t.property:'')]),b.track);
   const controls=[
    checkbox('Event enabled',b.enabled,v=>set(b.id,'enabled',v)),
    select('Event trigger',AUDIO_EVENT_TYPES,b.event,v=>change(b.id,x=>{x.event=v;if(v!=='impact'){if(x.sound==='surface')x.sound='impact';x.minImpulse=0;}if(v!=='keyframe')x.track=null;if(['effectStart','effectEnd','effectLoop'].includes(v))x.emitter=null;if(!['marker','graphEvent'].includes(v))delete x.name;else if(v==='marker')x.emitter=null;},'Edit event trigger')),
    select('Event sound',b.event==='impact'?[...SFX_IDS,['surface','Surface material (impact)']]:SFX_IDS,b.sound,v=>set(b.id,'sound',v)),
    ...(!['effectStart','effectEnd','effectLoop'].includes(b.event)?[select('Event emitter',emitters,b.emitter,v=>change(b.id,x=>{x.emitter=v||null;if(x.track&&v&&!(asset.timeline?.tracks??[]).some(t=>t.id===x.track&&t.emitter===v))x.track=null;},'Edit emitter'))]:[]),
    ...(b.event==='keyframe'?[select('Event track',tracks,b.track,v=>set(b.id,'track',v||null))]:[]),
    ...(b.event==='graphEvent'?[(()=>{const inp=h('input',{type:'text','aria-label':'Graph event name',value:b.name??''});inp.onchange=guard(()=>set(b.id,'name',inp.value.trim()||null));return line('Graph event name (blank = any)',inp);})()]:[]),
    ...(b.event==='marker'?[select('Model marker',[['','Any marker'],...Array.from(new Set((asset.timeline?.markers??[]).map(m=>m.name))).map(n=>[n,n])],b.name??'',v=>set(b.id,'name',v||null))]:[]),
    number('Event gain',b.gain,0,1,v=>set(b.id,'gain',v),.01),
    number('Event pitch',b.pitch,.5,2,v=>set(b.id,'pitch',v),.01),
    number('Event priority',b.priority??0,-100,100,v=>set(b.id,'priority',v),1),
    select('Event variant selection',['roundRobin','random'],b.variation?.mode??'roundRobin',v=>change(b.id,x=>{x.variation={...x.variation,mode:v};},'Edit variant mode')),
    (()=>{const inp=h('input',{type:'text','aria-label':'Event alternate sounds',value:(b.variation?.sounds??[]).join(', ')});inp.onchange=guard(()=>change(b.id,x=>{x.variation={...x.variation,sounds:[...new Set(inp.value.split(',').map(s=>s.trim()).filter(Boolean))]};},'Edit alternate sounds'));return line('Event alternate sounds',inp);})(),
    number('Event pitch variation',b.variation?.pitchSpread??0,0,1,v=>change(b.id,x=>{x.variation={...x.variation,pitchSpread:v};},'Edit pitch variation'),.01),
    number('Event gain variation',b.variation?.gainSpread??0,0,1,v=>change(b.id,x=>{x.variation={...x.variation,gainSpread:v};},'Edit gain variation'),.01),
    number('Event cooldown (s)',b.cooldown,0,60,v=>set(b.id,'cooldown',v),.01),
    number('Event minimum count',b.minCount,1,4096,v=>set(b.id,'minCount',v),1),
    ...(b.event==='impact'?[number('Event minimum impulse',b.minImpulse,0,1e6,v=>set(b.id,'minImpulse',v),.01),note('Rigid-body contact impulse events are not connected to the live physics engine yet. This binding is saved, but will not trigger from live rigid-body contacts.')]:[])
   ];
   if(['birth','death','collision'].includes(b.event)) controls.push(note('Particle events currently require CPU simulation; GPU event readback is not implemented.'));
   children.push(fieldset('Selected binding',...controls));
  }
  const p=s.spatial;
  children.push(fieldset('Spatial playback',
   checkbox('Spatial event audio',p.enabled,v=>spatial('enabled',v)),
   note('Distance attenuation and stereo panning use the camera listener and event position when available. Events without positions remain centered.'),
   select('Attenuation model',['inverse','linear','exponential'],p.model,v=>spatial('model',v)),
   number('Reference distance',p.ref,.01,1e4,v=>spatial('ref',v)),
   number('Maximum distance',p.max,.02,1e5,v=>spatial('max',v)),
   number('Distance rolloff',p.rolloff,0,10,v=>spatial('rolloff',v),.01),
   checkbox('Follow moving emitter',p.follow!==false,v=>spatial('follow',v)),
   checkbox('Doppler pitch',p.doppler,v=>spatial('doppler',v)),
   checkbox('Model occlusion',p.occlusion===true,v=>spatial('occlusion',v)),
   number('Environmental reverb',p.reverb??0,0,1,v=>spatial('reverb',v),.05),
   number('Reverb zone radius',p.zoneRadius??5,.1,100,v=>spatial('zoneRadius',v),.1),
   note('Moving sources and camera velocity update at 20 Hz. Model occlusion uses a limited ray budget and shared material-agnostic lowpass; reverb fades with distance.')));
  const floatParams=(asset.parameters??[]).filter(p=>p.type==='float');
  const reactive=fieldset('Audio-reactive VFX',note('Analyzes the independent authored sound document at 20 Hz. Never listens to particle-generated sounds or microphone. Use linked float graph parameters. Sources are not captured from speakers.'));
  if(!asset.audio)reactive.append(note('Create a sound document in Sound design studio first.'));
  const rwrite=(i,k,v)=>write(next=>{next.reactive[i][k]=v;},'Edit audio mapping');
  const unused=floatParams.find(p=>!s.reactive.some(m=>m.parameter===p.id));
  reactive.append(button('Add audio mapping',()=>write(next=>{next.reactive.push({parameter:unused.id,band:'rms',min:unused.min,max:unused.max,sensitivity:1});},'Add audio mapping'),{disabled:!unused||s.reactive.length>=16}));
  for(const [i,m] of s.reactive.entries()){
    const choices=matchingChoices('Choose parameter',floatParams.filter(p=>p.id===m.parameter||!s.reactive.some(x=>x.parameter===p.id)).map(p=>[p.id,p.name??p.id]),m.parameter).filter(([key])=>key);
    reactive.append(fieldset('Mapping '+(i+1),
      select('Reactive parameter '+(i+1),choices,m.parameter,v=>rwrite(i,'parameter',v)),
      select('Reactive band '+(i+1),['rms','low','mid','high','onset'],m.band,v=>rwrite(i,'band',v)),
      number('Reactive minimum '+(i+1),m.min,-1e6,1e6,v=>rwrite(i,'min',v)),
      number('Reactive maximum '+(i+1),m.max,-1e6,1e6,v=>rwrite(i,'max',v)),
      number('Reactive sensitivity '+(i+1),m.sensitivity,0,100,v=>rwrite(i,'sensitivity',v)),
      button('Remove mapping '+(i+1),()=>write(next=>{next.reactive.splice(i,1);},'Remove audio mapping'))));
  }
  children.push(reactive);
  body.replaceChildren(...children);
  if(focus)[...body.querySelectorAll('[aria-label]')].find(e=>e.getAttribute('aria-label')===focus)?.focus({preventScroll:true});
 }
 root.append(panel);last=snapshot();draw();
 return {refresh(){if(writing||closed)return;const next=snapshot();if(last!==next){last=next;draw();}},dispose(){closed=true;panel.remove();}};
}
