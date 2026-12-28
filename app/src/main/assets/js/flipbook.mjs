import * as T from '../vendor/three/build/three.module.js';
import {ready} from './library.mjs';
import {placeBeside} from './starter-models.mjs';
import {encodeGif} from './gif.mjs';
import {encodeMedia,probeMediaCodecs} from './media-codecs.mjs';
import {AUDIO_PRESETS} from './vfx-audio-library.mjs';
import {toWav} from './audio-core.mjs';
import {FLIP_LIMITS,PAGES,SOUND,between,camera,drawingMesh,editLayer,editTrack,erase,frameOf,isEmpty,limit,loudness,mixer,newFlipbook,normalizeFlipbook,paintStrokes,showKeys,straight,taper,ticksTo,timeline,trackOf} from './flipbook-core.mjs';

let book=newFlipbook(),undo=[],redo=[],changed=()=>{},mcp=null;
export const flipbookData=()=>isEmpty(book)?undefined:book;
/** The open book, also while it is still empty and so not saved. */
export const flipbookState=()=>book;
export function loadFlipbook(input) { book=input?normalizeFlipbook(input):newFlipbook(); undo=[]; redo=[]; changed(true); }
/** sculta_flipbook_get, _edit, _render and _to_scene. */
export const runFlipbookTool=(name,args)=>{ if(!mcp) throw Error('The flipbook is not ready.'); return mcp(name,args); };

const TOOLS=[['pen','Pen'],['fill','Fill shape'],['line','Line'],['box','Box'],['round','Circle'],['rubber','Eraser'],['move','Move'],['turn','Turn view']];
const COLORS=['#222222','#ffffff','#e5383b','#ff8c1a','#ffd23f','#3fa34d','#2f80ed','#8e44ad','#f4b6a0','#7a4b2a'];
const PANEL=`
<header><button data-do="close" aria-label="Close flipbook">Close</button><button data-do="undo" aria-label="Undo">↶</button><button data-do="redo" aria-label="Redo">↷</button><span id="flip-count" role="status"></span><button data-do="play" id="flip-play">▶ Play</button></header>
<div id="flip-stage"><canvas id="flip-page" role="img" aria-label="Drawing page"></canvas></div>
<p id="flip-status" role="status"></p>
<div class="flip-row" id="flip-tools" role="group" aria-label="Drawing tools"></div>
<div class="flip-row" id="flip-colors" role="group" aria-label="Colors"><input id="flip-color" type="color" value="#222222" aria-label="Any color"></div>
<div class="flip-row"><label>Size <input id="flip-width" type="range" min="2" max="80" value="12" aria-label="Brush size"></label><label>Layer <select id="flip-layer"></select></label></div>
<div class="flip-row" id="flip-frames" role="group" aria-label="Frames"></div>
<div class="flip-row" id="flip-seek-row"><label>Frame <input id="flip-seek" type="range" min="1" value="1" aria-label="Go to frame"></label></div>
<div class="flip-row"><button data-do="add">+ Frame</button><button data-do="copy">Copy frame</button><button data-do="remove">Delete</button><button data-do="left">◀ Earlier</button><button data-do="right">Later ▶</button></div>
<details><summary>More</summary><div class="flip-grid">
<label>Sound on this frame<select id="flip-sound"><option value="">None</option></select></label>
<label><input id="flip-taper" type="checkbox"> Thin line ends, like ink</label>
<label>Hold this frame<input id="flip-hold" type="number" min="1" max="60"></label>
<label>Frames per second<input id="flip-fps" type="number" min="1" max="30"></label>
<label><input id="flip-onion" type="checkbox" checked> See the frames before and after</label>
<label><input id="flip-trace" type="checkbox"> Trace over the 3D scene</label>
<label>Page<select id="flip-paper-shape"><option value="wide">Wide 16:9</option><option value="square">Square</option><option value="tall">Tall 9:16</option></select></label>
<label>Paper color<input id="flip-paper" type="color"></label>
<label>In-betweens to the next frame<input id="flip-between" type="number" min="1" max="24" value="3"></label><button data-do="between">Draw in-betweens for me</button>
<label>Turn, degrees<input id="flip-turn" type="range" min="-180" max="180" value="0"></label>
<label>Draw nearer or farther<input id="flip-depth" type="range" min="-100" max="100" value="0"></label>
<button data-do="front">Back to flat view</button><label><input id="flip-spin" type="checkbox"> Spin once in Play and exports</label>
<button data-do="gif">Save GIF</button><button data-do="video">Save video</button><button data-do="scene">Put in the 3D scene</button><button data-do="clear">Clear all frames</button>
</div></details>
<details id="flip-layers"><summary>Layers</summary><div class="flip-grid">
<label>Name of this layer<input id="flip-layer-name" type="text" maxlength="40"></label>
<label><input id="flip-layer-shown" type="checkbox" checked> Show this layer</label>
<button data-do="layerAdd">Add a layer in front</button><button data-do="layerBack">Move layer back</button><button data-do="layerFront">Move layer to the front by one</button><button data-do="layerRemove">Delete layer and its drawing</button>
</div></details>
<details id="flip-sounds"><summary>Sounds</summary><div class="flip-grid">
<label>Level of the frame sounds<input id="flip-cue" type="range" min="0" max="200" value="100"></label>
<label>Kind<select id="flip-kind"><option value="dialogue">Dialogue</option><option value="effects">Effects</option><option value="ambience" selected>Music or ambience</option></select></label>
<label>Add a sound file, up to 10 minutes<input id="flip-music" type="file" accept="audio/*"></label>
<div id="flip-track-box" class="flip-grid" hidden>
<label>Sound<select id="flip-track"></select></label>
<canvas id="flip-wave" height="72" role="img" aria-label="Sound under the frames. Drag to move the sound."></canvas>
<button data-do="here">Start at this frame</button>
<label>Starts at second<input id="flip-start" type="number" min="0" step="0.01"></label>
<label>Begin at second of the file<input id="flip-from" type="number" min="0" step="0.01"></label>
<label>End at second of the file<input id="flip-to" type="number" min="0" step="0.01"></label>
<label>Level<input id="flip-gain" type="range" min="0" max="200" value="100"></label>
<label><input id="flip-mute" type="checkbox"> Mute this sound</label>
<button data-do="quiet">Remove this sound</button>
</div></div></details>`;

export function bindFlipbook({view,busy,checkpoint,refresh,save,render}) {
  const dialog=document.createElement('dialog'); dialog.id='flipbook'; dialog.setAttribute('aria-label','Flipbook'); dialog.innerHTML=PANEL; document.body.append(dialog);
  const el=id=>dialog.querySelector('#flip-'+id),page=el('page'),ctx=page.getContext('2d');
  let at=0,tool='pen',turn=0,tilt=0,live=null,player=0,working=false,still=null,stillFor=0,layer='middle',track='';
  const say=text=>{ el('status').textContent=text; },now=()=>book.frames[at],look=()=>camera(turn,tilt),wide=()=>PAGES[book.page];

  function set(next) { next=limit(next); undo.push(book); if(undo.length>80) undo.shift(); redo=[]; book=next; at=Math.min(at,book.frames.length-1); checkpoint(); draw(); }
  const setFrame=(frame,i=at)=>set({...book,frames:book.frames.map((f,k)=>k===i?frame:f)});
  const insert=(i,frames)=>({...book,frames:[...book.frames.slice(0,i),...frames,...book.frames.slice(i)]});
  function step(from,to) { if(!from.length) return; stop(); to.push(book); book=from.pop(); at=Math.min(at,book.frames.length-1); checkpoint(); draw(); }

  function paint(target,width,height,index,{angle=0,extra=[],guides=false,strokes=book.frames[index].strokes}={}) {
    target.globalAlpha=1; target.fillStyle=book.paper; target.fillRect(0,0,width,height);
    const cam=angle?camera(turn+angle,tilt):look();
    if(guides) {
      if(still&&el('trace').checked) { const k=Math.min(width/still.width,height/still.height); target.globalAlpha=.55; target.drawImage(still,(width-still.width*k)/2,(height-still.height*k)/2,still.width*k,still.height*k); target.globalAlpha=1; }
      if(el('onion').checked) for(const [i,tint] of [[index-1,'#e5383b'],[index+1,'#2a9d8f']]) if(book.frames[i]) paintStrokes(target,book.frames[i].strokes,{width,height,view:cam,tint,alpha:.25,layers:book.layers});
    }
    paintStrokes(target,extra.length?[...strokes,...extra]:strokes,{width,height,view:cam,layers:book.layers});
  }
  // Only the frames near the visible part of the strip have a button, so thousands of frames stay fast.
  const buttons=new Map(),thumbs=new WeakMap(),pads=[document.createElement('i'),document.createElement('i')]; el('frames').append(...pads);
  function strip(follow=true) {
    const box=el('frames'),thumb=Math.round(48*wide()),width=Math.max(60,thumb+10),step=width+6,n=book.frames.length;let left=box.scrollLeft;
    if(follow&&!live) { if(at*step<left) left=at*step; else if((at+1)*step>left+box.clientWidth) left=(at+1)*step-box.clientWidth; }
    const first=Math.max(0,Math.floor(left/step/10)*10-10),last=Math.min(n,first+50);
    for(const [i,b] of buttons) if(i<first||i>=last) { b.remove(); buttons.delete(i); }
    pads[0].style.cssText=`flex:none;width:${first*step}px;margin-right:-6px`; pads[1].style.cssText=`flex:none;width:${(n-last)*step}px;margin-left:-6px`;
    let next=pads[1];
    for(let i=last-1;i>=first;i--) {
      const f=book.frames[i];let b=buttons.get(i);
      if(!b) { b=document.createElement('button'); b.append(document.createElement('canvas'),document.createElement('span')); b.addEventListener('click',()=>{ stop(); at=i; draw(); }); buttons.set(i,b); box.insertBefore(b,next); }
      next=b; b.style.width=width+'px';
      b.setAttribute('aria-label','Frame '+(i+1)); b.setAttribute('aria-pressed',i===at); b.lastChild.textContent=(i+1)+(f.hold>1?' ×'+f.hold:'')+(f.sound?' ♪':'');
      const key=book.paper+book.page+turn+':'+tilt,old=thumbs.get(b); if(old?.f===f&&old.key===key&&old.layers===book.layers) continue;
      const c=b.firstChild; c.height=48; c.width=thumb; paint(c.getContext('2d'),thumb,48,i); thumbs.set(b,{f,key,layers:book.layers});
    }
    if(box.scrollLeft!==left) box.scrollLeft=left;
  }
  el('frames').addEventListener('scroll',()=>strip(false));
  function drawPage() {
    const box=el('stage'),k=Math.min(box.clientWidth/wide(),box.clientHeight),ratio=Math.min(2,devicePixelRatio||1),h=Math.max(2,Math.round(k*ratio)),w=Math.max(2,Math.round(k*wide()*ratio));
    if(page.width!==w||page.height!==h) { page.width=w; page.height=h; page.style.width=k*wide()+'px'; page.style.height=k+'px'; }
    paint(ctx,w,h,at,{guides:true,strokes:live?.strokes,extra:live?.stroke?[live.stroke]:[]});
  }
  function draw() {
    if(!dialog.open) return;
    if(!book.layers.some(l=>l.id===layer)) layer=book.layers[Math.min(1,book.layers.length-1)].id;
    if(!book.tracks.some(t=>t.id===track)) track=book.tracks[0]?.id??'';
    drawPage(); strip();
    const fill=(id,list,value)=>{ const key=JSON.stringify(list); if(el(id).dataset.key!==key) { el(id).dataset.key=key; el(id).replaceChildren(...list.map(([v,text])=>new Option(text,v))); } el(id).value=value; };
    fill('layer',book.layers.map(l=>[l.id,l.name+(l.hidden?' (hidden)':'')]),layer); fill('track',book.tracks.map(t=>[t.id,t.name+(t.mute?' (muted)':'')]),track);
    const place=book.layers.findIndex(l=>l.id===layer); el('layer-shown').checked=!book.layers[place].hidden;
    for(const [name,off] of [['layerBack',!place],['layerFront',place===book.layers.length-1],['layerRemove',book.layers.length===1],['layerAdd',book.layers.length>=FLIP_LIMITS.layers]]) dialog.querySelector(`[data-do=${name}]`).disabled=off;
    el('seek-row').hidden=book.frames.length<2; el('seek').max=book.frames.length; el('seek').value=at+1;
    el('count').textContent=`${at+1} / ${book.frames.length}`;
    const put=(id,value)=>{ if(document.activeElement!==el(id)) el(id).value=value; };
    put('hold',now().hold); put('sound',now().sound??''); put('fps',book.fps); put('paper-shape',book.page); put('paper',book.paper); put('layer-name',book.layers[place].name); put('cue',Math.round(book.cue*100));
    const t=sound(); el('track-box').hidden=!t; if(t) { put('start',+t.start.toFixed(2)); put('from',+t.from.toFixed(2)); put('to',+t.to.toFixed(2)); put('gain',Math.round(t.gain*100)); el('mute').checked=t.mute===true; wave(); }
    el('turn').value=turn;
    dialog.querySelector('[data-do=undo]').disabled=!undo.length; dialog.querySelector('[data-do=redo]').disabled=!redo.length;
    dialog.querySelector('[data-do=remove]').disabled=book.frames.length===1; dialog.querySelector('[data-do=left]').disabled=!at; dialog.querySelector('[data-do=right]').disabled=dialog.querySelector('[data-do=between]').disabled=at===book.frames.length-1;
    for(const b of el('tools').children) b.setAttribute('aria-pressed',b.dataset.tool===tool);
    for(const b of el('colors').querySelectorAll('button')) b.setAttribute('aria-pressed',b.dataset.color===el('color').value);
    if(el('trace').checked&&stillFor!==at+1) trace();
  }
  changed=fresh=>{ if(fresh) { at=0; still=null; stillFor=0; } stop(); draw(); };

  async function trace() {
    const v=view(),mine=stillFor=at+1; if(!v?.modelRoot||busy()) { still=null; return say('Build or open a model first, then trace it.'); }
    try {
      if(v.describeAnimation().canPlay) { v.stopAnimation(); v.seekAnimation(Math.min(timeline(book).indexOf(at)/book.fps,v.describeAnimation().duration??Infinity)); }
      const image=await createImageBitmap(new Blob([await render()],{type:'image/png'}));
      if(mine===stillFor) { still=image; drawPage(); }
    } catch(error) { still=null; say(error?.message||'Could not show the scene.'); }
  }

  // Sounds. Files are read once into 16-bit samples; what plays and what is exported comes from the same mixer, block by block.
  const read=new Map(),sound=()=>book.tracks.find(t=>t.id===track);
  async function samples(bytes) {
    const heard=await new OfflineAudioContext(1,1,SOUND.rate).decodeAudioData(bytes).catch(()=>{ throw Error('This phone cannot read that sound file. Try MP3 or WAV.'); });
    return {rate:heard.sampleRate,seconds:heard.duration,channels:Array.from({length:Math.min(2,heard.numberOfChannels)},(_,k)=>{ const x=heard.getChannelData(k),out=new Int16Array(x.length); for(let i=0;i<x.length;i++) out[i]=Math.round(Math.max(-1,Math.min(1,x[i]))*32767); return out; })};
  }
  const pcmOf=t=>read.get(t.data);
  async function sounds() { // the mixer of the whole film, or null when it is silent
    for(const data of read.keys()) if(!book.tracks.some(t=>t.data===data)) read.delete(data);
    for(const t of book.tracks) if(!t.mute&&!read.has(t.data)) { say(`Reading ${t.name}...`); read.set(t.data,await samples(Uint8Array.from(atob(t.data),c=>c.charCodeAt()).buffer)); say(''); }
    return mixer(book,pcmOf);
  }
  // The waveform shows up to 20 seconds of the film around this frame, with a line where the frame starts.
  const span=()=>{ const film=ticksTo(book)/book.fps,here=ticksTo(book,at)/book.fps,wide=Math.min(20,Math.max(film,1)); return {here,wide,left:Math.max(0,Math.min(here-wide/2,film-wide))}; };
  function wave(move=0) {
    const t=sound(),c=el('wave'),g=c.getContext('2d'),{here,wide,left}=span(); if(!c.clientWidth) return; c.width=c.clientWidth; const w=c.width,h=c.height,x=s=>(s-left)/wide*w,start=Math.max(0,t.start+move);
    g.fillStyle='#0f0e14'; g.fillRect(0,0,w,h); g.fillStyle='#3d3950'; let tick=0; for(const f of book.frames) { const at=x(tick/book.fps); if(at>w) break; if(at>=0) g.fillRect(at,0,1,h); tick+=f.hold; }
    g.fillStyle=t.mute?'#6b6690':'#9ad1ff'; const a=Math.max(0,x(start)),b=Math.min(w,x(start+t.to-t.from)),pcm=pcmOf(t);
    if(b>a) { if(pcm) loudness(pcm,t.from+(a/w*wide+left-start),t.from+(b/w*wide+left-start),Math.ceil(b-a)).forEach((v,i)=>{ const y=Math.max(1,Math.min(1,v*t.gain)*h*.9); g.fillRect(a+i,(h-y)/2,1,y); }); else g.fillRect(a,h/2-3,b-a,6); }
    g.fillStyle='#ff8c1a'; g.fillRect(x(here),0,2,h);
  }
  let speaker=null,run=0,playing=new Set();
  function stop() { run++; if(!player) return; cancelAnimationFrame(player); player=0; for(const node of playing) node.stop(); playing.clear(); el('play').textContent='▶ Play'; draw(); }
  async function play() {
    if(player) return stop();
    const mine=++run; player=-1; el('play').textContent='■ Stop';let mix=null;
    try { mix=await sounds(); } catch(error) { say(error.message); } if(mine!==run) return;
    if(mix) { speaker??=new AudioContext({sampleRate:SOUND.rate}); await Promise.race([speaker.resume(),new Promise(done=>setTimeout(done,500))]); if(mine!==run) return; if(speaker.state!=='running') mix=null; }
    // With sound, the pictures follow the clock of the speaker, so the two cannot drift apart.
    const ticks=timeline(book),from=at<book.frames.length-1?ticksTo(book,at):0,clock=()=>mix?speaker.currentTime:performance.now()/1000,rate=SOUND.rate,start=Math.ceil((clock()+(mix?.1:0))*rate)/rate,offset=Math.round(from/book.fps*rate);let sent=0;
    const feed=()=>{
      const now=Math.ceil((speaker.currentTime-start)*rate); if(sent<now) sent=now; // the app slept: go on where the film is now
      while(sent<now+1.5*rate) {
        const first=(offset+sent)%mix.length,n=Math.min(rate/2,mix.length-first),{left,right}=mix.block(first,n),buffer=speaker.createBuffer(2,n,rate),node=speaker.createBufferSource();
        buffer.copyToChannel(left,0); buffer.copyToChannel(right,1); node.buffer=buffer; node.connect(speaker.destination); node.onended=()=>playing.delete(node); playing.add(node); node.start(start+sent/rate); sent+=n;
      }
    };
    const tick=()=>{
      if(mix) feed();
      const n=from+Math.max(0,(clock()-start)*book.fps),i=Math.floor(n+1e-6)%ticks.length;
      paint(ctx,page.width,page.height,ticks[i],{angle:el('spin').checked?360*(n%ticks.length)/ticks.length:0});
      el('count').textContent=`${ticks[i]+1} / ${book.frames.length}`; player=requestAnimationFrame(tick);
    };
    player=requestAnimationFrame(tick);
  }

  // Drawing
  const where=e=>{ const r=page.getBoundingClientRect(); return [((e.clientX-r.left)/r.width-.5)*wide(),.5-(e.clientY-r.top)/r.height]; };
  const press=e=>e.pointerType==='pen'&&e.pressure>0?[Math.round((.15+.85*Math.min(1,e.pressure))*100)/100]:[],flat=new Set(['line','box','round']);
  const lay=([x,y])=>look().place(x,y,el('depth').valueAsNumber/100).map(n=>Math.round(n*1e4)/1e4),size=()=>el('width').valueAsNumber/1000;
  page.addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
  page.addEventListener('pointerdown',e=>{
    if(live) { if(e.pointerId!==live.id) { live=null; draw(); } return; } // a second finger cancels the stroke
    if(!e.isPrimary||working) return;
    if(book.layers.find(l=>l.id===layer).hidden&&!['rubber','turn'].includes(tool)) return say('This layer is hidden. Show it under Layers first.');
    stop(); page.setPointerCapture(e.pointerId); const p=where(e); live={id:e.pointerId,from:p,last:p,strokes:now().strokes,turn,tilt};
    if(tool==='pen'||tool==='fill'||flat.has(tool)) live.stroke={points:[[...lay(p),...(tool==='pen'?press(e):[])]],color:el('color').value,width:size(),layer,...(tool==='fill'?{fill:true}:{})};
    if(tool==='rubber') live.strokes=erase(live.strokes,p,size(),look().see);
    drawPage();
  });
  page.addEventListener('pointermove',e=>{
    if(!live||e.pointerId!==live.id) return;
    for(const event of e.getCoalescedEvents?.()??[e]) {
      const p=where(event),d=Math.hypot(p[0]-live.last[0],p[1]-live.last[1]);
      if(live.stroke&&flat.has(tool)) {
        const [a,b]=live.from,[x,y]=p; live.last=p;
        live.stroke.points=(tool==='line'?[[a,b],p]:tool==='box'?[[a,b],[x,b],p,[a,y],[a,b]]:Array.from({length:49},(_,i)=>[(a+x)/2+Math.cos(i*Math.PI/24)*(x-a)/2,(b+y)/2+Math.sin(i*Math.PI/24)*(y-b)/2])).map(lay);
      } else if(live.stroke) { if(d>.002) { live.stroke.points.push([...lay(p),...(live.stroke.points[0].length===4?press(event).concat(1).slice(0,1):[])]); live.last=p; } }
      else if(tool==='rubber') { const n=Math.max(1,Math.ceil(d/size())); for(let i=1;i<=n;i++) live.strokes=erase(live.strokes,live.last.map((x,k)=>x+(p[k]-x)*i/n),size(),look().see); live.last=p; }
      else live.last=p;
    }
    if(tool==='move') { const v=look().place(live.last[0]-live.from[0],live.last[1]-live.from[1]); live.strokes=now().strokes.map(s=>s.layer===layer?{...s,points:s.points.map(q=>q.map((x,k)=>Math.max(-20,Math.min(20,k===3?x:Math.round((x+v[k])*1e4)/1e4))))}:s); }
    if(tool==='turn') { turn=((live.turn-(live.last[0]-live.from[0])*180+540)%360+360)%360-180; tilt=Math.max(-89,Math.min(89,live.tilt-(live.last[1]-live.from[1])*180)); }
    drawPage();
  });
  const lift=e=>{
    if(!live||e.pointerId!==live.id) return;
    const {stroke,strokes}=live; live=null;
    try {
      if(e.type==='pointercancel') return draw();
      if(stroke) {
        let points=straight(stroke.points); if(stroke.fill&&points.length<3) { say('Draw around a shape to fill it.'); return draw(); }
        if(tool==='pen'&&el('taper').checked) points=taper(points);
        const parts=[]; for(let i=0;i===0||i<points.length-1;i+=FLIP_LIMITS.points-1) parts.push({...stroke,points:points.slice(i,i+FLIP_LIMITS.points)});
        setFrame({...now(),strokes:[...now().strokes,...(stroke.fill?parts.slice(0,1):parts)]}); say('');
      } else if(strokes!==now().strokes&&tool!=='turn') setFrame({...now(),strokes});
      else draw();
    } catch(error) { say(error.message); draw(); }
  };
  page.addEventListener('pointerup',lift); page.addEventListener('pointercancel',lift);

  // Exports and the 3D scene
  function canvasFor(long) {
    const even=x=>Math.max(2,Math.round(x/2)*2),w=wide()>=1?long:long*wide(),c=document.createElement('canvas'); c.width=even(w); c.height=even(w/wide()); return c;
  }
  function film(long) {
    if(isEmpty(book)) throw Error('Draw something first.');
    const ticks=timeline(book),c=canvasFor(long),g=c.getContext('2d',{willReadFrequently:true}),spin=el('spin').checked;
    return {c,g,count:ticks.length,show:i=>paint(g,c.width,c.height,ticks[i],{angle:spin?360*i/ticks.length:0})};
  }
  const jobs={
    async gif() {
      const f=film(480),bytes=await encodeGif({width:f.c.width,height:f.c.height,fps:book.fps,frameCount:f.count,frameAt:i=>{ f.show(i); return f.g.getImageData(0,0,f.c.width,f.c.height).data; },onProgress:p=>say(`Making the GIF: ${Math.round(p*100)}%`)});
      save('flipbook.gif','image/gif',bytes); say('GIF saved.');
    },
    async video() { // the bitrate keeps long films under the 25 MB that the phone can save
      const f=film(1280),seconds=f.count/book.fps,options={width:f.c.width,height:f.c.height,fps:book.fps,frameCount:f.count,videoBitrate:Math.round(Math.max(150000,Math.min(6e6,1.8e8/seconds-128000)))},track=await sounds(),find=async audio=>{ const can=await probeMediaCodecs({...options,audioChannels:2,audio}); return ['mp4','webm'].find(k=>can[k].supported); },loud=track&&await find(true),format=loud||await find(false);
      if(!format) throw Error('This phone cannot make video here. Save a GIF instead.');
      const out=await encodeMedia({...options,format,...(loud?{audio:track,audioChannels:2}:{}),frameAt:i=>{ f.show(i); return f.c; },onProgress:p=>say(`Making the video: ${Math.round(p.fraction*100)}%`)});
      save('flipbook.'+format,'video/'+format,new Uint8Array(await out.arrayBuffer())); say(track&&!loud?'Video saved, but this phone cannot add the sound.':'Video saved.');
    },
    async scene() { const r=toScene(); say(`${r.drawings} drawings are in the 3D scene. Close this and press Play in Animate.`); }
  };
  function toScene({size}={}) {
    const v=view(); ready(v); if(isEmpty(book)) throw Error('Draw something first.');
    if(!(size===undefined||size>0)) throw Error('Size must be more than zero.');
    const reach=new T.Box3().setFromObject(v.modelRoot),scale=size??(reach.isEmpty()?1:Math.max(...reach.getSize(new T.Vector3()).toArray())||1),seen=new Map(),total=timeline(book).length;let tick=0,triangles=0;
    for(const f of book.frames) { if(f.strokes.length) { const spans=seen.get(f.strokes)??[]; spans.push([tick,tick+f.hold]); seen.set(f.strokes,spans); } tick+=f.hold; }
    if(seen.size>FLIP_LIMITS.sceneDrawings) throw Error(`Put up to ${FLIP_LIMITS.sceneDrawings} different drawings in one scene. Save a video of a longer film.`);
    const box=new T.Box3(),material=new T.MeshStandardMaterial({name:'Flipbook',vertexColors:true,roughness:.9}),meshes=[];
    for(const strokes of seen.keys()) {
      const d=drawingMesh(strokes,scale,book.layers); if(!d.indices.length) continue; triangles+=d.indices.length/3;
      if(triangles>FLIP_LIMITS.sceneTriangles) throw Error('That is too much drawing for one scene. Use fewer frames or strokes.');
      const g=new T.BufferGeometry(); for(const [k,a] of [['position',d.positions],['normal',d.normals],['color',d.colors]]) g.setAttribute(k,new T.Float32BufferAttribute(a,3));
      g.setIndex(d.indices); g.computeBoundingBox(); box.union(g.boundingBox); const m=new T.Mesh(g,material.clone()); m.name='Drawing_'+(meshes.length+1)+'_'+m.uuid.slice(0,8); m.userData.spans=seen.get(strokes); meshes.push(m);
    }
    if(!meshes.length) throw Error('Draw something first.');
    // The whole film shares one spot, so place its full outline once.
    const middle=box.getCenter(new T.Vector3()),outline=new T.Mesh(new T.BufferGeometry().setFromPoints([box.min.clone().sub(middle),box.max.clone().sub(middle)]));
    outline.geometry.translate(0,middle.y-box.min.y,0); placeBeside(v,outline);
    const position=outline.position.clone().sub(new T.Vector3(middle.x,box.min.y,middle.z)).toArray(),tracks=[];
    for(const m of meshes) {
      const spans=m.userData.spans; delete m.userData.spans; m.position.fromArray(position);
      if(total>1) { const keyframes=showKeys(spans,total,book.fps,position); m.scale.setScalar(spans[0][0]?1e-5:1); tracks.push({objectId:v.animationObjectId(m,true),keyframes,step:true}); }
    }
    v.stopAnimation(); v.swapMeshes([],meshes,tracks); if(tracks.length) v.seekAnimation(0); v.fit(); refresh(); checkpoint();
    return {success:true,drawings:meshes.length,triangles,seconds:total/book.fps,names:meshes.map(m=>m.name)};
  }
  async function job(name) {
    if(working||busy()) return say('Wait for the current operation.');
    stop(); working=true; dialog.setAttribute('aria-busy','true');
    try { await jobs[name](); } catch(error) { say(error?.message||'That did not work.'); } finally { working=false; dialog.removeAttribute('aria-busy'); draw(); }
  }

  const swapWith=k=>{ const frames=[...book.frames]; [frames[at],frames[at+k]]=[frames[at+k],frames[at]]; const to=at+k; set({...book,frames}); at=to; draw(); };
  const acts={
    close:()=>dialog.close(),undo:()=>step(undo,redo),redo:()=>step(redo,undo),play,
    add:()=>{ set(insert(at+1,[{hold:1,strokes:[]}])); at++; draw(); },copy:()=>{ set(insert(at+1,[{...now(),sound:undefined}])); at++; draw(); },
    remove:()=>set({...book,frames:book.frames.filter((_,i)=>i!==at)}),left:()=>swapWith(-1),right:()=>swapWith(1),
    between:()=>{ const n=el('between').valueAsNumber; set(insert(at+1,between(now(),book.frames[at+1],n))); say(`${n} in-betweens added. Press Play.`); },
    front:()=>{ turn=tilt=0; el('depth').value=0; draw(); },clear:()=>{ set({...book,frames:[{hold:1,strokes:[]}]}); at=0; draw(); say('Cleared. Undo brings it back.'); },
    quiet:()=>{ set(editTrack(book,track,{remove:true})); say('The sound is removed. Undo brings it back.'); },here:()=>set(editTrack(book,track,{start:ticksTo(book,at)/book.fps})),
    layerAdd:()=>{ const next=editLayer(book); layer=next.layers.at(-1).id; set(next); },layerBack:()=>set(editLayer(book,layer,{place:book.layers.findIndex(l=>l.id===layer)})),layerFront:()=>set(editLayer(book,layer,{place:book.layers.findIndex(l=>l.id===layer)+2})),
    layerRemove:()=>{ set(editLayer(book,layer,{remove:true})); say('The layer is gone from every frame. Undo brings it back.'); },
    gif:()=>job('gif'),video:()=>job('video'),scene:()=>job('scene')
  };
  dialog.addEventListener('click',e=>{ const name=e.target.closest('[data-do]')?.dataset.do; if(!name||(working&&name!=='close')) return; if(name!=='play') stop(); try { acts[name](); } catch(error) { say(error.message); } });
  for(const [id,label] of TOOLS) { const b=document.createElement('button'); b.dataset.tool=id; b.textContent=label; b.addEventListener('click',()=>{ tool=id; draw(); if(id==='turn') say('Drag the page to turn it, then pick Pen and draw from this side.'); }); el('tools').append(b); }
  for(const color of COLORS) { const b=document.createElement('button'); b.dataset.color=color; b.style.background=color; b.setAttribute('aria-label','Color '+color); b.addEventListener('click',()=>{ el('color').value=color; draw(); }); el('colors').append(b); }
  for(const group of new Set(AUDIO_PRESETS.map(p=>p.category))) { const box=document.createElement('optgroup'); box.label=group[0].toUpperCase()+group.slice(1); box.append(...AUDIO_PRESETS.filter(p=>p.category===group).map(p=>new Option(p.name,p.id))); el('sound').append(box); }
  const change=(id,use)=>el(id).addEventListener('change',()=>{ stop(); try { use(); say(''); } catch(error) { say(error.message); } draw(); });
  change('hold',()=>setFrame(frameOf({...now(),hold:el('hold').valueAsNumber},book.layers))); change('fps',()=>set(normalizeFlipbook({...book,fps:el('fps').valueAsNumber})));
  change('paper-shape',()=>set({...book,page:el('paper-shape').value})); change('paper',()=>set({...book,paper:el('paper').value})); change('onion',()=>{}); change('color',()=>{});
  change('layer',()=>{ layer=el('layer').value; }); change('layer-name',()=>set(editLayer(book,layer,{name:el('layer-name').value}))); change('layer-shown',()=>set(editLayer(book,layer,{hidden:!el('layer-shown').checked})));
  el('seek').addEventListener('input',()=>{ stop(); at=el('seek').valueAsNumber-1; draw(); });
  change('cue',()=>set(limit({...book,cue:el('cue').valueAsNumber/100}))); change('track',()=>{ track=el('track').value; }); change('mute',()=>set(editTrack(book,track,{mute:el('mute').checked})));
  for(const id of ['start','from','to']) change(id,()=>set(editTrack(book,track,{[id]:el(id).valueAsNumber}))); change('gain',()=>set(editTrack(book,track,{gain:el('gain').valueAsNumber/100})));
  el('music').addEventListener('change',async()=>{
    const file=el('music').files[0]; el('music').value=''; if(!file||working) return;
    stop(); working=true; say('Reading the sound...');
    try {
      if(file.size>100e6) throw Error('That file is over 100 MB. Use a shorter one.');
      let bytes=new Uint8Array(await file.arrayBuffer()),smaller=''; const pcm=await samples(bytes.slice().buffer),seconds=Math.min(pcm.seconds,pcm.channels[0].length/pcm.rate),room=SOUND.bytes-book.tracks.reduce((n,t)=>n+t.data.length*.75,0);
      if(seconds>SOUND.seconds) throw Error('That sound is over 10 minutes. Cut it first.');
      if(bytes.length>room) { // a big WAV: keep it as one channel, as good as fits
        const rate=[48000,32000,22050,16000].find(r=>2*r*seconds+44<=room); if(!rate) throw Error('The sounds are too big together. Save this one as MP3 or M4A, or remove another.');
        const mix=new OfflineAudioContext(1,Math.ceil(seconds*rate),rate),source=mix.createBufferSource(),whole=mix.createBuffer(pcm.channels.length,pcm.channels[0].length,pcm.rate); pcm.channels.forEach((c,k)=>whole.copyToChannel(Float32Array.from(c,x=>x/32768),k)); source.buffer=whole; source.connect(mix.destination); source.start();
        const one=(await mix.startRendering()).getChannelData(0),stereo=toWav(one,one,rate); bytes=new Uint8Array(44+one.length*2); bytes.set(stereo.subarray(0,44)); const head=new DataView(bytes.buffer),from=new DataView(stereo.buffer,stereo.byteOffset);
        head.setUint32(4,36+one.length*2,true); head.setUint16(22,1,true); head.setUint32(28,rate*2,true); head.setUint16(32,2,true); head.setUint32(40,one.length*2,true); for(let i=0;i<one.length;i++) head.setInt16(44+2*i,from.getInt16(44+4*i,true),true);
        smaller=` The file was too big for a project, so it is kept in mono at ${rate/1000} kHz. An MP3 or M4A keeps its full quality.`;
      }
      let text=''; for(let i=0;i<bytes.length;i+=8193) text+=btoa(String.fromCharCode(...bytes.subarray(i,i+8193))); // 8193 divides by 3, so the pieces join
      const made=trackOf({id:'sound-'+crypto.randomUUID().slice(0,8),name:file.name,kind:el('kind').value,start:0,seconds,data:text});
      set(limit({...book,tracks:[...book.tracks,made]})); if(!smaller) read.set(text,pcm); track=made.id; say(`${file.name} plays under the film.${smaller}`);
    } catch(error) { say(error.message); } finally { working=false; draw(); }
  });
  let drag=null; const waveBox=el('wave'); waveBox.style.touchAction='pan-y';
  waveBox.addEventListener('pointerdown',e=>{ if(working||!e.isPrimary) return; stop(); waveBox.setPointerCapture(e.pointerId); drag={x:e.clientX,move:0}; });
  waveBox.addEventListener('pointermove',e=>{ if(!drag||!sound()) return; drag.move=(e.clientX-drag.x)/waveBox.clientWidth*span().wide; wave(drag.move); });
  waveBox.addEventListener('pointerup',()=>{ const move=drag?.move; drag=null; if(move&&sound()) try { set(editTrack(book,track,{start:Math.max(0,Math.round((sound().start+move)*100)/100)})); } catch(error) { say(error.message); draw(); } });
  waveBox.addEventListener('pointercancel',()=>{ drag=null; draw(); });
  // A reopened film knows its sounds only as files, so the waveform is read when it is first looked at.
  el('sounds').addEventListener('toggle',async()=>{ if(!el('sounds').open||working) return; working=true; try { await sounds(); } catch(error) { say(error.message); } finally { working=false; draw(); } });
  change('sound',()=>{ const {sound,...rest}=now(),id=el('sound').value; setFrame(id?{...rest,sound:id}:rest); }); change('taper',()=>{});
  change('trace',()=>{ still=null; stillFor=0; }); el('turn').addEventListener('input',()=>{ stop(); turn=el('turn').valueAsNumber; draw(); });
  dialog.addEventListener('close',()=>{ live=null; stop(); }); new ResizeObserver(()=>{ if(dialog.open&&!player) drawPage(); }).observe(el('stage'));
  document.getElementById('flipbook-open').addEventListener('click',()=>{ dialog.showModal(); stillFor=0; draw(); });

  // MCP
  const index=n=>{ if(!Number.isInteger(n)||n<1||n>book.frames.length) throw Error(`Frame must be from 1 to ${book.frames.length}.`); return n-1; };
  const facts=(from=1)=>({fps:book.fps,page:book.page,paper:book.paper,ratio:wide(),seconds:ticksTo(book)/book.fps,layers:book.layers.map(l=>({layer:l.id,name:l.name,...(l.hidden?{hidden:true}:{})})),...(book.tracks.length?{tracks:book.tracks.map(({id,data,...t})=>({track:id,...t}))}:{}),
    frameCount:book.frames.length,frames:book.frames.slice(from-1,from+299).map((f,i)=>({frame:from+i,hold:f.hold,strokes:f.strokes.length,...(f.sound?{sound:f.sound}:{})}))});
  const edits={
    set:a=>setFrame(frameOf({hold:a.hold??book.frames[index(a.frame)].hold,strokes:a.strokes??[],sound:a.sound??book.frames[index(a.frame)].sound},book.layers),index(a.frame)),
    add:a=>set(insert(a.frame===undefined?book.frames.length:index(a.frame)+1,[frameOf({hold:a.hold,strokes:a.strokes??[],sound:a.sound},book.layers)])),
    draw:a=>{ const i=index(a.frame),f=book.frames[i]; setFrame({...f,strokes:[...f.strokes,...frameOf({strokes:a.strokes??[]},book.layers).strokes]},i); },
    sound:a=>{ const i=index(a.frame); setFrame(frameOf({...book.frames[i],sound:a.sound},book.layers),i); },
    copy:a=>{ const i=index(a.frame); set(insert(i+1,[{...book.frames[i],sound:undefined}])); },
    remove:a=>{ const i=index(a.frame); set({...book,frames:book.frames.filter((_,k)=>k!==i)}); },
    between:a=>{ const i=index(a.frame); if(!book.frames[i+1]) throw Error('There is no next frame.'); set(insert(i+1,between(book.frames[i],book.frames[i+1],a.count??3))); },
    settings:a=>set(normalizeFlipbook({...book,...Object.fromEntries(['fps','page','paper','cue'].filter(k=>a[k]!==undefined).map(k=>[k,a[k]]))})),
    layer:a=>set(editLayer(book,a.layer,a)),track:a=>set(editTrack(book,a.track,Object.fromEntries(['name','kind','start','from','to','gain','mute','remove'].filter(k=>a[k]!==undefined).map(k=>[k,a[k]])))),
    clear:()=>set({...book,frames:[{hold:1,strokes:[]}]}),undo:()=>{ if(!undo.length) throw Error('Nothing to undo.'); step(undo,redo); }
  };
  mcp=async(name,a)=>{
    if(working) throw Error('Wait for the current operation.');
    if(name==='sculta_flipbook_get') return a.frame===undefined?facts(a.from===undefined?1:index(a.from)+1):{frame:a.frame,...book.frames[index(a.frame)]};
    if(name==='sculta_flipbook_to_scene') { if(busy()) throw Error('Wait for the current operation.'); return toScene(a); }
    if(name==='sculta_flipbook_edit') { stop(); live=null; edits[a.action](a); return {success:true,...facts(book.frames.length>300?Math.max(1,Math.min(a.frame??book.frames.length,book.frames.length)-150):1)}; }
    const cam=camera(a.turn??0,a.tilt??0),one=canvasFor(a.frame===undefined?320:960),list=a.frame===undefined?Array.from({length:Math.min(16,book.frames.length)},(_,i,n=Math.min(16,book.frames.length))=>Math.round(i*(book.frames.length-1)/Math.max(1,n-1))):[index(a.frame)];
    const g=one.getContext('2d'),sheet=document.createElement('canvas'),cols=Math.ceil(Math.sqrt(list.length)); sheet.width=cols*one.width; sheet.height=Math.ceil(list.length/cols)*one.height; const s=sheet.getContext('2d');
    list.forEach((i,k)=>{ g.fillStyle=book.paper; g.fillRect(0,0,one.width,one.height); paintStrokes(g,book.frames[i].strokes,{width:one.width,height:one.height,view:cam,layers:book.layers}); if(list.length>1) { g.fillStyle='#e5383b'; g.font='20px sans-serif'; g.fillText(i+1,6,22); } s.drawImage(one,k%cols*one.width,Math.floor(k/cols)*one.height); });
    return {mimeType:'image/png',encoding:'base64',data:sheet.toDataURL('image/png').split(',')[1],frames:list.map(i=>i+1)};
  };
}
