// Touch-first NLE workspace; no codec or source storage is owned by the panel.
import {applyMediaMixSettings} from './media-audio.mjs';
import {clipPlacement} from './media-composite.mjs';
import {MASK_KEYS,maskAt,mergeMaskKeys,trackMask} from './media-mask.mjs';
import {TIMEBASE,normalizeSequence,sequenceDuration,sourceTick,editSequence,frameTick,verifyProxy} from './media-sequence.mjs';
export function mountMediaSequence(parent,options={}){
 const {getSequence,setSequence,importMedia,getFrame,exportMedia,relinkMedia,addRender,audioWaveform,previewAudio,exportAudio,startPlayback,getAudioSettings,setAudioSettings,generateProxy,cancelExport,usage,setQuota,exportAudioStems,sourceFrame}=options;
 const h=(tag,attrs={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='text')e.textContent=v;else if(k==='class')e.className=v;else if(k in e)e[k]=v;else e.setAttribute(k,v)}e.append(...children);return e};
 const btn=(label,fn)=>{const e=h('button',{text:label,type:'button'});e.onclick=fn;return e;};
 let doc=normalizeSequence(getSequence?.()??{version:1,width:1280,height:720,fps:{num:30,den:1},assets:[],tracks:[]}),history=[],future=[],selected=null,playhead=0,zoom=100,disposed=false,busy=false,previewJob,tracking=null,drawing=null,transport=null,raf=0,playPending=false;
 const panel=h('section',{class:'media-sequence-workspace','aria-label':'Media sequence editor'}),status=h('p',{role:'status','aria-live':'polite',text:'Import media to begin editing.'});
 const say=(s,error=false)=>{status.textContent=s;status.style.color=error?'#ffb29d':'';};
 const row=(...children)=>h('div',{class:'media-row'},...children);
 const select=(label,values)=>{const e=h('select',{'aria-label':label});for(const [value,text] of values)e.add(new Option(text,value));return e;};
 const field=(label,value,step=.01)=>h('input',{type:'number',value:String(value),step:String(step),'aria-label':label});
 const wrap=(label,control)=>h('label',{},h('span',{text:label}),control);
 const canvas=h('canvas',{width:320,height:180,'aria-label':'Sequence preview'});canvas.style.maxWidth='100%';
 const wave=h('canvas',{width:320,height:70,'aria-label':'Audio waveform'});wave.hidden=true;let waveCache=null;
 const scrub=h('input',{type:'range',min:0,max:1,step:1,value:0,'aria-label':'Timeline playhead'}),time=h('span',{text:'0.00 s'}),lanes=h('div',{class:'media-lanes',role:'group','aria-label':'Sequence tracks'}),inspector=h('section',{'aria-label':'Clip inspector'}),assets=h('div',{role:'group','aria-label':'Imported media'});
 const file=h('input',{type:'file',accept:'video/*,audio/*,image/*',hidden:true}),relinkFile=h('input',{type:'file',accept:'video/*,audio/*,image/*',hidden:true});
 let relinkTarget;
 function updateId(){return 'media-'+(globalThis.crypto?.randomUUID?.()??String(Date.now())+'-'+Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9_-]/g,'');}
 async function run(fn){if(busy||disposed)return;stopPlayback();busy=true;try{await fn();}catch(e){say(e.message,true);}finally{busy=false;}}
 function commit(next,{record=true}={}){stopPlayback();stopDrawing();next=normalizeSequence(next);if(record){history.push(doc);if(history.length>40)history.shift();future=[];}doc=next;setSequence?.(structuredClone(doc));render();}
 function mutate(fn){const next=structuredClone(doc);fn(next);commit(next);}
 function active(){if(!selected)return null;const t=doc.tracks.find(x=>x.id===selected.trackId),c=t?.clips.find(x=>x.id===selected.clipId);return t&&c?{t,c}:null;}
 const setTick=t=>{stopPlayback();playhead=Math.max(0,Math.min(sequenceDuration(doc),Math.round(t)));scrub.value=String(playhead);time.textContent=(playhead/TIMEBASE).toFixed(3)+' s';drawWave();preview();refreshMask();};
 const refreshMask=()=>{const c=active()?.c;if(c)inspector.querySelector('.media-mask')?.replaceWith(maskPanel(c));};
 // The mask is hidden while drawing, so everything can be reached.
 const shown=()=>{if(!drawing)return doc;const d=structuredClone(doc);for(const t of d.tracks)for(const c of t.clips)if(c.id===drawing.id)delete c.mask;return d;};
 async function preview(){previewJob?.abort();const job=new AbortController();previewJob=job;if(!getFrame)return;try{const frame=await getFrame(shown(),Math.max(0,Math.min(playhead,sequenceDuration(doc)-1)),{signal:job.signal,quality:'preview',preferProxy:true});if(!frame||job.signal.aborted||disposed)return;const {width,height,rgba}=frame;canvas.width=width;canvas.height=height;canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba),width,height),0,0);outline();}catch(e){if(!job.signal.aborted)say(e.message,true);}}
 // Outline of the selected clip's mask, or of the box being drawn.
 const maskClip=()=>{const a=active();return a&&a.t.kind==='video'&&playhead>=a.c.start&&playhead<a.c.start+a.c.duration?a.c:null;};
 const assetOf=c=>doc.assets.find(a=>a.id===c.assetId);
 function outline(){
  const c=maskClip(),asset=c&&assetOf(c);if(!c?.mask||drawing||!asset.width||!asset.height)return;
  const m=maskAt(c.mask,sourceTick(c,playhead)),place=clipPlacement(doc,c,playhead,asset.width,asset.height),ratio=asset.width/asset.height,r=m.rotation*Math.PI/180,ctx=canvas.getContext('2d');
  const points=c.mask.shape==='box'?[[-1,-1],[1,-1],[1,1],[-1,1]]:Array.from({length:48},(_,i)=>[Math.cos(i*Math.PI/24),Math.sin(i*Math.PI/24)]);
  ctx.beginPath();for(const [i,j] of points){const x=i*m.w*ratio/2,y=j*m.h/2,[a,b]=place.toFrame(m.x+(Math.cos(r)*x-Math.sin(r)*y)/ratio,m.y+Math.sin(r)*x+Math.cos(r)*y);ctx.lineTo(a*canvas.width,b*canvas.height);}
  ctx.closePath();ctx.strokeStyle='#ffce82';ctx.lineWidth=Math.max(1,canvas.width/200);ctx.stroke();
 }
 const spot=e=>{const r=canvas.getBoundingClientRect();return[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];};
 canvas.onpointerdown=e=>{if(!drawing||!e.isPrimary)return;e.preventDefault();canvas.setPointerCapture(e.pointerId);drawing.from=spot(e);drawing.image=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);};
 canvas.onpointermove=e=>{if(!drawing?.from||!e.isPrimary)return;const ctx=canvas.getContext('2d'),[x,y]=drawing.from,[u,v]=spot(e);ctx.putImageData(drawing.image,0,0);ctx.strokeStyle='#ffce82';ctx.lineWidth=Math.max(1,canvas.width/200);ctx.strokeRect(Math.min(x,u)*canvas.width,Math.min(y,v)*canvas.height,Math.abs(u-x)*canvas.width,Math.abs(v-y)*canvas.height);};
 canvas.onpointercancel=()=>{if(drawing){delete drawing.from;preview();}};
 canvas.onpointerup=e=>{if(!drawing?.from||!e.isPrimary)return;const from=drawing.from,to=spot(e),clip=drawing.id;delete drawing.from;
  run(()=>{
   const c=maskClip();if(c?.id!==clip)throw Error('Move the playhead onto the clip first.');
   if(Math.abs(to[0]-from[0])*doc.width<8||Math.abs(to[1]-from[1])*doc.height<8){preview();throw Error('Drag a larger box.');}
   const asset=assetOf(c),place=clipPlacement(doc,c,playhead,asset.width,asset.height),[x,y]=place.toSource((from[0]+to[0])/2,(from[1]+to[1])/2);
   stopDrawing();setMaskKey(c,{x,y,w:Math.abs(to[0]-from[0])*doc.width/doc.height/place.scale*asset.height/asset.width,h:Math.abs(to[1]-from[1])/place.scale,rotation:place.rotation});
  });};
 function stopDrawing(){drawing=null;canvas.style.touchAction='';}
 const editClip=(id,fn)=>mutate(d=>{const c=d.tracks.flatMap(t=>t.clips).find(c=>c.id===id);if(!c)throw Error('Clip missing');fn(c);});
 function setMaskKey(c,key){editClip(c.id,p=>{p.mask=mergeMaskKeys(p.mask??{shape:'ellipse',feather:.01},[{...key,tick:sourceTick(c,playhead)}]);});say('Mask set at the playhead. Track it forward or backward to follow the picture.');}
 async function track(c,direction){
  if(maskClip()?.id!==c.id)throw Error('Move the playhead onto the clip first.');
  const end=c.start+c.duration,frame=playhead*doc.fps.num/doc.fps.den/TIMEBASE,ticks=[sourceTick(c,playhead)];
  for(let i=direction>0?Math.floor(frame):Math.ceil(frame);i>=0&&ticks.length<=MASK_KEYS;i+=direction){
   const at=frameTick(i,doc.fps);if(at<c.start||at>=end)break;
   const source=sourceTick(c,at);if((at-playhead)*direction>0&&source!==ticks.at(-1))ticks.push(source);
  }
  if(ticks.length<2)throw Error('No frames left in that direction.');
  const low=Math.min(ticks[0],ticks.at(-1)),high=Math.max(ticks[0],ticks.at(-1)),room=MASK_KEYS-c.mask.keys.filter(k=>k.tick<low||k.tick>high).length,cut=ticks.length>room;
  if(cut)ticks.length=Math.max(1,room);
  const controller=tracking=new AbortController(),asset=assetOf(c);renderInspector();
  try{
   const result=await trackMask({mask:c.mask,ticks,signal:controller.signal,frameAt:t=>sourceFrame(asset,t,{signal:controller.signal}),onProgress:p=>say('Tracking mask '+Math.round(p*100)+'%')});
   if(disposed)return;
   if(result.keys.length>1)editClip(c.id,p=>{if(!p.mask)throw Error('The mask was removed while tracking.');p.mask=mergeMaskKeys(p.mask,result.keys);});
   const last=result.keys.at(-1).tick,seconds=(last/TIMEBASE).toFixed(2)+' s of the source';
   if(result.lost!==null){
    // The first frame that could not be followed is where the mask needs redrawing.
    for(let i=0,at;(at=frameTick(i,doc.fps))<end;i++)if(at>=c.start&&sourceTick(c,at)===result.lost){setTick(at);break;}
    say('Lost the picture after '+seconds+'. Draw the mask again here, then track on.',true);
   }else say(controller.signal.aborted?'Tracking stopped at '+seconds+'. The tracked part is kept.':cut?'Tracked up to the limit of '+MASK_KEYS+' mask keys.':'Mask tracked over '+result.keys.length+' frames.');
  }finally{tracking=null;if(!disposed)renderInspector();}
 }
 function maskPanel(c){
  const m=c.mask&&maskAt(c.mask,sourceTick(c,playhead)),values=m??{x:.5,y:.5,w:.4,h:.4,rotation:0};
  const shape=select('Mask shape',[['ellipse','Ellipse'],['box','Box']]),feather=field('Mask feather',c.mask?.feather??.01),invert=h('input',{type:'checkbox',checked:c.mask?.invert??false,'aria-label':'Invert mask'});shape.value=c.mask?.shape??'ellipse';
  const inputs=Object.fromEntries([['x','Mask center X'],['y','Mask center Y'],['w','Mask width'],['h','Mask height'],['rotation','Mask rotation']].map(([k,label])=>[k,field(label,Math.round(values[k]*1000)/1000)]));
  shape.onchange=()=>run(()=>c.mask&&editClip(c.id,p=>p.mask.shape=shape.value));feather.onchange=()=>run(()=>c.mask&&editClip(c.id,p=>p.mask.feather=feather.valueAsNumber));invert.onchange=()=>run(()=>c.mask&&editClip(c.id,p=>p.mask.invert=invert.checked));
  const draw=btn(drawing?'Cancel drawing':'Draw mask',()=>{if(tracking)return;if(drawing){stopDrawing();preview();renderInspector();return;}if(maskClip()?.id!==c.id)return say('Move the playhead onto the clip first.',true);stopPlayback();drawing={id:c.id};canvas.style.touchAction='none';preview();renderInspector();canvas.scrollIntoView({block:'nearest'});say('Drag a box over the object in the preview.');});
  const forward=btn('Track forward',()=>run(()=>track(c,1))),backward=btn('Track backward',()=>run(()=>track(c,-1))),clear=btn('Remove mask',()=>run(()=>editClip(c.id,p=>{delete p.mask;}))),stop=btn('Stop tracking',()=>tracking?.abort());
  const canTrack=c.mask&&sourceFrame&&assetOf(c).kind==='video';forward.disabled=backward.disabled=!canTrack||!!tracking||!!drawing;clear.disabled=!c.mask||!!tracking;draw.disabled=!!tracking||!assetOf(c).width;
  return h('details',{class:'media-mask',open:maskOpen||!!drawing||!!tracking,ontoggle:e=>maskOpen=e.target.open},h('summary',{text:c.mask?'Mask · '+c.mask.keys.length+(c.mask.keys.length===1?' key':' keys'):'Mask'}),h('p',{text:'Shows only the part of the clip inside the shape. X, Y, width and height are fractions of the source picture.'}),row(draw,backward,forward,...(tracking?[stop]:[]),clear),row(wrap('Shape',shape),wrap('Feather',feather),wrap('Invert',invert)),row(...Object.entries({x:'X',y:'Y',w:'Width',h:'Height',rotation:'Rotation'}).map(([k,l])=>wrap(l,inputs[k])),btn('Set mask here',()=>run(()=>{if(maskClip()?.id!==c.id)throw Error('Move the playhead onto the clip first.');setMaskKey(c,Object.fromEntries(Object.entries(inputs).map(([k,e])=>[k,e.valueAsNumber])));}))));
 }
 let maskOpen=false;
 const playBtn=btn('Play sequence',()=>{if(transport||playPending){stopPlayback();return;}beginPlayback();});
 function stopPlayback(){
   if(raf)cancelAnimationFrame(raf);raf=0;
   if(transport){transport.controller.abort();transport.stop?.();transport=null;}
   if(playPending){playPending=false;playGeneration++;pendingController?.abort();pendingController=null;}
   playBtn.textContent='Play sequence';
 }
 let playGeneration=0,pendingController=null;
 async function beginPlayback(){
   if(disposed)return;
   if(!sequenceDuration(doc)){say('Add a clip to the sequence first.',true);return;}
   if(playhead>=sequenceDuration(doc))playhead=0;
   previewJob?.abort();const generation=++playGeneration,controller=new AbortController(),base=playhead,started=performance.now();playPending=true;pendingController=controller;playBtn.textContent='Cancel playback start';
   const fallback={clock:()=>base+Math.round((performance.now()-started)*TIMEBASE/1000),stop:()=>{}};
   try{
     const out=startPlayback?await startPlayback(doc,base,{signal:controller.signal}):fallback;
     if(disposed||generation!==playGeneration||!playPending){controller.abort();out?.stop?.();return;}
     if(typeof out?.clock!=='function')throw Error('Playback clock unavailable');
     transport={...out,controller,rendering:false,last:-1};playPending=false;pendingController=null;playBtn.textContent='Pause sequence';
     say(startPlayback?'Preview synchronized to media clock. Slow decoding may skip frames.':'Silent preview; audio clock unavailable.');
     const step=()=>{
       const tr=transport;if(!tr||disposed)return;
       try{
         const now=Math.round(tr.clock());if(!Number.isFinite(now))throw Error('Invalid playback clock');
         playhead=Math.max(0,Math.min(sequenceDuration(doc),now));scrub.value=String(playhead);time.textContent=(playhead/TIMEBASE).toFixed(3)+' s';drawWave();
         if(playhead>=sequenceDuration(doc)){stopPlayback();preview();say('Playback finished.');return;}
         const frameIndex=Math.floor(playhead/TIMEBASE*doc.fps.num/doc.fps.den);
         if(!tr.rendering&&frameIndex!==tr.last){tr.last=frameIndex;tr.rendering=true;const tick=frameTick(frameIndex,doc.fps);
           Promise.resolve(getFrame?.(doc,tick,{signal:controller.signal,quality:'preview',preferProxy:true})).then(frame=>{
             if(!frame||transport!==tr||controller.signal.aborted)return;
             // A frame that arrived far behind the common clock is not displayed.
             const lag=tr.clock()-tick,period=TIMEBASE*doc.fps.den/doc.fps.num;if(lag>period*2)return;
             canvas.width=frame.width;canvas.height=frame.height;canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(frame.rgba),frame.width,frame.height),0,0);
           }).catch(e=>{if(transport===tr){stopPlayback();say(e.message,true);}}).finally(()=>tr.rendering=false);
         }
         raf=requestAnimationFrame(step);
       }catch(e){stopPlayback();say(e.message,true);}
     };raf=requestAnimationFrame(step);
   }catch(e){if(generation===playGeneration){stopPlayback();say(e.message,true);}}
 }
 scrub.oninput=()=>setTick(Number(scrub.value));
 const visibility=()=>{if(document.hidden)stopPlayback();};document.addEventListener('visibilitychange',visibility);
 function onAdd(a){a=a?.asset??a;if(!a?.id)throw Error('Import did not return media metadata');mutate(d=>{if(!d.assets.some(x=>x.id===a.id))d.assets.push(a);});say('Media added. Choose Add to timeline.');}
 file.onchange=()=>run(async()=>{const picked=file.files[0];file.value='';if(picked&&importMedia)onAdd(await importMedia(picked));});
 relinkFile.onchange=()=>run(async()=>{const picked=relinkFile.files[0];relinkFile.value='';if(picked&&relinkMedia){await relink(relinkTarget,picked);}});
 async function relink(target,file){
 const result=await relinkMedia(target,file),a=result?.asset??result;
 if(a?.id){if(a.id!==target.id||a.hash!==target.hash||a.duration!==target.duration||a.kind!==target.kind)throw Error('Relink must match exact original source');mutate(d=>{const i=d.assets.findIndex(x=>x.id===target.id);d.assets[i]={...d.assets[i],...a};});}
 say('Source relinked.');preview();
 }
 function appendAsset(a){mutate(d=>{const kind=a.kind==='audio'?'audio':'video';let t=d.tracks.find(t=>t.id===selected?.trackId&&t.kind===kind)??d.tracks.find(t=>t.kind===kind);
 if(!t){t={id:updateId(),kind,name:kind==='video'?'Video':'Audio',clips:[]};d.tracks.push(t);}
 const start=Math.max(0,...t.clips.map(c=>c.start+c.duration)),c={id:updateId(),assetId:a.id,start,duration:a.duration,sourceIn:0};t.clips.push(c);selected={trackId:t.id,clipId:c.id};});}
 const undo=btn('Undo',()=>{if(history.length){future.push(doc);commit(history.pop(),{record:false});say('Undo');}}),redo=btn('Redo',()=>{if(future.length){history.push(doc);commit(future.pop(),{record:false});say('Redo');}});
 function addTrack(kind){mutate(d=>d.tracks.push({id:updateId(),name:kind==='video'?'Video layer':'Audio track',kind,clips:[]}));}
 const zoomRange=h('input',{type:'range',min:20,max:300,value:zoom,'aria-label':'Timeline zoom'});zoomRange.oninput=()=>{zoom=Number(zoomRange.value);renderLanes();};
 const snap=h('input',{type:'checkbox',checked:true,'aria-label':'Snap to frames'});
 function renderAssets(){assets.replaceChildren(...doc.assets.map(a=>row(h('span',{text:a.name+' · '+a.kind+' · '+(a.duration/TIMEBASE).toFixed(2)+' s'+(a.proxy?' · Proxy ready (preview only)':'')}),btn('Add '+a.name+' to timeline',()=>run(()=>appendAsset(a))),...(relinkMedia?[btn('Relink '+a.name,()=>{relinkTarget=a;relinkFile.click();}),...(globalThis.NativeBridge?.chooseProductionMedia?[btn('Relink Android '+a.name,()=>run(()=>relink(a,undefined)))]:[])]:[]),...(!doc.tracks.some(t=>t.clips.some(c=>c.assetId===a.id))?[btn('Remove '+a.name+' from project',()=>run(()=>{if(!window.confirm('Remove this unused media reference from this project only? Stored source bytes and other projects are not deleted.'))return;mutate(d=>{d.assets=d.assets.filter(x=>x.id!==a.id);});say('Unused project reference removed; stored source preserved.');}))]:[]),...(generateProxy&&a.kind==='video'?[btn('Generate proxy '+a.name,()=>run(async()=>{say('Generating verified preview proxy…');const raw=await generateProxy(a,{onProgress:p=>say('Generating proxy '+Math.round((typeof p==='number'?p:p?.fraction??0)*100)+'%')}),proxy=raw?.proxy??raw;const updated=verifyProxy(a,proxy);mutate(d=>{d.assets[d.assets.findIndex(x=>x.id===a.id)]=updated;});say('Proxy generated; original media identity preserved.');}))]:[]))));}
 function renderLanes(){lanes.replaceChildren();const px=t=>t/TIMEBASE*zoom,maxW=Math.max(lanes.clientWidth||300,px(sequenceDuration(doc))+70);
 for(const t of doc.tracks){const track=h('div',{class:'media-track'}),strip=h('div',{class:'media-strip'});strip.style.width=maxW+'px';
 strip.onclick=e=>{if(e.target!==strip)return;const rect=strip.getBoundingClientRect();let tick=(e.clientX-rect.left)/zoom*TIMEBASE;if(snap.checked)tick=frameTick(Math.round(tick/TIMEBASE*doc.fps.num/doc.fps.den),doc.fps);setTick(tick);};
 for(const c of t.clips){const a=doc.assets.find(a=>a.id===c.assetId),b=btn(a.name,()=>{selected={trackId:t.id,clipId:c.id};setTick(c.start);renderLanes();renderInspector();renderAudio();});b.className='media-clip';b.setAttribute('aria-label','Select clip '+a.name);b.setAttribute('aria-pressed',String(selected?.clipId===c.id));b.style.left=px(c.start)+'px';b.style.width=Math.max(44,px(c.duration))+'px';strip.append(b);}
 track.append(row(h('strong',{text:t.name}),btn(t.enabled?'Disable track':'Enable track',()=>mutate(d=>{d.tracks.find(x=>x.id===t.id).enabled=!t.enabled})),btn(t.mute?'Unmute':'Mute',()=>mutate(d=>{d.tracks.find(x=>x.id===t.id).mute=!t.mute})),btn(t.solo?'Unsolo':'Solo',()=>mutate(d=>{d.tracks.find(x=>x.id===t.id).solo=!t.solo}))),strip);lanes.append(track);}
 }
 function renderInspector(){inspector.replaceChildren();const a=active();if(!a){inspector.append(h('p',{text:'Select a clip to edit.'}));return;}
 const {c,t}=a,asset=doc.assets.find(a=>a.id===c.assetId),start=field('Clip start seconds',c.start/TIMEBASE),duration=field('Clip duration seconds',c.duration/TIMEBASE),source=field('Source in seconds',c.sourceIn/TIMEBASE),delta=field('Edit delta seconds',.25),speed=field('Playback speed',c.rate.num/c.rate.den),opacity=field('Opacity',c.opacity),gain=field('Clip gain',c.gain),pan=field('Clip pan',c.pan),rev=h('input',{type:'checkbox',checked:c.reverse,'aria-label':'Reverse clip'}),transition=select('Transition',[['none','None'],['fade','Fade in'],['wipe','Wipe in']]),transitionDuration=field('Transition seconds',c.transition.duration/TIMEBASE);
 transition.value=c.transition.kind;const fit=select('Aspect fit',[['fit','Fit / letterbox'],['cover','Cover / crop']]);fit.value=c.fit??'fit';
 const x=field('Position X',c.transform.x),y=field('Position Y',c.transform.y),scale=field('Scale',c.transform.scale),rotation=field('Rotation',c.transform.rotation),brightness=field('Brightness',c.color.brightness),contrast=field('Contrast',c.color.contrast),saturation=field('Saturation',c.color.saturation),fadeIn=field('Audio fade in seconds',c.fadeIn/TIMEBASE),fadeOut=field('Audio fade out seconds',c.fadeOut/TIMEBASE);
 const ticks=e=>Math.round(e.valueAsNumber*TIMEBASE),props=()=>({opacity:opacity.valueAsNumber,gain:gain.valueAsNumber,pan:pan.valueAsNumber,transform:{x:x.valueAsNumber,y:y.valueAsNumber,scale:scale.valueAsNumber,rotation:rotation.valueAsNumber},color:{brightness:brightness.valueAsNumber,contrast:contrast.valueAsNumber,saturation:saturation.valueAsNumber}});
 const edit=(op,args={})=>run(()=>{commit(editSequence(doc,op,{trackId:t.id,clipId:c.id,...args}));say(op+' applied.');});
 inspector.append(h('h4',{text:asset.name}),row(wrap('Start',start),wrap('Duration',duration),wrap('Source in',source)),btn('Apply clip timing',()=>run(()=>mutate(d=>{const p=d.tracks.find(x=>x.id===t.id).clips.find(x=>x.id===c.id);Object.assign(p,{start:ticks(start),duration:ticks(duration),sourceIn:ticks(source)});}))),
 row(btn('Split at playhead',()=>edit('split',{tick:playhead,newId:updateId()})),wrap('Delta',delta),...['ripple','roll','slip','slide'].map(op=>btn(op[0].toUpperCase()+op.slice(1),()=>edit(op,{delta:ticks(delta)}))),btn('Delete clip',()=>edit('delete'))),
 row(wrap('Speed',speed),wrap('Reverse',rev),wrap('Opacity',opacity),wrap('Gain',gain),wrap('Pan',pan),wrap('Fade in',fadeIn),wrap('Fade out',fadeOut)),row(wrap('Transition',transition),wrap('Duration',transitionDuration),wrap('Aspect',fit)),
 row(wrap('X',x),wrap('Y',y),wrap('Scale',scale),wrap('Rotation',rotation)),row(wrap('Brightness',brightness),wrap('Contrast',contrast),wrap('Saturation',saturation)),
 row(btn('Apply effects',()=>run(()=>mutate(d=>{const p=d.tracks.find(x=>x.id===t.id).clips.find(x=>x.id===c.id);Object.assign(p,props(),{rate:{num:Math.round(speed.valueAsNumber*1000),den:1000},reverse:rev.checked,fit:fit.value,fadeIn:ticks(fadeIn),fadeOut:ticks(fadeOut),transition:{kind:transition.value,duration:ticks(transitionDuration)}});}))),btn('Add key at playhead',()=>run(()=>mutate(d=>{const p=d.tracks.find(x=>x.id===t.id).clips.find(x=>x.id===c.id),at=playhead-p.start;if(at<0||at>p.duration)throw Error('Playhead outside selected clip');const v=props();delete v.pan;p.keyframes=p.keyframes.filter(k=>k.tick!==at).concat({tick:at,...v}).sort((a,b)=>a.tick-b.tick);})))));
 if(t.kind==='video')inspector.append(maskPanel(c));
 if(audioWaveform&&asset.kind==='audio')inspector.append(btn('Show audio waveform',()=>run(async()=>{const values=await audioWaveform(asset);if(!values?.length)throw Error('No waveform available');wave.hidden=false;waveCache={values:Array.from(values).slice(0,8192),clipId:c.id,sourceDuration:asset.duration};drawWave();})));
 }
 function drawWave(){
  if(!waveCache||wave.hidden)return;
  const clip=doc.tracks.flatMap(t=>t.clips).find(c=>c.id===waveCache.clipId);if(!clip){wave.hidden=true;waveCache=null;return;}
  const values=waveCache.values,ctx=wave.getContext('2d');ctx.clearRect(0,0,wave.width,wave.height);ctx.strokeStyle='#80f3cf';ctx.beginPath();
  for(let i=0;i<wave.width;i++){const v=values[Math.floor(i/wave.width*values.length)],low=Array.isArray(v)?v[0]:-Math.abs(v),high=Array.isArray(v)?v[1]:Math.abs(v);ctx.moveTo(i,wave.height/2-low*wave.height/2);ctx.lineTo(i,wave.height/2-high*wave.height/2);}ctx.stroke();
  if(playhead>=clip.start&&playhead<=clip.start+clip.duration){let source=clip.sourceIn+(playhead-clip.start)*clip.rate.num/clip.rate.den;if(clip.reverse)source=clip.sourceIn+(clip.duration-(playhead-clip.start))*clip.rate.num/clip.rate.den;const x=Math.max(0,Math.min(wave.width-1,source/waveCache.sourceDuration*wave.width));ctx.strokeStyle='#ffce82';ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,wave.height);ctx.stroke();}
 }
 function render(){undo.disabled=!history.length;redo.disabled=!future.length;scrub.max=String(Math.max(1,sequenceDuration(doc)));setTick(playhead);renderAssets();renderLanes();renderInspector();renderAudio();}
 const audioPanel=h('section',{'aria-label':'Advanced audio mixer'});
 function renderAudio(){
   audioPanel.replaceChildren();if(!getAudioSettings||!setAudioSettings)return;
   const settings=structuredClone(getAudioSettings()??{}),selection=active(),track=selection?.t,master=field('Master audio gain',settings.masterGain??1),busId=field('');busId.type='text';busId.setAttribute('aria-label','New audio bus name');busId.value='';
   const apply=(next)=>run(()=>{applyMediaMixSettings(doc,next);setAudioSettings(next);renderAudio();say('Audio settings applied.');});
   const update=fn=>{const next=structuredClone(getAudioSettings()??{});fn(next);apply(next);};
   audioPanel.append(h('h4',{text:'Advanced audio mixer'}),row(wrap('Master gain',master),btn('Set master gain',()=>update(s=>s.masterGain=master.valueAsNumber))),row(wrap('Bus name',busId),btn('Add audio bus',()=>update(s=>{s.audioBuses??=[];s.audioBuses.push({id:busId.value.trim(),gain:1,effects:[]})}))));
   if(!track){audioPanel.append(h('p',{text:'Select a clip to configure its track routing and effects.'}));return;}
   const tr=settings.tracks?.[track.id]??{},bus=select('Track audio bus',[['master','Master'],...(settings.audioBuses??[]).map(b=>[b.id,b.id])]);bus.value=tr.bus??'master';
   const fx=select('Audio DSP effect',['none','lowpass','highpass','eq','compressor','limiter','delay','reverb'].map(x=>[x,x])),frequency=field('DSP frequency Hz',1000,1),mix=field('DSP wet mix',1),gainDb=field('DSP EQ gain dB',0),threshold=field('DSP threshold dB',-18),ratio=field('DSP compression ratio',4),delay=field('DSP delay seconds',.2),feedback=field('DSP feedback',.35),decay=field('DSP reverb decay',.5);
   function changeTrack(fn){update(s=>{s.tracks??={};s.tracks[track.id]??={};fn(s.tracks[track.id],s);});}
   audioPanel.append(row(wrap('Routing',bus),btn('Route track',()=>changeTrack(s=>s.bus=bus.value))),row(wrap('Effect',fx),wrap('Frequency',frequency),wrap('Mix',mix),wrap('EQ dB',gainDb),wrap('Threshold',threshold),wrap('Ratio',ratio),wrap('Delay',delay),wrap('Feedback',feedback),wrap('Decay',decay),btn('Add DSP effect',()=>changeTrack(s=>{if(fx.value==='none')throw Error('Select an effect');s.effects??=[];s.effects.push({type:fx.value,frequency:frequency.valueAsNumber,mix:mix.valueAsNumber,gainDb:gainDb.valueAsNumber,thresholdDb:threshold.valueAsNumber,ratio:ratio.valueAsNumber,time:delay.valueAsNumber,feedback:feedback.valueAsNumber,decay:decay.valueAsNumber});}))));
   for(const [i,e] of (tr.effects??[]).entries())audioPanel.append(row(h('span',{text:e.type}),btn('Remove '+e.type,()=>changeTrack(s=>s.effects.splice(i,1)))));
   const gt=field('Automation gain',1),pt=field('Automation pan',0);
   audioPanel.append(row(wrap('Gain key',gt),btn('Add track gain key',()=>changeTrack(s=>{s.automation??={};s.automation.gain=(s.automation.gain??[]).filter(k=>k.tick!==playhead).concat({tick:playhead,value:gt.valueAsNumber}).sort((a,b)=>a.tick-b.tick);})),wrap('Pan key',pt),btn('Add track pan key',()=>changeTrack(s=>{s.automation??={};s.automation.pan=(s.automation.pan??[]).filter(k=>k.tick!==playhead).concat({tick:playhead,value:pt.valueAsNumber}).sort((a,b)=>a.tick-b.tick);})),btn('Clear track automation',()=>changeTrack(s=>delete s.automation))));
   const xx=field('Source spatial X',tr.spatial?.position?.[0]??0),yy=field('Source spatial Y',tr.spatial?.position?.[1]??0),zz=field('Source spatial Z',tr.spatial?.position?.[2]??0),model=select('Attenuation model',[['inverse','Inverse'],['linear','Linear'],['exponential','Exponential']]),ref=field('Spatial reference distance',tr.spatial?.ref??1),max=field('Spatial max distance',tr.spatial?.max??50),rolloff=field('Spatial rolloff',tr.spatial?.rolloff??1);model.value=tr.spatial?.model??'inverse';
   audioPanel.append(row(wrap('Source X',xx),wrap('Y',yy),wrap('Z',zz),wrap('Model',model),wrap('Ref',ref),wrap('Max',max),wrap('Rolloff',rolloff),btn('Set spatial source',()=>changeTrack(s=>s.spatial={object:track.id,position:[xx.valueAsNumber,yy.valueAsNumber,zz.valueAsNumber],model:model.value,ref:ref.valueAsNumber,max:max.valueAsNumber,rolloff:rolloff.valueAsNumber})),btn('Disable spatial source',()=>changeTrack(s=>delete s.spatial))));
 }
 const dimensions=select('Frame dimensions',[['1280x720','720p (1280×720)'],['1920x1080','1080p (1920×1080)'],['custom','Custom dimensions']]),widthField=field('Frame width',doc.width,1),heightField=field('Frame height',doc.height,1),fpsPick=select('Frame rate',[['24/1','24 fps'],['25/1','25 fps'],['30/1','30 fps'],['30000/1001','29.97 fps'],['24000/1001','23.976 fps'],['60/1','60 fps'],['custom','Custom rational']]),fpsNum=field('Frame rate numerator',doc.fps.num,1),fpsDen=field('Frame rate denominator',doc.fps.den,1);
 function syncFormat(){const dim=doc.width+'x'+doc.height;dimensions.value=[...dimensions.options].some(x=>x.value===dim)?dim:'custom';widthField.value=String(doc.width);heightField.value=String(doc.height);const rate=doc.fps.num+'/'+doc.fps.den;fpsPick.value=[...fpsPick.options].some(x=>x.value===rate)?rate:'custom';fpsNum.value=String(doc.fps.num);fpsDen.value=String(doc.fps.den);}
 dimensions.onchange=()=>{if(dimensions.value!=='custom'){[widthField.value,heightField.value]=dimensions.value.split('x');}};
 fpsPick.onchange=()=>{if(fpsPick.value!=='custom'){[fpsNum.value,fpsDen.value]=fpsPick.value.split('/');}};
 const applyFormat=btn('Apply frame format',()=>run(()=>mutate(d=>{d.width=widthField.valueAsNumber;d.height=heightField.valueAsNumber;d.fps={num:fpsNum.valueAsNumber,den:fpsDen.valueAsNumber};})));
 const storagePanel=h('section',{'aria-label':'Media storage'}),storageStatus=h('p',{text:'Storage usage not loaded.'}),quota=field('Media storage quota MiB',128,1);
 async function refreshStorage(){const r=await usage();storageStatus.textContent=Math.round((r.bytes??r.usedBytes??0)/1048576*100)/100+' MiB used / '+Math.round((r.quotaBytes??0)/1048576*100)/100+' MiB budget';if(r.quotaBytes!==undefined)quota.value=String(r.quotaBytes/1048576);}
 if(usage||setQuota){
  storagePanel.append(h('h4',{text:'Media storage'}),storageStatus);
  if(usage)storagePanel.append(btn('Refresh media storage',()=>run(refreshStorage)));
  if(setQuota)storagePanel.append(row(wrap('Quota MiB',quota),btn('Apply media quota',()=>run(async()=>{await setQuota(Math.round(quota.valueAsNumber*1048576));say('Storage quota updated. Existing source bytes preserved.');if(usage)await refreshStorage();}))));
  storagePanel.append(h('p',{text:'Removing unused sources only removes current project references. Unique stored sources are never automatically deleted.'}));
 }
 const sampleRate=select('Audio sample rate',[['44100','44.1 kHz'],['48000','48 kHz'],['32000','32 kHz']]),channels=select('Audio channel count',[['1','Mono'],['2','Stereo']]),audioBitrate=field('Audio bitrate kbps',128,16);
 sampleRate.value='48000';channels.value='2';
 const audioOptions=()=>({sampleRate:Number(sampleRate.value),rate:Number(sampleRate.value),channels:Number(channels.value),audioBitrate:Math.round(audioBitrate.valueAsNumber*1000)});
 const rangeStart=field('Audio cut start seconds',0,.01),rangeEnd=field('Audio cut end seconds',1,.01);
 const cutOptions=()=>{const start=Math.round(rangeStart.valueAsNumber*TIMEBASE),end=Math.round(rangeEnd.valueAsNumber*TIMEBASE);if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>sequenceDuration(doc))throw Error('Invalid audio export range');return{...audioOptions(),startTick:start,endTick:end};}
 const fmt=select('Export format',[['mp4','MP4/H.264'],['webm','WebM']]),quality=field('Video bitrate Mbps',5,.5);const exportBtn=btn('Export video',()=>run(async()=>{exportBtn.disabled=true;try{say('Encoding original media…');await exportMedia(doc,{format:fmt.value,bitrate:Math.round(quality.valueAsNumber*1e6),quality:'final',preferProxy:false,...audioOptions()});say('Video exported.');}finally{exportBtn.disabled=false;}}));
 panel.append(row(btn('Import media',()=>file.click()),...(globalThis.NativeBridge?.chooseProductionMedia&&importMedia?[btn('Import from Android',()=>run(async()=>onAdd(await importMedia())) )]:[]),...(addRender?[btn('Add scene render',()=>run(async()=>{const a=await addRender(doc);if(a?.version===1)commit(a);else onAdd(a);}))]:[]),btn('Add video track',()=>addTrack('video')),btn('Add audio track',()=>addTrack('audio')),undo,redo),file,relinkFile,assets,canvas,row(playBtn,time,scrub,wrap('Snap',snap),wrap('Zoom',zoomRange)),lanes,inspector,audioPanel,wave,storagePanel,row(wrap('Dimensions',dimensions),wrap('Width',widthField),wrap('Height',heightField),wrap('FPS',fpsPick),wrap('FPS numerator',fpsNum),wrap('FPS denominator',fpsDen),applyFormat),row(...(previewAudio?[btn('Preview audio',()=>run(()=>previewAudio(doc,playhead)))]:[]),...(exportAudio?[btn('Export audio WAV',()=>run(()=>exportAudio(doc,audioOptions()))),row(wrap('Cut start',rangeStart),wrap('Cut end',rangeEnd),btn('Export audio cut WAV',()=>run(()=>exportAudio(doc,cutOptions()))))]:[]),...(exportAudioStems?[btn('Export WAV stems',()=>run(()=>exportAudioStems(doc,audioOptions())))]:[]),wrap('Audio rate',sampleRate),wrap('Channels',channels),wrap('Audio kbps',audioBitrate),fmt,wrap('Mbps',quality),...(exportMedia?[exportBtn]:[]),...(cancelExport?[btn('Cancel export',()=>{cancelExport();say('Cancellation requested.');})]:[])),status);parent.append(panel);syncFormat();render();
 return{refresh(){doc=normalizeSequence(getSequence?.()??doc);render();},dispose(){stopPlayback();disposed=true;tracking?.abort();document.removeEventListener('visibilitychange',visibility);previewJob?.abort();panel.remove();}};
}
