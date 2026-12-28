import * as T from '../vendor/three/build/three.module.js';
import {ready} from './library.mjs';
import {placeBeside} from './starter-models.mjs';
import {encodeGif} from './gif.mjs';
import {encodeMedia,probeMediaCodecs} from './media-codecs.mjs';
import {AUDIO_PRESETS} from './vfx-audio-library.mjs';
import {FLIP_LIMITS,LAYERS,MUSIC,packMusic,PAGES,between,camera,drawingMesh,erase,frameOf,isEmpty,limit,newFlipbook,normalizeFlipbook,paintStrokes,showKeys,soundtrack,straight,taper,timeline} from './flipbook-core.mjs';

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
<div class="flip-row"><button data-do="add">+ Frame</button><button data-do="copy">Copy frame</button><button data-do="remove">Delete</button><button data-do="left">◀ Earlier</button><button data-do="right">Later ▶</button></div>
<details><summary>More</summary><div class="flip-grid">
<label>Sound on this frame<select id="flip-sound"><option value="">None</option></select></label>
<label>Your own music or voice, up to 60 seconds<input id="flip-music" type="file" accept="audio/*"></label><button data-do="quiet">Remove my sound</button>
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
</div></details>`;

export function bindFlipbook({view,busy,checkpoint,refresh,save,render}) {
  const dialog=document.createElement('dialog'); dialog.id='flipbook'; dialog.setAttribute('aria-label','Flipbook'); dialog.innerHTML=PANEL; document.body.append(dialog);
  const el=id=>dialog.querySelector('#flip-'+id),page=el('page'),ctx=page.getContext('2d');
  let at=0,tool='pen',turn=0,tilt=0,live=null,player=0,working=false,still=null,stillFor=0;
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
      if(el('onion').checked) for(const [i,tint] of [[index-1,'#e5383b'],[index+1,'#2a9d8f']]) if(book.frames[i]) paintStrokes(target,book.frames[i].strokes,{width,height,view:cam,tint,alpha:.25});
    }
    paintStrokes(target,extra.length?[...strokes,...extra]:strokes,{width,height,view:cam});
  }
  const thumbs=new Map();
  function strip() {
    const box=el('frames');
    while(box.children.length>book.frames.length) box.lastChild.remove();
    book.frames.forEach((f,i)=>{
      let b=box.children[i];
      if(!b) { b=document.createElement('button'); b.append(document.createElement('canvas'),document.createElement('span')); b.addEventListener('click',()=>{ stop(); at=i; draw(); }); box.append(b); }
      b.setAttribute('aria-label','Frame '+(i+1)); b.setAttribute('aria-pressed',i===at); b.lastChild.textContent=(i+1)+(f.hold>1?' ×'+f.hold:'')+(f.sound?' ♪':'');
      const key=book.paper+book.page+turn+':'+tilt,old=thumbs.get(b); if(old?.f===f&&old.key===key) return;
      const c=b.firstChild; c.height=48; c.width=Math.round(48*wide()); paint(c.getContext('2d'),c.width,48,i); thumbs.set(b,{f,key});
    });
    if(!live) box.children[at]?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function drawPage() {
    const box=el('stage'),k=Math.min(box.clientWidth/wide(),box.clientHeight),ratio=Math.min(2,devicePixelRatio||1),h=Math.max(2,Math.round(k*ratio)),w=Math.max(2,Math.round(k*wide()*ratio));
    if(page.width!==w||page.height!==h) { page.width=w; page.height=h; page.style.width=k*wide()+'px'; page.style.height=k+'px'; }
    paint(ctx,w,h,at,{guides:true,strokes:live?.strokes,extra:live?.stroke?[live.stroke]:[]});
  }
  function draw() {
    if(!dialog.open) return;
    drawPage(); strip();
    el('count').textContent=`${at+1} / ${book.frames.length}`;
    const put=(id,value)=>{ if(document.activeElement!==el(id)) el(id).value=value; };
    put('hold',now().hold); put('sound',now().sound??''); put('fps',book.fps); put('paper-shape',book.page); put('paper',book.paper); el('turn').value=turn;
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

  let speaker=null,playing=null;
  function stop() { if(!player) return; cancelAnimationFrame(player); player=0; playing?.stop(); playing=null; el('play').textContent='▶ Play'; draw(); }
  function play() {
    if(player) return stop();
    const ticks=timeline(book),start=performance.now(); el('play').textContent='■ Stop';
    const track=soundtrack(book);
    if(track) { speaker??=new AudioContext(); speaker.resume(); const buffer=speaker.createBuffer(1,track.left.length,track.rate); buffer.copyToChannel(track.left,0); playing=speaker.createBufferSource(); playing.buffer=buffer; playing.loop=true; playing.connect(speaker.destination); playing.start(); }
    const tick=time=>{
      const n=Math.max(0,(time-start)*book.fps/1000),i=Math.floor(n)%ticks.length;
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
    stop(); page.setPointerCapture(e.pointerId); const p=where(e); live={id:e.pointerId,from:p,last:p,strokes:now().strokes,turn,tilt};
    if(tool==='pen'||tool==='fill'||flat.has(tool)) live.stroke={points:[[...lay(p),...(tool==='pen'?press(e):[])]],color:el('color').value,width:size(),layer:el('layer').value,...(tool==='fill'?{fill:true}:{})};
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
    if(tool==='move') { const v=look().place(live.last[0]-live.from[0],live.last[1]-live.from[1]); live.strokes=now().strokes.map(s=>s.layer===el('layer').value?{...s,points:s.points.map(q=>q.map((x,k)=>Math.max(-20,Math.min(20,k===3?x:Math.round((x+v[k])*1e4)/1e4))))}:s); }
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
    async video() {
      const f=film(1280),options={width:f.c.width,height:f.c.height,fps:book.fps,frameCount:f.count,videoBitrate:6000000},track=soundtrack(book),find=async audio=>{ const can=await probeMediaCodecs({...options,audioChannels:1,audio}); return ['mp4','webm'].find(k=>can[k].supported); },loud=track&&await find(true),format=loud||await find(false);
      if(!format) throw Error('This phone cannot make video here. Save a GIF instead.');
      const out=await encodeMedia({...options,format,...(loud?{audio:track,audioChannels:1}:{}),frameAt:i=>{ f.show(i); return f.c; },onProgress:p=>say(`Making the video: ${Math.round(p.fraction*100)}%`)});
      save('flipbook.'+format,'video/'+format,new Uint8Array(await out.arrayBuffer())); say(track&&!loud?'Video saved, but this phone cannot add the sound.':'Video saved.');
    },
    async scene() { const r=toScene(); say(`${r.drawings} drawings are in the 3D scene. Close this and press Play in Animate.`); }
  };
  function toScene({size}={}) {
    const v=view(); ready(v); if(isEmpty(book)) throw Error('Draw something first.');
    if(!(size===undefined||size>0)) throw Error('Size must be more than zero.');
    const reach=new T.Box3().setFromObject(v.modelRoot),scale=size??(reach.isEmpty()?1:Math.max(...reach.getSize(new T.Vector3()).toArray())||1),seen=new Map(),total=timeline(book).length;let tick=0,triangles=0;
    for(const f of book.frames) { if(f.strokes.length) { const spans=seen.get(f.strokes)??[]; spans.push([tick,tick+f.hold]); seen.set(f.strokes,spans); } tick+=f.hold; }
    const box=new T.Box3(),material=new T.MeshStandardMaterial({name:'Flipbook',vertexColors:true,roughness:.9}),meshes=[];
    for(const strokes of seen.keys()) {
      const d=drawingMesh(strokes,scale); if(!d.indices.length) continue; triangles+=d.indices.length/3;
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
    quiet:()=>{ const {music,...rest}=book; if(!music) return say('There is no sound of yours yet.'); set(rest); say('Your sound is removed.'); },
    gif:()=>job('gif'),video:()=>job('video'),scene:()=>job('scene')
  };
  dialog.addEventListener('click',e=>{ const name=e.target.closest('[data-do]')?.dataset.do; if(!name||(working&&name!=='close')) return; if(name!=='play') stop(); try { acts[name](); } catch(error) { say(error.message); } });
  for(const [id,label] of TOOLS) { const b=document.createElement('button'); b.dataset.tool=id; b.textContent=label; b.addEventListener('click',()=>{ tool=id; draw(); if(id==='turn') say('Drag the page to turn it, then pick Pen and draw from this side.'); }); el('tools').append(b); }
  for(const color of COLORS) { const b=document.createElement('button'); b.dataset.color=color; b.style.background=color; b.setAttribute('aria-label','Color '+color); b.addEventListener('click',()=>{ el('color').value=color; draw(); }); el('colors').append(b); }
  for(const group of new Set(AUDIO_PRESETS.map(p=>p.category))) { const box=document.createElement('optgroup'); box.label=group[0].toUpperCase()+group.slice(1); box.append(...AUDIO_PRESETS.filter(p=>p.category===group).map(p=>new Option(p.name,p.id))); el('sound').append(box); }
  el('layer').append(...LAYERS.map(k=>new Option(k[0].toUpperCase()+k.slice(1),k))); el('layer').value='middle';
  const change=(id,use)=>el(id).addEventListener('change',()=>{ stop(); try { use(); say(''); } catch(error) { say(error.message); } draw(); });
  change('hold',()=>setFrame(frameOf({...now(),hold:el('hold').valueAsNumber}))); change('fps',()=>set(normalizeFlipbook({...book,fps:el('fps').valueAsNumber})));
  change('paper-shape',()=>set({...book,page:el('paper-shape').value})); change('paper',()=>set({...book,paper:el('paper').value})); change('onion',()=>{}); change('color',()=>{});
  el('music').addEventListener('change',async()=>{
    const file=el('music').files[0]; el('music').value=''; if(!file||working) return;
    stop(); working=true; say('Reading the sound...');
    try {
      if(file.size>40e6) throw Error('That file is over 40 MB. Use a shorter one.');
      const sound=await new OfflineAudioContext(1,1,MUSIC.rate).decodeAudioData(await file.arrayBuffer()).catch(()=>{ throw Error('This phone cannot read that sound file. Try MP3 or WAV.'); });
      const mix=new OfflineAudioContext(1,Math.max(1,Math.ceil(Math.min(sound.duration,MUSIC.seconds)*MUSIC.rate)),MUSIC.rate),source=mix.createBufferSource(); source.buffer=sound; source.connect(mix.destination); source.start();
      set({...book,music:packMusic((await mix.startRendering()).getChannelData(0),file.name)}); say(`${file.name} plays under the film${sound.duration>MUSIC.seconds?', first 60 seconds':''}.`);
    } catch(error) { say(error.message); } finally { working=false; draw(); }
  });
  change('sound',()=>{ const {sound,...rest}=now(),id=el('sound').value; setFrame(id?{...rest,sound:id}:rest); }); change('taper',()=>{});
  change('trace',()=>{ still=null; stillFor=0; }); el('turn').addEventListener('input',()=>{ stop(); turn=el('turn').valueAsNumber; draw(); });
  dialog.addEventListener('close',()=>{ live=null; stop(); }); new ResizeObserver(()=>{ if(dialog.open&&!player) drawPage(); }).observe(el('stage'));
  document.getElementById('flipbook-open').addEventListener('click',()=>{ dialog.showModal(); stillFor=0; draw(); });

  // MCP
  const index=n=>{ if(!Number.isInteger(n)||n<1||n>book.frames.length) throw Error(`Frame must be from 1 to ${book.frames.length}.`); return n-1; };
  const facts=()=>({fps:book.fps,page:book.page,paper:book.paper,ratio:wide(),seconds:timeline(book).length/book.fps,...(book.music?{music:book.music.name}:{}),frames:book.frames.map((f,i)=>({frame:i+1,hold:f.hold,strokes:f.strokes.length,...(f.sound?{sound:f.sound}:{})}))});
  const edits={
    set:a=>setFrame(frameOf({hold:a.hold??book.frames[index(a.frame)].hold,strokes:a.strokes??[],sound:a.sound??book.frames[index(a.frame)].sound}),index(a.frame)),
    add:a=>set(insert(a.frame===undefined?book.frames.length:index(a.frame)+1,[frameOf({hold:a.hold,strokes:a.strokes??[],sound:a.sound})])),
    draw:a=>{ const i=index(a.frame),f=book.frames[i]; setFrame({...f,strokes:[...f.strokes,...frameOf({strokes:a.strokes??[]}).strokes]},i); },
    sound:a=>{ const i=index(a.frame); setFrame(frameOf({...book.frames[i],sound:a.sound}),i); },
    copy:a=>{ const i=index(a.frame); set(insert(i+1,[{...book.frames[i],sound:undefined}])); },
    remove:a=>{ const i=index(a.frame); set({...book,frames:book.frames.filter((_,k)=>k!==i)}); },
    between:a=>{ const i=index(a.frame); if(!book.frames[i+1]) throw Error('There is no next frame.'); set(insert(i+1,between(book.frames[i],book.frames[i+1],a.count??3))); },
    settings:a=>set(normalizeFlipbook({...book,...Object.fromEntries(['fps','page','paper'].filter(k=>a[k]!==undefined).map(k=>[k,a[k]]))})),
    clear:()=>set({...book,frames:[{hold:1,strokes:[]}]}),undo:()=>{ if(!undo.length) throw Error('Nothing to undo.'); step(undo,redo); }
  };
  mcp=async(name,a)=>{
    if(working) throw Error('Wait for the current operation.');
    if(name==='sculta_flipbook_get') return a.frame===undefined?facts():{frame:a.frame,...book.frames[index(a.frame)]};
    if(name==='sculta_flipbook_to_scene') { if(busy()) throw Error('Wait for the current operation.'); return toScene(a); }
    if(name==='sculta_flipbook_edit') { stop(); live=null; edits[a.action](a); return {success:true,...facts()}; }
    const cam=camera(a.turn??0,a.tilt??0),one=canvasFor(a.frame===undefined?320:960),list=a.frame===undefined?Array.from({length:Math.min(16,book.frames.length)},(_,i,n=Math.min(16,book.frames.length))=>Math.round(i*(book.frames.length-1)/Math.max(1,n-1))):[index(a.frame)];
    const g=one.getContext('2d'),sheet=document.createElement('canvas'),cols=Math.ceil(Math.sqrt(list.length)); sheet.width=cols*one.width; sheet.height=Math.ceil(list.length/cols)*one.height; const s=sheet.getContext('2d');
    list.forEach((i,k)=>{ g.fillStyle=book.paper; g.fillRect(0,0,one.width,one.height); paintStrokes(g,book.frames[i].strokes,{width:one.width,height:one.height,view:cam}); if(list.length>1) { g.fillStyle='#e5383b'; g.font='20px sans-serif'; g.fillText(i+1,6,22); } s.drawImage(one,k%cols*one.width,Math.floor(k/cols)*one.height); });
    return {mimeType:'image/png',encoding:'base64',data:sheet.toDataURL('image/png').split(',')[1],frames:list.map(i=>i+1)};
  };
}
