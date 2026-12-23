// Touch-first non-destructive sound workspace. The document and DSP live in
// their own modules; host owns WebAudio playback and file persistence.
import {make} from './vfx-editor-fields.mjs';
import {editClip, waveformPeaks, measureAudio, spectrum, spectrogram} from './vfx-audio-clip.mjs';
import {AUDIO_PRESETS, getAudioPreset} from './vfx-audio-library.mjs';
import {AUDIO_NODE_TYPES, audioPorts, normalizeAudioGraph} from './vfx-audio-graph.mjs';
import {normalizeAudioEffects} from './vfx-audio-effects.mjs';
import {TIMELINE_LIMITS} from './vfx-timeline.mjs';
import {createAudioDocument, normalizeAudioDocument} from './vfx-audio-document.mjs';

const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const clone=x=>structuredClone(x);
const title=x=>String(x).replace(/[-_]/g,' ').replace(/^[a-z]/,x=>x.toUpperCase());
const seconds=x=>Number(x.toFixed(3));
const GRAPH_FIELDS={
 oscillator:[['wave',['sine','triangle','saw','square']],['frequency',0,24000],['phase',0,1]],
 lfo:[['wave',['sine','triangle','saw','square']],['frequency',.01,30],['phase',0,1],['depth',0,1],['offset',-1,1]],
 noise:[], gain:[['gain',0,8]], mix:[], envelope:[['attack',0,10],['decay',0,10],['sustain',0,1],['release',0,10]],
 filter:[['mode',['lowpass','highpass']],['frequency',1,24000]], fm:[['frequency',0,24000],['depth',0,24000],['phase',0,1]],
 wavetable:[['frequency',0,24000],['phase',0,1],['harmonics','harmonics']]
};
const FX_FIELDS={
 gain:[['db',-60,24]],filter:[['mode',['lowpass','highpass','bandpass','notch']],['frequency',20,20000],['q',.1,20]],
 eq:[['frequency',20,20000],['q',.1,20],['db',-24,24]],distortion:[['drive',1,30],['mix',0,1]],
 delay:[['time',.001,2],['feedback',-.9,.9],['mix',0,1]],chorus:[['rate',.01,10],['depth',0,.02],['delay',.001,.06],['feedback',-.9,.9],['mix',0,1]],
 flanger:[['rate',.01,10],['depth',0,.02],['delay',.001,.06],['feedback',-.9,.9],['mix',0,1]],
 phaser:[['rate',.01,10],['depth',0,1],['feedback',-.9,.9],['mix',0,1]],reverb:[['room',.1,1],['decay',.1,5],['damping',0,.95],['mix',0,1]],
 compressor:[['threshold',-60,0],['ratio',1,20],['attack',.0001,.5],['release',.001,2],['makeup',-12,24]],
 limiter:[['ceiling',-24,0],['release',.001,2]],transient:[['amount',-1,1],['attack',.0001,.05],['release',.001,2]]
};
const ports=t=>audioPorts(t)[0]??null;
// These are descriptive tags derived from the actual authored recipe; they
// are not third-party asset metadata and do not change the source recipe.
export function audioPresetTags(p) {
 const types=[...new Set(p.layers.map(l=>l.type))];
 const duration=p.duration<1?'short':p.duration>=2.5?'long':'medium';
 return [p.category,...types,duration];
}
const FAVORITES_KEY='sculta.audioStudio.favorites.v1';
const libraryIds=new Set(AUDIO_PRESETS.map(p=>p.id));
export function readAudioFavorites(storage){
 try{
  const raw=storage?.getItem(FAVORITES_KEY);
  if(typeof raw!=='string'||raw.length>16000)return new Set();
  const values=JSON.parse(raw);
  return new Set(Array.isArray(values)?values.slice(0,AUDIO_PRESETS.length).filter(id=>libraryIds.has(id)):[]);
 }catch{return new Set();}
}
export function writeAudioFavorites(storage,favorites){
 const ids=[...favorites].filter(id=>libraryIds.has(id)).slice(0,AUDIO_PRESETS.length);
 try{storage?.setItem(FAVORITES_KEY,JSON.stringify(ids));}catch{/* private mode or storage quota; in-session favorites survive */}
}
export function findAudioPresets({category='All',tag='All',query='',onlyFavorites=false,favorites=new Set()}={}){
 const words=String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
 return AUDIO_PRESETS.filter(p=>{
  const tags=audioPresetTags(p), hay=`${p.id} ${p.name} ${tags.join(' ')}`.toLowerCase();
  return (category==='All'||p.category===category)&&(tag==='All'||tags.includes(tag))&&(!onlyFavorites||favorites.has(p.id))&&words.every(word=>hay.includes(word));
 });
}
export function nextGraphId(nodes){let n=1;while(nodes.some(x=>x.id===`n${n}`))n++;return `n${n}`;}
export function audioTrackLane(track,document){
 const rate=document.sampleRate??22050, source=track.source;
 let n;
 if(source==='sample'&&document.clip)n=Math.max(1,Math.round(document.clip.length*rate/document.clip.sampleRate));
 else if(source==='graph'&&document.graph)n=Math.max(1,Math.round(document.duration*rate));
 else {const preset=source==='preset'?document.preset:AUDIO_PRESETS.find(p=>p.id===source);if(!preset)return null;n=Math.ceil(preset.duration*rate);}
 const first=Math.round((track.trimStart??0)*rate),last=track.trimEnd==null?n:Math.round(track.trimEnd*rate);
 if(first>=n||last<=first||last>n)return null;
 const span=last-first,request=track.duration==null?span:Math.max(1,Math.round(track.duration*rate));
 const count=track.loop?request:Math.min(span,request),offset=Math.round(track.offset*rate);
 return {id:track.id,source,offset:offset/rate,duration:count/rate,end:(offset+count)/rate,sourceStart:first/rate,sourceEnd:last/rate,loop:!!track.loop};
}
export function graphAdd(graph,type) {
 if(!Object.hasOwn(GRAPH_FIELDS,type))throw Error('Unknown audio node.');
 const g=clone(graph??{version:1,nodes:[],edges:[],output:null}), id=nextGraphId(g.nodes), input=ports(type);
 if(input&&g.output==null)throw Error('Add a sound source first.');
 g.nodes.push({id,type,params:{}});
 if(input){g.edges.push({from:g.output,to:id,input});g.output=id;}
 else if(g.output==null)g.output=id;
 return normalizeAudioGraph(g);
}
export function graphRemove(graph,id) {
 const g=clone(graph), incoming=g.edges.find(e=>e.to===id);
 g.nodes=g.nodes.filter(n=>n.id!==id);g.edges=g.edges.filter(e=>e.to!==id&&e.from!==id);
 if(g.output===id)g.output=incoming?.from??g.nodes.find(n=>!ports(n.type))?.id??g.nodes[0]?.id;
 if(!g.nodes.length)return null;
 return normalizeAudioGraph(g);
}
export function selectionSamples(start,end,rate,length){
 const a=clamp(Math.round(Math.min(start,end)*rate),0,length-1),b=clamp(Math.round(Math.max(start,end)*rate),a+1,length);
 return {start:a,end:b};
}

export function mountAudioWorkspace(root,{getAsset,setAsset,onPreview,onStop,onSave,onSaveOgg,onImport,onImportSample,getWaveform,getModelInfo,onSeekModel}){
 const doc=root.ownerDocument,h=(tag,props,...c)=>make(doc,tag,props,...c);
 let closed=false, token=0, pcm=null, rate=22050, selectedNode=null, viewStart=0, zoom=1, a=0,b=0, cursor=0, history=[], future=[];
 let previewQuality='original', previewTail=0;
 const mixerOpen=new Set(['track1']);
 let currentPage='waveform', query='', category='All', tag='All', onlyFavorites=false, analysisMode='waveform', analysisCache=null, committed=false,lastAudio=JSON.stringify({audio:getAsset()?.audio??null,audioEvents:getAsset()?.audioEvents,timeline:getAsset()?.timeline});
 const audio=()=>getAsset()?.audio??null;
 const snapshot=()=>{const a=getAsset();return clone({audio:a?.audio??null,audioEvents:a?.audioEvents,timeline:a?.timeline});};
 const signature=()=>JSON.stringify(snapshot());
 let storage;try{storage=doc.defaultView?.localStorage;}catch{/* storage access denied */}
 const favorites=readAudioFavorites(storage);
 const status=h('p',{className:'vfxe-status',role:'status'});
 const say=(s,bad=false)=>{status.textContent=s;status.classList.toggle('vfxe-bad-text',bad);};
 const guard=fn=>async(...args)=>{try{await fn(...args);}catch(e){say(e.message,true);}};
 const button=(text,fn,extra={})=>h('button',{type:'button',textContent:text,onclick:guard(fn),...extra});
 const line=(label,control)=>h('label',{className:'vfxe-field'},h('span',{className:'vfxe-label',textContent:label}),control);
 const select=(name,list,value,fn)=>{
  const s=h('select',{'aria-label':name,onchange:guard(()=>fn(s.value))},...list.map(x=>h('option',{value:Array.isArray(x)?x[0]:x,textContent:Array.isArray(x)?x[1]:title(x)})));
  s.value=String(value??'');return s;
 };
 const number=(name,value,min,max,fn,step='any')=>{
  const n=h('input',{type:'number','aria-label':name,inputMode:'decimal',min:String(min),max:String(max),step:String(step),value:String(value??0),onchange:guard(()=>{if(!Number.isFinite(n.valueAsNumber))throw Error('Enter a number.');fn(clamp(n.valueAsNumber,min,max));})});
  return n;
 };
 const commit=(next,label)=>{
  const prior=snapshot(), asset=getAsset();if(!asset)throw Error('Add or load an effect first.');
  committed=true;try{setAsset({...asset,audio:normalizeAudioDocument(next)},label);}finally{committed=false;}lastAudio=signature();history.push(prior);if(history.length>32)history.shift();future=[];say(label);draw();void refreshWave();
 };
 const edit=(change,label)=>{const next=clone(audio()??createAudioDocument());change(next);commit(next,label);};
 const travel=(from,to,label)=>{
  if(!from.length)return;const next=from.at(-1),prior=snapshot();
  committed=true;try{setAsset({...getAsset(),...next},label);}finally{committed=false;}lastAudio=signature();from.pop();to.push(prior);say(label);draw();void refreshWave();
 };
 const editTimeline=(fn,label)=>{
  const prior=snapshot(), current=clone(getAsset());if(!current)throw Error('Add or load an effect first.');
  fn(current);
  committed=true;try{setAsset(current,label);}finally{committed=false;}
  lastAudio=signature();history.push(prior);if(history.length>32)history.shift();future=[];say(label);draw();
 };
 const tabs=h('div',{className:'vfx-aw-tabs vfxe-tabs',role:'group','aria-label':'Audio workspace pages'});
 const body=h('div',{className:'vfx-aw-body'}), tools=h('div',{className:'vfxe-bar'});
 const panel=h('section',{className:'vfxe vfx-aw','aria-label':'Audio workspace'},tabs,tools,status,body);
 const undo=button('Undo audio edit',()=>travel(history,future,'Undo audio edit')),redo=button('Redo audio edit',()=>travel(future,history,'Redo audio edit'));
 const create=button('New audio document',()=>commit(createAudioDocument(),'Create audio document'));
 const preview=button('Play from cursor',()=>onPreview?.(audio(),{time:Math.min(cursor,Math.max(0,length()-1/rate)),quality:previewQuality,tail:previewTail})),stop=button('Stop sound',()=>onStop?.()),save=button('Save WAV',()=>onSave?.(audio()));
 const file=h('input',{type:'file',accept:'.wav,audio/wav','aria-label':'Import WAV',onchange:guard(async()=>{const f=file.files?.[0];if(!f)return;try{if(f.size>4*1024*1024)throw Error('WAV exceeds the import size limit.');const result=onImportSample?await onImportSample(f):await onImport(new Uint8Array(await f.arrayBuffer()),f.name);if(result)commit(result,'Import WAV');}finally{file.value='';}})});
 let savingOgg=false;
 const ogg=onSaveOgg?button('Save Ogg (or WAV fallback)',async()=>{
  if(savingOgg){await onSaveOgg(audio());return;}
  savingOgg=true;ogg.textContent='Cancel Ogg export';
  try{await onSaveOgg(audio());}finally{savingOgg=false;ogg.textContent='Save Ogg (or WAV fallback)';}
 }):null;
 const quality=select('Preview quality',[['original','Original'],['low','Low · up to 16 kHz'],['medium','Medium · up to 24 kHz'],['high','High · original rate']],previewQuality,v=>{previewQuality=v;});
 const tail=number('Preview tail (s)',previewTail,0,2,v=>{previewTail=v;},.05);
 tools.append(create,undo,redo,...(onPreview?[preview,line('Preview quality',quality),line('Preview tail (s)',tail)]:[]),...(onStop?[stop]:[]),...(onSave?[save]:[]),...(ogg?[ogg,h('p',{className:'vfxe-note',textContent:'Ogg needs a supported browser audio encoder. If unavailable, saves a WAV instead; press again to cancel an active recording.'})]:[]),...((onImport||onImportSample)?[line('Import WAV',file)]:[]));
 const pageNames=['waveform','library','graph','effects','mixer','timeline'];
 for(const key of pageNames)tabs.append(button(title(key),()=>{currentPage=key;draw();},{'aria-pressed':'false'}));
 const wave=h('canvas',{className:'vfx-aw-wave',width:512,height:128,role:'img','aria-label':'Audio waveform, selection and playhead'});
 const analysis=h('canvas',{className:'vfx-aw-wave',width:512,height:160,role:'img','aria-label':'Audio frequency analysis'});
 const frequencyNote=h('p',{className:'vfxe-note'});
 const meter=h('p',{className:'vfxe-note',role:'status'});
 function length(){return pcm?pcm.length/rate:audio()?.clip?.length/audio()?.clip?.sampleRate||0;}
 function paint(){
  const ctx=wave.getContext('2d');if(!ctx)return;
  const W=wave.width,H=wave.height,duration=length(), span=duration/zoom;
  ctx.fillStyle='#111b20';ctx.fillRect(0,0,W,H);ctx.strokeStyle='#344850';ctx.beginPath();ctx.moveTo(0,H/2);ctx.lineTo(W,H/2);ctx.stroke();
  if(!pcm||!duration)return;
  const start=clamp(Math.floor(viewStart*rate),0,pcm.length-1),end=clamp(Math.ceil((viewStart+span)*rate),start+1,pcm.length);
  const peaks=waveformPeaks(pcm.subarray(start,end),Math.min(W,end-start)),N=peaks.length/2;
  if(a!==b){ctx.fillStyle='#49d3a834';ctx.fillRect((Math.min(a,b)-viewStart)/span*W,0,Math.abs(b-a)/span*W,H);}
  ctx.strokeStyle='#73e1c4';ctx.beginPath();
  for(let i=0;i<N;i++){const x=(i+.5)/N*W;ctx.moveTo(x,H/2-clamp(peaks[2*i+1],-1,1)*H*.45);ctx.lineTo(x,H/2-clamp(peaks[2*i],-1,1)*H*.45);}
  ctx.stroke();ctx.strokeStyle='#f3ba70';ctx.beginPath();const x=(cursor-viewStart)/span*W;ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();
 }
 function paintAnalysis(){
  if(!pcm||analysisMode==='waveform')return;
  const ctx=analysis.getContext('2d');if(!ctx)return;
  const W=analysis.width,H=analysis.height,N=512;
  ctx.fillStyle='#111b20';ctx.fillRect(0,0,W,H);
  const at=clamp(Math.round(cursor*rate),0,pcm.length-1);
  const key=[analysisMode,analysisMode==='spectrum'?at:0].join(':');
  if(analysisCache?.key!==key){
   const data=analysisMode==='spectrum'?spectrum(pcm,rate,{fftSize:N,offset:at}):spectrogram(pcm,rate,{fftSize:N,hop:N/2});
   analysisCache={key,data};
  }
  const data=analysisCache.data,db=x=>clamp((20*Math.log10(Math.max(1e-7,x))+70)/70,0,1);
  if(analysisMode==='spectrum'){
   ctx.strokeStyle='#73e1c4';ctx.beginPath();let peak=0;
   for(let i=0;i<data.magnitudes.length;i++){
    const x=i/(data.magnitudes.length-1)*W,y=(1-db(data.magnitudes[i]))*H;
    if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    if(data.magnitudes[i]>data.magnitudes[peak])peak=i;
   }
   ctx.stroke();frequencyNote.textContent=`Spectrum at ${seconds(cursor)} s · 0–${Math.round(rate/2)} Hz · peak ${Math.round(peak*data.binHz)} Hz · -70 to 0 dB`;
  }else{
   // Bounded display raster; the analysis module independently limits bins.
   const raster=ctx.createImageData(W,H);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const frame=Math.min(data.frames-1,Math.floor(x/W*data.frames)),bin=Math.min(data.bins-1,Math.floor((1-y/H)*(data.bins-1))),v=db(data.magnitudes[frame*data.bins+bin]),i=4*(y*W+x);
    raster.data[i]=Math.round(15+220*v*v);raster.data[i+1]=Math.round(26+195*v);raster.data[i+2]=Math.round(30+125*Math.sqrt(v));raster.data[i+3]=255;
   }
   ctx.putImageData(raster,0,0);frequencyNote.textContent=`Spectrogram · time 0–${seconds(length())} s left to right · 0–${Math.round(rate/2)} Hz bottom to top · -70 to 0 dB`;
  }
 }
 function syncPosition(){
  const d=length();cursor=clamp(cursor,0,d);a=clamp(a,0,d);b=clamp(b,0,d);viewStart=clamp(viewStart,0,Math.max(0,d-d/zoom));
 }
 let gesture=null;
 const point=e=>{const box=wave.getBoundingClientRect();return clamp(viewStart+(e.clientX-box.left)/box.width*length()/zoom,0,length());};
 wave.addEventListener('pointerdown',e=>{if(gesture||!pcm)return;gesture={id:e.pointerId,a,b,cursor};wave.setPointerCapture(e.pointerId);cursor=a=b=point(e);paint();});
 wave.addEventListener('pointermove',e=>{if(gesture?.id!==e.pointerId)return;b=point(e);cursor=b;paint();});
 const finish=(e,cancelled=false)=>{if(!gesture||gesture.id!==e.pointerId)return;if(cancelled){({a,b,cursor}=gesture);}gesture=null;paint();draw();};
 wave.addEventListener('pointerup',e=>finish(e));
 const pause=()=>{if(gesture)finish({pointerId:gesture.id},true);};
 doc.defaultView?.addEventListener?.('sculta-native-pause',pause);
 wave.addEventListener('pointercancel',e=>finish(e,true));wave.addEventListener('lostpointercapture',e=>finish(e,true));
 async function refreshWave(){
  const id=++token, source=audio();pcm=null;analysisCache=null;
  if(!source||!getWaveform){paint();return;}
  try{
   const out=await getWaveform(source);if(closed||id!==token)return;
   pcm=out.samples;rate=out.sampleRate;syncPosition();const m=measureAudio(pcm);
   meter.textContent=`${seconds(length())} s · ${rate} Hz · Peak ${m.peak.toFixed(3)} · RMS ${m.rms.toFixed(3)} · Clipped ${m.clipped}`;
   if(currentPage==='waveform'&&!gesture)draw();
  }catch(e){if(id===token&&!closed){meter.textContent='Waveform unavailable: '+e.message;paint();}}
 }
 function wavePage(){
  const duration=length();
  const changeZoom=by=>{zoom=clamp(zoom*by,1,64);viewStart=cursor-duration/zoom/2;syncPosition();draw();};
  const choose=button('Select all',()=>{a=0;b=length();draw();});
  const controls=h('div',{className:'vfxe-bar'},button('Zoom in',()=>changeZoom(2)),button('Zoom out',()=>changeZoom(.5)),choose);
  const view=h('input',{type:'range',min:0,max:Math.max(0,duration-duration/zoom),step:.001,value:viewStart,'aria-label':'Waveform position',oninput:()=>{viewStart=Number(view.value);paint();}});
  const fields=h('div',{},line('Playhead (s)',number('Playhead (s)',seconds(cursor),0,duration,v=>{cursor=v;draw();})),line('Selection start (s)',number('Selection start (s)',seconds(a),0,duration,v=>{a=v;draw();})),line('Selection end (s)',number('Selection end (s)',seconds(b),0,duration,v=>{b=v;draw();})),line('Visible time',view));
  const clip=audio()?.mode==='sample'?audio()?.clip:null;
  const operation=(op,label)=>edit(d=>{if(!d.clip)throw Error('Import a WAV clip first.');d.clip=editClip(d.clip,op);},label);
  const actions=h('div',{className:'vfxe-bar'});
  if(clip){
   const selected=()=>selectionSamples(a,b,clip.sampleRate,clip.length);
   actions.append(button('Trim to selection',()=>{if(a===b)throw Error('Choose a non-empty selection.');operation({type:'trim',...selected()},'Trim clip');}),button('Reverse',()=>operation({type:'reverse'},'Reverse clip')),button('Normalize',()=>operation({type:'normalize',peak:.95},'Normalize clip')),button('Fade selection length',()=>{const n=selected();operation({type:'fade',in:n.end-n.start,out:n.end-n.start},'Fade clip');}),button('Keep left of cursor',()=>operation({type:'trim',start:0,end:clamp(Math.round(cursor*clip.sampleRate),1,clip.length)},'Split: keep left')),button('Keep right of cursor',()=>operation({type:'trim',start:clamp(Math.round(cursor*clip.sampleRate),0,clip.length-1),end:clip.length},'Split: keep right')),
    button('Split to two mix tracks',()=>{
     if(audio().mixer?.tracks?.length)throw Error('A mix already exists. Remove its tracks or keep working in the sample.');
     const outputRate=audio().sampleRate,total=Math.round(clip.length*outputRate/clip.sampleRate),split=Math.round(cursor*outputRate);
     if(split<=0||split>=total)throw Error('Place the cursor inside the clip.');
     const at=split/outputRate,end=total/outputRate;
     edit(d=>{d.mode='mix';d.mixer={version:1,tracks:[
      {id:'left1',source:'sample',bus:'master',offset:0,trimStart:0,trimEnd:at,gainDb:0},
      {id:'right1',source:'sample',bus:'master',offset:at,trimStart:at,trimEnd:end,gainDb:0}
     ],buses:[],master:{}};},'Split into two mix tracks');
    }));
   let semitones=0,ratio=1;
   const minRatio=Math.max(.5,Math.ceil(0.05*clip.sampleRate)/clip.length),maxRatio=Math.min(2,10*clip.sampleRate/clip.length);
   const transformations=h('div',{className:'vfx-aw-stack'},line('Pitch shift (semitones)',number('Pitch shift (semitones)',semitones,-12,12,v=>{semitones=v;},.1)),
    button('Apply pitch shift',()=>operation({type:'pitch',semitones},'Pitch shift clip'),{disabled:clip.length<.05*clip.sampleRate}),
    line('Time stretch ratio',number('Time stretch ratio',ratio,Math.min(1,minRatio),maxRatio,v=>{ratio=v;},.01)),
    button('Apply time stretch',()=>operation({type:'stretch',ratio},'Time stretch clip'),{disabled:clip.length<.05*clip.sampleRate}),
    h('p',{className:'vfxe-note',textContent:'Pitch changes retain duration. Stretch changes duration without intentionally changing pitch. Effects are stored as reversible clip operations. Clips shorter than 50 ms and results beyond 10 seconds are refused.'}));
   actions.append(transformations);
   let gain=1;actions.append(line('Clip gain',number('Clip gain',gain,0,16,v=>{gain=v;})),button('Apply gain',()=>operation({type:'gain',gain},'Apply clip gain')));
  } else actions.append(h('p',{className:'vfxe-note',textContent:'Import a WAV to enable non-destructive trim, split, fade, gain and reverse.'}));
  const analysisSelect=line('Audio analysis',select('Audio analysis',[['waveform','Waveform'],['spectrum','Spectrum'],['spectrogram','Spectrogram']],analysisMode,v=>{analysisMode=v;draw();}));
  const box=h('div',{},wave,meter,analysisSelect,...(analysisMode==='waveform'?[]:[analysis,frequencyNote]),controls,fields,actions);
  setTimeout(()=>{if(!closed){paint();paintAnalysis();}},0);return box;
 }
 function graphPage(){
  const g=audio()?.graph,n=g?.nodes.find(n=>n.id===selectedNode)??g?.nodes[0];
  selectedNode=n?.id??null;let kind='oscillator';
  const out=h('div',{className:'vfx-aw-stack'},line('Graph duration (s)',number('Graph duration (s)',audio().duration,.01,10,v=>edit(d=>{d.duration=v;d.mode='graph';},'Graph duration'))),line('Node type',select('Node type',AUDIO_NODE_TYPES,kind,v=>{kind=v;})),button('Add audio node',()=>edit(d=>{d.graph=graphAdd(d.graph,kind);selectedNode=d.graph.nodes.at(-1).id;d.mode='graph';},'Add audio node')));
  if(!g)return out;
  out.append(line('Selected node',select('Selected node',g.nodes.map(x=>[x.id,`${x.id}: ${title(x.type)}`]),selectedNode,v=>{selectedNode=v;draw();})));
  const nodeEdit=(fn,label)=>edit(d=>fn(d.graph,d.graph.nodes.find(x=>x.id===selectedNode)),label);
  out.append(button('Use selected node as output',()=>nodeEdit((g,n)=>{g.output=n.id;},'Set audio graph output')),button('Delete selected node',()=>edit(d=>{d.graph=graphRemove(d.graph,selectedNode);if(!d.graph){if(d.preset)d.mode='preset';else if(d.sample)d.mode='sample';else d.graph=graphAdd(null,'oscillator');}},'Delete audio node')));
  for(const [key,lo,hi] of GRAPH_FIELDS[n.type]){
   const set=v=>nodeEdit((_,n)=>{n.params[key]=v;},'Edit '+key);
   if(Array.isArray(lo))out.append(line(title(key),select(title(key),lo,n.params[key],set)));
   else if(lo==='harmonics'){
    const input=h('input',{type:'text',value:(n.params[key]??[1]).join(','),'aria-label':'Harmonics',onchange:guard(()=>{const values=input.value.split(',').map(Number);if(values.some(x=>!Number.isFinite(x)))throw Error('Enter numeric harmonics.');set(values);})});out.append(line('Harmonics',input));
   } else out.append(line(title(key),number(title(key),n.params[key],lo,hi,set)));
  }
  if(ports(n.type)){
   let from='',input=ports(n.type);
   out.append(line('Input port',select('Input port',audioPorts(n.type),input,v=>{input=v;})),line('Wire from',select('Wire from',[['','Choose a node'],...g.nodes.filter(x=>x.id!==n.id).map(x=>[x.id,x.id+': '+title(x.type)])],from,v=>{from=v;})),
    button('Connect nodes',()=>{if(!from)throw Error('Choose a source node.');nodeEdit((g,n)=>{if(n.type!=='mix')g.edges=g.edges.filter(e=>e.to!==n.id||e.input!==input);g.edges.push({from,to:n.id,input});},'Connect audio nodes');}));
  }
  for(const edge of g.edges)out.append(button(`Disconnect ${edge.from} → ${edge.to} ${edge.input}`,()=>edit(d=>{d.graph.edges=d.graph.edges.filter(e=>!(e.from===edge.from&&e.to===edge.to&&e.input===edge.input));},'Disconnect audio nodes')));
  out.append(h('p',{className:'vfxe-note',textContent:'Output: '+g.output+' · '+g.edges.length+' connections'}));return out;
 }
 function effectsPage(){
  let kind='gain';const out=h('div',{className:'vfx-aw-stack'},line('Effect type',select('Effect type',Object.keys(FX_FIELDS),kind,v=>{kind=v;})),button('Add effect',()=>edit(d=>{d.effects=normalizeAudioEffects([...d.effects,{type:kind}]);},'Add audio effect')));
  (audio()?.effects??[]).forEach((fx,i)=>{
   const change=(fn,label)=>edit(d=>fn(d.effects,i),label), row=h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:`${i+1}. ${title(fx.type)}`}));
   for(const [key,lo,hi] of FX_FIELDS[fx.type]??[]){
    const label=`${title(fx.type)} ${i+1} ${key}`, set=v=>change((a,i)=>{a[i][key]=v;},'Edit audio '+key);
    row.append(line(title(key),Array.isArray(lo)?select(label,lo,fx[key],set):number(label,fx[key],lo,hi,set)));
   }
   const enabled=h('input',{type:'checkbox',checked:fx.enabled!==false,'aria-label':`Enable effect ${i+1}`,onchange:guard(()=>change((a,i)=>{a[i].enabled=enabled.checked;},'Toggle audio effect'))});
   row.append(line('Enabled',enabled));
   if(fx.type==='gain'){
    row.append(button('Add gain automation point',()=>change((a,i)=>{const pts=a[i].automation??[];const time=pts.length?pts.at(-1).time+.1:0;if(time>10)throw Error('Automation reaches the 10 s limit.');a[i].automation=[...pts,{time,value:0}];},'Add gain automation point')));
    (fx.automation??[]).forEach((pt,k)=>{
     row.append(h('div',{className:'vfxe-bar'},number(`Automation ${k+1} time`,pt.time,k?(fx.automation[k-1].time+.001):0,k+1<fx.automation.length?fx.automation[k+1].time-.001:10,v=>change((a,i)=>{a[i].automation[k].time=v;},'Edit automation time')),number(`Automation ${k+1} dB`,pt.value,-60,24,v=>change((a,i)=>{a[i].automation[k].value=v;},'Edit automation gain')),button('Remove point',()=>change((a,i)=>a[i].automation.splice(k,1),'Remove automation point'))));
    });
   }
   row.append(h('div',{className:'vfxe-bar'},button('Move up',()=>change((a,i)=>{[a[i-1],a[i]]=[a[i],a[i-1]];},'Reorder effects'),{disabled:i===0}),button('Move down',()=>change((a,i)=>{[a[i+1],a[i]]=[a[i],a[i+1]];},'Reorder effects'),{disabled:i===audio().effects.length-1}),button('Remove effect',()=>change((a,i)=>a.splice(i,1),'Remove audio effect'))));
   out.append(row);
  });return out;
 }
 function libraryPage(){
  const preset=audio()?.preset, cats=['All',...new Set(AUDIO_PRESETS.map(p=>p.category))];
  const search=h('input',{type:'search','aria-label':'Find a sound',placeholder:'Search sounds',value:query,oninput:()=>{query=search.value;fill();}});
  const results=h('div',{className:'vfx-aw-library'});
  const tags=['All',...new Set(AUDIO_PRESETS.flatMap(audioPresetTags))].sort((a,b)=>a==='All'?-1:b==='All'?1:a.localeCompare(b));
  const fill=()=>{
   const found=findAudioPresets({category,tag,query,onlyFavorites,favorites});
   results.replaceChildren(...found.map(p=>{
    const favorite=button(favorites.has(p.id)?'★':'☆',()=>{
     if(favorites.has(p.id))favorites.delete(p.id);else favorites.add(p.id);
     writeAudioFavorites(storage,favorites);fill();
    },{'aria-label':`Favorite ${p.name}`,'aria-pressed':String(favorites.has(p.id))});
    return h('div',{className:'vfx-aw-preset'},button(p.name,()=>edit(d=>{d.preset=getAudioPreset(p.id);d.mode='preset';},'Load '+p.name),{'aria-pressed':String(p.id===preset?.id)}),favorite,
     h('small',{className:'vfxe-note',textContent:audioPresetTags(p).join(' · ')}));
   }));
   count.textContent=`${found.length} sounds`;
  };
  const count=h('p',{className:'vfxe-note',role:'status'});
  const only=h('input',{type:'checkbox','aria-label':'Favorites only',checked:onlyFavorites,onchange:()=>{onlyFavorites=only.checked;fill();}});
  const out=h('div',{className:'vfx-aw-stack'},line('Category',select('Sound category',cats,category,v=>{category=v;fill();})),
   line('Tag',select('Sound tag',tags,tag,v=>{tag=v;fill();})),line('Favorites only',only),search,count,
   h('p',{className:'vfxe-note',textContent:'Source: original Sculta procedural sound recipes. No external recordings or sample libraries.'}),results);
  fill();
  if(!preset)return out;
  const recipe=h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:preset.name+' recipe'}),h('p',{className:'vfxe-note',textContent:libraryIds.has(preset.id)?'Recipe source: original Sculta, editable copy.':'Recipe source: project-authored or imported; external origin not verified.'}));
  const change=(fn,label)=>edit(d=>{fn(d.preset);d.mode='preset';},label);
  recipe.append(line('Duration (s)',number('Recipe duration (s)',preset.duration,.05,4,v=>change(p=>{p.duration=v;},'Edit recipe duration'))));
  const common=[['gain',0,2],['attack',.001,4],['decay',.001,8],['start',0,4]];
  const extra={noise:[['low',0,8000],['high',0,8000],['mod',0,60]],tone:[['from',0,8000],['to',0,8000],['mod',0,60]],modal:[],grains:[['count',1,160],['low',0,8000],['high',0,8000],['length',.005,.6],['spread',0,4],['tonal',0,1]]};
  preset.layers.forEach((layer,i)=>{
   const card=h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:`${i+1}. ${title(layer.type)} layer`}));
   for(const [key,lo,hi] of [...common,...extra[layer.type]])if(key in layer){
    const label=`Layer ${i+1} ${key}`, set=v=>change(p=>{p.layers[i][key]=key==='count'?Math.round(v):v;},'Edit recipe '+key);
    card.append(line(title(key),number(label,layer[key],lo,hi,set)));
   }
   if(layer.type==='modal'){
    const input=h('input',{type:'text','aria-label':`Layer ${i+1} frequencies`,value:layer.freqs.join(','),onchange:guard(()=>change(p=>{p.layers[i].freqs=input.value.split(',').map(Number);},'Edit modal frequencies'))});
    card.append(line('Frequencies (Hz)',input));
   }
   recipe.append(card);
  });
  out.append(recipe);return out;
 }
 function mixerPage(){
  const d=audio(),m=d.mixer,view=h('div',{className:'vfx-aw-stack'});
  const modify=(fn,label)=>edit(doc=>{doc.mixer??={version:1,tracks:[],buses:[],master:{}};fn(doc.mixer,doc);doc.mode='mix';},label);
  const options=[...(d.preset?[['preset','Current preset']]:[]),...(d.graph?[['graph','Current graph']]:[]),...(d.sample?[['sample','Imported WAV']]:[]),...AUDIO_PRESETS.map(p=>[p.id,p.name])];
  const routes=[['master','Master'],...(m?.buses??[]).map(b=>[b.id,b.id])];
  const free=(items,prefix)=>{let n=1;while(items.some(x=>x.id===prefix+n))n++;return prefix+n;};
  const check=(name,value,fn)=>h('label',{className:'vfxe-check'},h('input',{type:'checkbox',checked:!!value,'aria-label':name,onchange:guard(e=>fn(e.target.checked))}),h('span',{textContent:name}));
  // Channel inserts and automation use the very same validated DSP chain
  // as the rendered mix; no detached editor-only settings.
  const section=(key,summary,...children)=>{
   const el=h('details',{className:'vfxe-section',open:mixerOpen.has(key)},h('summary',{textContent:summary}),h('div',{className:'vfx-aw-stack'},...children));
   el.ontoggle=()=>{if(el.open)mixerOpen.add(key);else mixerOpen.delete(key);};
   return el;
  };
  const channel=(id,c,change)=>{
   const elements=[], key=id+' inserts';
   let kind='gain';
   const automation=c.automation??[];
   const points=h('div',{className:'vfx-aw-stack'},button('Add '+id+' automation point',()=>change(ch=>{
    const time=ch.automation.length?seconds(ch.automation.at(-1).time+.1):0;
    if(time>10||ch.automation.length>=128)throw Error('Automation point limit reached.');
    ch.automation.push({time,value:0});
   },'Add '+id+' automation point')));
   automation.forEach((p,i)=>{
    const set=(k,v)=>change(ch=>{ch.automation[i][k]=v;},'Edit '+id+' automation');
    points.append(h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:'Point '+(i+1)}),
     line('Mix time (s)',number(id+' automation '+(i+1)+' time',p.time,i?automation[i-1].time+.001:0,i+1<automation.length?automation[i+1].time-.001:10,v=>set('time',v))),
     line('Gain (dB)',number(id+' automation '+(i+1)+' dB',p.value,-60,24,v=>set('value',v))),
     button('Remove '+id+' point '+(i+1),()=>change(ch=>ch.automation.splice(i,1),'Remove '+id+' automation point'))));
   });
   elements.push(section(id+' automation','Gain automation ('+automation.length+')',points));
   const inserts=h('div',{className:'vfx-aw-stack'},line('Insert type',select(id+' insert type',Object.keys(FX_FIELDS),kind,v=>{kind=v;})),
    button('Add '+id+' insert',()=>change(ch=>{ch.effects=normalizeAudioEffects([...ch.effects,{type:kind}]);},'Add '+id+' insert')));
   (c.effects??[]).forEach((fx,i)=>{
    const field=i+1, label=id+' insert '+field, patch=(k,v)=>change(ch=>{ch.effects[i][k]=v;},'Edit '+label);
    const row=h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:field+'. '+title(fx.type)}));
    for(const [k,lo,hi] of FX_FIELDS[fx.type]??[])row.append(line(title(k),Array.isArray(lo)?select(label+' '+k,lo,fx[k],v=>patch(k,v)):number(label+' '+k,fx[k],lo,hi,v=>patch(k,v))));
    row.append(check(label+' enabled',fx.enabled!==false,v=>patch('enabled',v)),h('div',{className:'vfxe-bar'},
     button('Move '+label+' up',()=>change(ch=>{[ch.effects[i-1],ch.effects[i]]=[ch.effects[i],ch.effects[i-1]];},'Reorder inserts'),{disabled:i===0}),
     button('Move '+label+' down',()=>change(ch=>{[ch.effects[i+1],ch.effects[i]]=[ch.effects[i],ch.effects[i+1]];},'Reorder inserts'),{disabled:i===c.effects.length-1}),
     button('Remove '+label,()=>change(ch=>ch.effects.splice(i,1),'Remove '+label))));
    inserts.append(row);
   });
   elements.push(section(key,'Inserts ('+(c.effects?.length??0)+')',inserts));
   return elements;
  };
  view.append(h('p',{className:'vfxe-note',textContent:'Offline multitrack mix. Choose sources, start times, levels, buses and routing. Master WAV preview/export uses the same mix.'}),
   button('Add mix track',()=>modify((m)=>{if(m.tracks.length>=32)throw Error('32 tracks maximum.');m.tracks.push({id:free(m.tracks,'track'),source:options[0][0],bus:'master',offset:0,gainDb:-6});},'Add mix track')),
   button('Add audio bus',()=>modify(m=>{if(m.buses.length>=12)throw Error('12 buses maximum.');m.buses.push({id:free(m.buses,'bus'),output:'master',gainDb:0});},'Add audio bus')));
  for(const [i,t] of (m?.tracks??[]).entries()){
   const patch=(k,v)=>modify(m=>{m.tracks[i][k]=v;},'Edit '+t.id);
   view.append(section(t.id,t.id+' · '+t.source,
    line('Source',select(t.id+' source',options,t.source,v=>patch('source',v))),
    line('Bus',select(t.id+' bus',routes,t.bus,v=>patch('bus',v))),
    line('Start (s)',number(t.id+' start',t.offset,0,9.99,v=>patch('offset',v))),
    line('Gain (dB)',number(t.id+' gain',t.gainDb,-60,24,v=>patch('gainDb',v))),
    section(t.id+' clip','Clip timing and fades',
     line('Trim source start (s)',number(t.id+' trim start',t.trimStart??0,0,t.trimEnd==null?9.999:t.trimEnd-.001,v=>patch('trimStart',v))),
     line('Trim source end (s)',number(t.id+' trim end',t.trimEnd??10,(t.trimStart??0)+.001,10,v=>patch('trimEnd',v))),
     button('Use source end',()=>patch('trimEnd',null)),
     line('Clip duration (s)',number(t.id+' duration',t.duration??1,.000125,10,v=>patch('duration',v))),
     button('Use natural clip duration',()=>modify(m=>{m.tracks[i].duration=null;m.tracks[i].loop=false;},'Natural clip duration')),
     check(t.id+' loop',t.loop,v=>modify(m=>{const t=m.tracks[i];t.loop=v;if(v&&t.duration==null)t.duration=1;},'Toggle clip loop')),
     line('Fade in (s)',number(t.id+' fade in',t.fadeIn??0,0,10,v=>patch('fadeIn',v))),
     line('Fade out (s)',number(t.id+' fade out',t.fadeOut??0,0,10,v=>patch('fadeOut',v))),
     h('p',{className:'vfxe-note',textContent:'Trim selects source audio. Explicit clip duration can cut or repeat it. Fades operate on that clip before its inserts; mixer automation uses absolute mix time.'})),

    check(t.id+' mute',t.mute,v=>patch('mute',v)),check(t.id+' solo',t.solo,v=>patch('solo',v)),
    ...channel(t.id,t,(fn,label)=>modify(m=>fn(m.tracks[i]),label)),
    button('Delete '+t.id,()=>modify(m=>{m.tracks.splice(i,1);},'Delete '+t.id))));
  }
  for(const [i,b] of (m?.buses??[]).entries()){
   const patch=(k,v)=>modify(m=>{m.buses[i][k]=v;},'Edit '+b.id);
   const sendRoutes=routes.filter(([id])=>id!==b.id);
   const sends=h('div',{className:'vfx-aw-stack'},button('Add '+b.id+' send',()=>modify(m=>{
    const bus=m.buses[i];if(bus.sends.length>=6)throw Error('6 sends maximum.');bus.sends.push({bus:'master',gainDb:-12});
   },'Add '+b.id+' send')));
   (b.sends??[]).forEach((send,j)=>sends.append(h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:'Send '+(j+1)}),
    line('Destination',select(b.id+' send '+(j+1)+' bus',sendRoutes,send.bus,v=>modify(m=>{m.buses[i].sends[j].bus=v;},'Change send destination'))),
    line('Send gain (dB)',number(b.id+' send '+(j+1)+' gain',send.gainDb,-60,24,v=>modify(m=>{m.buses[i].sends[j].gainDb=v;},'Set send gain'))),
    button('Add '+b.id+' send '+(j+1)+' automation point',()=>modify(m=>{
     const pts=m.buses[i].sends[j].automation,time=pts.length?seconds(pts.at(-1).time+.1):0;
     if(time>10||pts.length>=128)throw Error('Automation point limit reached.');pts.push({time,value:0});
    },'Add send automation point')),
    ...(send.automation??[]).map((pt,k)=>h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:'Point '+(k+1)}),
     line('Mix time (s)',number(b.id+' send '+(j+1)+' automation '+(k+1)+' time',pt.time,k?send.automation[k-1].time+.001:0,k+1<send.automation.length?send.automation[k+1].time-.001:10,v=>modify(m=>{m.buses[i].sends[j].automation[k].time=v;},'Edit send automation time'))),
     line('Gain (dB)',number(b.id+' send '+(j+1)+' automation '+(k+1)+' dB',pt.value,-60,24,v=>modify(m=>{m.buses[i].sends[j].automation[k].value=v;},'Edit send automation gain'))),
     button('Remove send point '+(k+1),()=>modify(m=>m.buses[i].sends[j].automation.splice(k,1),'Remove send automation point')))),
    button('Remove '+b.id+' send '+(j+1),()=>modify(m=>m.buses[i].sends.splice(j,1),'Remove send')))));
   view.append(section(b.id,b.id,
    line('Output',select(b.id+' output',[['','No direct output'],...routes.filter(([id])=>id!==b.id)],b.output??'',v=>patch('output',v||null))),
    line('Bus gain (dB)',number(b.id+' gain',b.gainDb,-60,24,v=>patch('gainDb',v))),
    check(b.id+' mute',b.mute,v=>patch('mute',v)),
    line('Sidechain key',select(b.id+' sidechain',[['','None'],...(m.buses??[]).filter(x=>x.id!==b.id).map(x=>[x.id,x.id])],b.sidechain?.bus??'',v=>patch('sidechain',v?{bus:v}:null))),
    ...(b.sidechain?[line('Threshold (dB)',number(b.id+' threshold',b.sidechain.threshold,-60,0,v=>patch('sidechain',{...b.sidechain,threshold:v}))),line('Ratio',number(b.id+' ratio',b.sidechain.ratio,1,20,v=>patch('sidechain',{...b.sidechain,ratio:v})))]:[]),
    section(b.id+' sends','Post-fader sends ('+(b.sends?.length??0)+')',sends),...channel(b.id,b,(fn,label)=>modify(m=>fn(m.buses[i]),label)),
    button('Delete '+b.id,()=>modify(m=>{m.buses.splice(i,1);for(const t of m.tracks)if(t.bus===b.id)t.bus='master';for(const x of m.buses){if(x.output===b.id)x.output='master';x.sends=(x.sends??[]).filter(s=>s.bus!==b.id);if(x.sidechain?.bus===b.id)x.sidechain=null;}},'Delete '+b.id))));
  }
  if(m)view.append(section('master','Master',line('Master gain (dB)',number('Master mix gain',m.master.gainDb,-60,24,v=>modify(m=>{m.master.gainDb=v;},'Master gain'))),check('Master mute',m.master.mute,v=>modify(m=>{m.master.mute=v;},'Master mute')),...channel('master',m.master,(fn,label)=>modify(m=>fn(m.master),label))));
  return view;
 }
 function timelinePage(){
  const asset=getAsset(),d=audio(),model=getModelInfo?.()??{},duration=Number.isFinite(model.duration)&&model.duration>0?model.duration:0;
  const time=duration?clamp(Number(model.time)||0,0,duration):0;
  const marks=asset.timeline?.markers??[],lanes=(d.mixer?.tracks??[]).map(t=>audioTrackLane(t,d)).filter(Boolean);
  const total=Math.max(.05,duration,...lanes.map(t=>t.end),...marks.map(m=>m.time));
  const sync=h('input',{type:'checkbox','aria-label':'Sync mix to model animation',checked:asset.audioEvents?.syncAudio===true,disabled:!d,onchange:guard(()=>editTimeline(a=>{a.audioEvents={...a.audioEvents,syncAudio:sync.checked};},'Change model audio synchronization'))});
  const out=h('div',{className:'vfx-aw-stack'},line('Sync mix to model animation',sync),
   h('p',{className:'vfxe-note',textContent:duration?`Model clip: ${model.clip??'Active animation'} · ${seconds(time)} / ${seconds(duration)} s. Synced playback uses model clock position and corrects drift, rather than advancing an independent sound clock.`:'No playable model animation is available. Add at least two model keyframes; synchronization waits for actual model playback.'}));
  const board=h('div',{className:'vfx-aw-timeline','aria-label':'Audio mix timeline'});
  const lane=(label,start,end,cls='')=>{
   const track=h('div',{className:'vfx-aw-lane'},h('span',{className:'vfx-aw-lane-label',textContent:label}),h('div',{className:'vfx-aw-lane-rail'}));
   const bar=h('span',{className:'vfx-aw-lane-bar '+cls});
   // CSS custom properties cannot be set through .style assignment in fake DOM.
   bar.style.left=(100*start/total)+'%';bar.style.width=Math.max(0,100*(end-start)/total)+'%';
   bar.setAttribute('aria-label',`${label}, ${seconds(start)} to ${seconds(end)} seconds`);
   track.children[1].append(bar);return track;
  };
  board.append(h('div',{className:'vfx-aw-ruler'},h('span',{textContent:'0 s'}),h('span',{textContent:seconds(total)+' s'})));
  if(duration)board.append(lane('Model',0,duration,'vfx-aw-model-bar'));
  for(const t of lanes)board.append(lane(t.id,t.offset,t.end,t.loop?'vfx-aw-loop-bar':''));
  for(const m of marks.filter(m=>!model.clip||m.clip==null||m.clip===model.clip))board.append(lane('Marker: '+m.name,m.time,m.time+.015,'vfx-aw-marker-bar'));
  if(!lanes.length)board.append(h('p',{className:'vfxe-note',textContent:'No mix tracks yet. Add tracks in Mixer to see their actual trim and repeat lengths.'}));
  out.append(board);
  if(duration&&onSeekModel){
   const seek=async t=>{await onSeekModel(clamp(t,0,duration));draw();};
   const slider=h('input',{type:'range',min:0,max:duration,step:1/60,value:time,'aria-label':'Model animation playhead',onchange:guard(()=>seek(Number(slider.value)))});
   out.append(line('Model playhead',slider),line('Model time (s)',number('Model time (s)',seconds(time),0,duration,seek)),
    h('div',{className:'vfxe-bar'},button('Previous model frame',()=>seek(time-1/60)),button('Next model frame',()=>seek(time+1/60))));
  }
  const add=button('Add marker at model time',()=>editTimeline(a=>{
   const next=[...(a.timeline?.markers??[])];if(next.length>=TIMELINE_LIMITS.triggers)throw Error('Too many markers.');
   let n=1;while(next.some(x=>x.id==='audio-marker'+n))n++;
   next.push({id:'audio-marker'+n,name:'marker'+n,time:seconds(time),...(model.clip?{clip:model.clip}:{})});a.timeline={...a.timeline,markers:next};
  },'Add model marker'),{disabled:!duration});
  out.append(add);
  marks.forEach((m,i)=>{
   const update=(k,v)=>editTimeline(a=>{a.timeline.markers[i][k]=v;},'Edit model marker');
   const name=h('input',{type:'text',value:m.name,maxLength:64,'aria-label':m.id+' name',onchange:guard(()=>{const v=name.value.trim();if(!v)throw Error('Marker name is required.');update('name',v);})});
   const card=h('fieldset',{className:'vfx-aw-block'},h('legend',{textContent:m.name+(m.clip?' · '+m.clip:' · all model clips')}),
    line('Name',name),line('Marker time (s)',number(m.id+' time',m.time,0,duration||3600,v=>update('time',v))),
    button('Seek to '+m.name,()=>onSeekModel?.(m.time),{disabled:!duration||m.time>duration||!onSeekModel}),
    button('Delete '+m.name,()=>editTimeline(a=>{a.timeline.markers.splice(i,1);},'Delete model marker')));
   out.append(card);
  });
  return out;
 }
 function draw(){
  if(closed)return;
  const exists=!!audio();create.hidden=exists;undo.disabled=!history.length;redo.disabled=!future.length;preview.disabled=save.disabled=!exists;if(ogg)ogg.disabled=!exists&&!savingOgg;
  [...tabs.children].forEach((tab,i)=>tab.setAttribute('aria-pressed',String(pageNames[i]===currentPage)));
  const focus=body.contains(doc.activeElement)?doc.activeElement?.getAttribute('aria-label'):null;
  const d=audio();const mode=exists?line('Source mode',select('Source mode',[...(d.preset?[['preset','Preset']]:[]),...(d.graph?[['graph','Graph']]:[]),...(d.sample?[['sample','WAV sample']]:[]),...(d.mixer?[['mix','Mixed tracks']]:[])],d.mode,v=>edit(doc=>{doc.mode=v;},'Change source mode'))):null;
  body.replaceChildren(...(mode?[mode]:[]),exists?({waveform:wavePage,graph:graphPage,effects:effectsPage,library:libraryPage,mixer:mixerPage,timeline:timelinePage}[currentPage])():h('p',{className:'vfxe-note',textContent:'Create a sound document or import a WAV to start.'}));
  if(focus)[...body.querySelectorAll('[aria-label]')].find(el=>el.getAttribute('aria-label')===focus)?.focus({preventScroll:true});
 }
 root.append(panel);draw();void refreshWave();
 return {refresh(){if(committed)return;const next=signature();if(next===lastAudio)return;lastAudio=next;history=[];future=[];draw();void refreshWave();},dispose(){closed=true;token++;doc.defaultView?.removeEventListener?.('sculta-native-pause',pause);onStop?.();panel.remove();}};
}
