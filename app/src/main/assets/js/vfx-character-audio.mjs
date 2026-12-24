// Explicit, clip-local character sound markers. Imported motion contains no
// portable foot-contact metadata here, so the artist places the contact moment.
// These are normal timeline markers and named audio bindings, not a second clock.
import {normalizeAsset} from './vfx-contract.mjs';
import {AUDIO_EVENT_LIMITS} from './vfx-audio-events.mjs';
import {TIMELINE_LIMITS} from './vfx-timeline.mjs';
import {make} from './vfx-editor-fields.mjs';

export const CHARACTER_CUE_TYPES=Object.freeze(['left-foot','right-foot','heavy-step','creature-call','strike','wingbeat','land']);
export const CHARACTER_SURFACES=Object.freeze(['stone','wood','metal','ice','water','dirt','rubber']);
const soundMap={stone:'impact',wood:'impact',metal:'metal',ice:'ice',water:'splash',dirt:'impact',rubber:'impact'};
const surfacePitch={stone:1,wood:1.12,metal:1.05,ice:1.1,water:1,dirt:.85,rubber:.9};
const typeSounds={'creature-call':'rumble',strike:'impact',wingbeat:'whoosh',land:'impact'};
const prefix='char-audio-';
export const characterMarkerName=(id,type)=>prefix+type+'-'+id;
const isCharacterMarker=m=>/^char[1-9]\d*$/.test(m.id)&&CHARACTER_CUE_TYPES.some(type=>m.name===characterMarkerName(m.id,type));
export function addCharacterCue(input,{clip,duration,time,type,surface='stone',gain=.5}){
 const a=normalizeAsset(input);
 if(typeof clip!=='string'||!clip.trim()||clip.length>256||!Number.isFinite(duration)||duration<=0||duration>3600||!Number.isFinite(time)||time<0||time>duration)throw Error('Choose a clip and a time inside that clip.');
 if(!CHARACTER_CUE_TYPES.includes(type)||!CHARACTER_SURFACES.includes(surface)||!Number.isFinite(gain)||gain<0||gain>1)throw Error('Invalid character cue.');
 const timeline=a.timeline??{tracks:[],triggers:[]},markers=timeline.markers??[];
 const scene=a.audioEvents??{bindings:[],reactive:[],spatial:{}},bindings=scene.bindings??[];
 if(markers.length>=TIMELINE_LIMITS.triggers||bindings.length>=AUDIO_EVENT_LIMITS.bindings)throw Error('Character marker or audio event limit reached.');
 if(markers.some(m=>m.clip===clip&&Math.round(m.time*60)===Math.round(time*60)&&isCharacterMarker(m)&&m.name.startsWith(prefix+type+'-')))throw Error('That character cue already exists at this clip time.');
 let n=1;while(markers.some(m=>m.id==='char'+n)||bindings.some(b=>b.id==='char'+n)||markers.some(m=>m.name===characterMarkerName('char'+n,type))||bindings.some(b=>b.name===characterMarkerName('char'+n,type)))n++;
 const id='char'+n,name=characterMarkerName(id,type),isStep=type.endsWith('-foot')||type==='heavy-step';
 const sound=isStep?soundMap[surface]:typeSounds[type];
 const pitch=isStep?Math.min(2,Math.max(.5,surfacePitch[surface]*(type==='right-foot'?1.035:type==='heavy-step'?.72:1))):1;
 return normalizeAsset({...a,timeline:{...timeline,markers:[...markers,{id,name,clip,time}]},audioEvents:{...scene,bindings:[...bindings,{id,event:'marker',name,sound,gain,pitch,cooldown:.04}]}});
}
export function removeCharacterCue(input,id){
 const a=normalizeAsset(input),markers=a.timeline?.markers??[],m=markers.find(x=>x.id===id);
 if(!m||!isCharacterMarker(m))throw Error('Not a character audio marker.');
 // Only remove the matching authoring-owned binding, not unrelated audio events.
 return normalizeAsset({...a,timeline:{...a.timeline,markers:markers.filter(x=>x.id!==id)},audioEvents:{...a.audioEvents,bindings:(a.audioEvents?.bindings??[]).filter(x=>!(x.id===id&&x.event==='marker'&&x.name===m.name))}});
}
export function mountCharacterAudioPanel(root,{getAsset,setAsset,getClips=()=>[]}){
 const doc=root.ownerDocument,h=(tag,props,...children)=>make(doc,tag,props,...children);
 let selectedClip='',time=0,type='left-foot',surface='stone',gain=.5,disposed=false;
 const status=h('p',{className:'vfxe-status',role:'status'}),body=h('div',{className:'vfx-aw-stack'});
 const panel=h('section',{className:'vfxe vfx-aw','aria-label':'Character sound markers'},status,body);
 const note=text=>h('p',{className:'vfxe-note',textContent:text});
 const label=(name,input)=>h('label',{className:'vfxe-field'},h('span',{className:'vfxe-label',textContent:name}),input);
 const guard=fn=>()=>{try{fn();status.textContent='';}catch(e){status.textContent=e.message;status.classList.toggle('vfxe-bad-text',true);}};
 const select=(name,options,value,set)=>{
  const s=h('select',{'aria-label':name,onchange:guard(()=>set(s.value))},...options.map(([value,textContent])=>h('option',{value,textContent})));
  s.value=value;return label(name,s);
 };
 const num=(name,value,min,max,set)=>{const n=h('input',{type:'number',inputMode:'decimal','aria-label':name,value:String(value),min:String(min),max:String(max),step:'any',onchange:guard(()=>{if(!Number.isFinite(n.valueAsNumber)||n.valueAsNumber<min||n.valueAsNumber>max)throw Error('Invalid '+name+'.');set(n.valueAsNumber);})});return label(name,n);};
 const button=(name,fn,extra={})=>h('button',{type:'button',textContent:name,onclick:guard(fn),...extra});
 const clips=()=>(getClips()??[]).filter(c=>typeof c.name==='string'&&Number.isFinite(c.duration)&&c.duration>0&&c.duration<=3600);
 let last=null;
 const snapshot=()=>JSON.stringify([getAsset()?.id,getAsset()?.timeline?.markers,getAsset()?.audioEvents?.bindings,clips().map(c=>[c.name,c.duration])]);
 function draw(){
  if(disposed)return;
  const focus=body.contains(doc.activeElement)?doc.activeElement?.getAttribute('aria-label'):null;
  const asset=getAsset(),available=clips();
  if(!available.some(c=>c.name===selectedClip))selectedClip=available[0]?.name??'';
  const clip=available.find(c=>c.name===selectedClip);
  if(clip)time=Math.min(time,clip.duration);
  const children=[note('Place an exact animation marker at the frame where a foot lands, a creature calls, or a movement needs sound. No automatic mesh-foot contact detection. Scrubbing stays silent.')];
  if(!asset)children.push(note('Open or create an effect to attach character audio.'));
  else if(!clip)children.push(note('Load an animation clip to author a clip-specific marker.'));
  else children.push(select('Character clip',available.map(c=>[c.name,c.name+' · '+c.duration.toFixed(2)+' s']),selectedClip,v=>{selectedClip=v;draw();}),
   num('Character marker time (s)',time,0,clip.duration,v=>time=v),
   select('Character cue type',CHARACTER_CUE_TYPES.map(t=>[t,t.replaceAll('-',' ')]),type,v=>{type=v;draw();}),
   ...(type.endsWith('-foot')||type==='heavy-step'?[select('Footstep surface',CHARACTER_SURFACES.map(t=>[t,t]),surface,v=>surface=v)]:[]),
   num('Character cue gain',gain,0,1,v=>gain=v),
   button('Add character sound marker',()=>{setAsset(addCharacterCue(getAsset(),{clip:clip.name,duration:clip.duration,time,type,surface,gain}),'Add character audio marker');last=snapshot();draw();}));
  for(const m of asset?.timeline?.markers??[])if(isCharacterMarker(m)){
   const b=asset.audioEvents?.bindings.find(x=>x.id===m.id&&x.name===m.name);
   const name=m.name.slice(prefix.length,-m.id.length-1).replaceAll('-',' ');
   children.push(h('div',{className:'vfxe-item'},h('span',{textContent:m.clip+' · '+m.time+'s · '+name+(b?' · '+b.sound:' · no binding')}),button('Remove '+m.id,()=>{setAsset(removeCharacterCue(getAsset(),m.id),'Remove character audio marker');last=snapshot();draw();})));
  }
  body.replaceChildren(...children);
  if(focus)[...body.querySelectorAll('[aria-label]')].find(e=>e.getAttribute('aria-label')===focus)?.focus({preventScroll:true});
 }
 root.append(panel);last=snapshot();draw();
 return {refresh(){const next=snapshot();if(next!==last){last=next;draw();}},dispose(){disposed=true;panel.remove();}};
}
