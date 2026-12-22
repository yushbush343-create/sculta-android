import {PreviewCache,quality,requestETC} from './surface-cache.mjs';
import {resolutions,jobFor,renderJob} from './surface-stream.mjs';
import {bytesToBase64} from './core.mjs';
import {finishFor,physicalNames,physicalStudio} from './surface-physical.mjs';
import {expandGroup,makeGroup,loadLibrary,storeEntry,referenceImage} from './surface-library.mjs';
import {weathered} from './surface-weather.mjs';
import {fieldBinding,geometryMaps} from './surface-fields.mjs';
import {materialFields} from './surface-patterns.mjs';
import {shader,channels,node,registry,GraphHistory,describe,freeId} from './surface-graph.mjs';
import {paletteFromImage,swatches} from './surface-palette.mjs';
import {SampleLight} from './surface-light.mjs';
import {SurfaceRenderer} from './surface-renderer.mjs';
import {driftwood,finishes,studio,titles,variation} from './surface-presets.mjs';

const make=(tag,cls,text)=>{
  const item=document.createElement(tag);
  if(cls)item.className=cls;
  if(text)item.textContent=text;
  return item;
};
const button=(title,fn,cls)=>{
  const b=make('button',cls,title);
  b.onclick=fn;
  return b;
};
const tint=(el,type)=>el.style.setProperty('--wire','var(--c-'+type+')');
const label=k=>channels[k]??({skinWrap:'Skin wrap · preview',ior:'Index of refraction',fiberAngle:'Fiber angle (°)',sheenColor:'Sheen color',
  clearcoatRoughness:'Coat roughness',sheenRoughness:'Sheen roughness'})[k]??k[0].toUpperCase()+k.slice(1);
const line=(...parts)=>{
  const row=make('div','sg-line');
  row.append(...parts);
  return row;
};

export function openSurfaceEditor({mesh,graph,channel,size,signal,apply,base,photo}){
  const history=new GraphHistory(graph??driftwood());
  const renderer=new SurfaceRenderer();
  const dialog=make('dialog');
  dialog.id='sg-dialog';
  dialog.setAttribute('aria-labelledby','sg-title');
  dialog.innerHTML=`
    <header class="sg-line">
      <div class="sg-stretch"><strong id="sg-title">Shader graph</strong><small id="sg-info"></small></div>
      <button id="sg-undo">Undo</button><button id="sg-redo">Redo</button><button id="sg-close">Close</button>
    </header>
    <div class="sg-line sg-nav">
      <select id="sg-kind" aria-label="Node type" class="sg-stretch"></select>
      <button id="sg-add">+ Add</button>
      <button id="sg-minus" aria-label="Zoom out">−</button><button id="sg-plus" aria-label="Zoom in">+</button>
      <button id="sg-fit">Fit</button>
      <button id="sg-library">Library</button>
    </div>
    <div id="sg-board" aria-label="Graph canvas"><div id="sg-world"></div></div>
    <div class="sg-line sg-nav">
      <select id="sg-selection" aria-label="Selected node" class="sg-stretch"></select>
      <button id="sg-send">Connect</button><button id="sg-delete">Delete</button>
    </div>
    <div id="sg-edit">
      <div id="sg-inspect"></div>
      <div><button id="sg-swatch" aria-label="Enlarge preview" aria-pressed="false">
        <canvas id="sg-preview" width="128" height="128"></canvas></button>
        <button id="sg-light">Lit preview</button></div>
    </div>
    <div id="sg-status" role="status"></div>
    <footer class="sg-line">
      <select class="sg-stretch" id="sg-channel" aria-label="Map to apply"></select>
      <button id="sg-apply">Apply to layer</button>
    </footer>
    <dialog id="sg-lit" aria-label="Physical material preview">
      <div class="sg-line"><strong class="sg-stretch">Lit preview</strong><button id="sg-light-close">Close</button></div>
      <div id="sg-subject"></div>
      <div id="sg-loading" role="status"></div>
      <label><input type="checkbox" id="sg-on-mesh"> Preview on selected mesh</label>
      <div id="sg-turn-row" hidden>
        <label class="sg-line">Turn mesh<input class="sg-stretch" type="range" id="sg-turn" min="-180" max="180" value="35"></label>
      </div>
      <label class="sg-line">Light angle<input class="sg-stretch" id="sg-angle" type="range" min="-180" max="180" value="35"></label>
    </dialog>
    <dialog id="sg-drawer" aria-label="Shader library">
      <div class="sg-line"><strong class="sg-stretch">Shader library</strong><button id="sg-dismiss">Close</button></div>
      <label for="sg-shelf">Materials and custom nodes</label>
      <div class="sg-line"><select class="sg-stretch" id="sg-shelf"></select><button id="sg-load">Use</button></div>
      <button id="sg-forget">Delete saved item</button>
      <label for="sg-seed">Variations on the current graph</label>
      <div class="sg-line"><input id="sg-seed" class="sg-stretch" type="number" min="0" max="65535" step="1" value="21"><button id="sg-vary">Set seed</button></div>
      <hr>
      <details id="sg-quality-panel">
        <summary>Preview quality</summary>
        <label>Level <select id="sg-quality">
          <option value="adaptive">Adaptive</option><option value="low">Low</option>
          <option value="medium">Medium</option><option value="high">High</option>
          <option value="maximum">Maximum</option><option value="custom">Custom</option>
        </select></label>
        <div id="sg-custom-preview" hidden>
          <label>Graph <select id="sg-sample-size"><option>64</option><option selected>128</option><option>256</option></select></label>
          <label>Lighting <select id="sg-lit-size"><option>128</option><option selected>256</option><option>512</option></select></label>
        </div>
        <label><input type="checkbox" id="sg-etc" checked> Compress opaque color previews on Android</label>
        <small>Only previews change. Maximum uses full color. Other levels may use lossy ETC when available.</small>
        <p id="sg-cache-status"></p>
      </details>
      <details id="sg-export">
        <summary>Export a high-resolution map</summary>
        <p>Render a connected graph output without changing the paint layers. Android PNG files are limited to 25 MiB. A desktop job includes the graph and any required source pixels.</p>
        <div class="sg-line"><select id="sg-export-channel" class="sg-stretch" aria-label="Output to render"></select>
          <select id="sg-resolution" aria-label="Export resolution"></select></div>
        <div class="sg-line"><button id="sg-export-png">Render PNG</button><button id="sg-export-job">Save desktop job</button></div>
        <button id="sg-cancel-export" hidden>Cancel export</button>
        <output id="sg-render-status" role="status"></output>
      </details>
      <label for="sg-name">Save on this device</label>
      <input id="sg-name" maxlength="32" placeholder="Name">
      <button id="sg-save">Save full graph</button>
      <button id="sg-group">Save selected branch as node</button>
      <p>Custom nodes include all upstream operations. Images sample the destination graph’s base reference.</p>
      <output id="sg-feedback"></output>
    </dialog>`;
  const el=id=>dialog.querySelector('#sg-'+id);
  const world=el('world'),board=el('board'),inspect=el('inspect');
  const nodes=()=>history.value.nodes;
  const find=id=>nodes().find(n=>n.id===id);
  const spec=describe;
  let reference;
  async function input(){
    if(!nodes().some(n=>n.type==='image'||n.members?.some(m=>m.type==='image')))return;
    reference??=referenceImage(base,photo);
    return reference;
  }
  let selected=nodes()[0].id,sending=null,drag=null,job,renderId=0;
  let zoom=1,x=0,y=0;
  for(const [key,d] of Object.entries(registry))if(d.output)el('kind').add(new Option(d.title,key));
  for(const [key,title] of Object.entries(channels))el('channel').add(new Option(title,key));
  el('channel').add(new Option('All connected maps','all'));
  el('channel').value=channel;
  function targets(){
    const key=el('channel').value;
    const out=nodes().find(n=>n.type==='surface');
    const names=key==='all'?Object.keys(channels).filter(k=>out.links[k]):[key];
    if(!names.length)throw Error('Connect an output first.');
    return names;
  }
  const message=(text,error=false)=>{
    el('status').textContent=text;
    el('status').classList.toggle('sg-error',error);
  };
  const fail=error=>message(error.message,true);
  const lifetime=new AbortController();
  const binding=fieldBinding(mesh);
  let fields,fieldBytes;
  function checkBinding(){
    lifetime.signal.throwIfAborted();
    if(!binding.valid())throw Error('Mesh or transform changed. Reopen the graph.');
  }
  async function provideFields(names){
    checkBinding();
    if(!names.some(name=>shader(history.value,name).fields))return;
    if(!fields){
      const resolution=Math.min(256,size);
      fields=geometryMaps(mesh,resolution,lifetime.signal,f=>{
        checkBinding();
        message('Sampling mesh · '+Math.round(f*100)+'%');
      }).then(data=>{
        checkBinding();
        renderer.setFields(data,resolution);
        fieldBytes={data,width:resolution};
      });
    }
    await fields;
    checkBinding();
  }
  function close(){
    lifetime.abort();
    job?.abort();
    ++renderId;
    if(drawer.open)drawer.close();
    if(lit.open)releaseLight();
    cache.clear();
    renderer.dispose();
    signal.removeEventListener('abort',close);
    dialog.close();
    dialog.remove();
  }
  el('close').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close();};
  signal.addEventListener('abort',close,{once:true});
  // Inputs are frozen for this editor session. Cache only previews, never
  // layer writes or high-resolution outputs. The compiled source includes
  // every connected parameter but excludes purely visual node movement.
  const cache=new PreviewCache();
  const qualityKey='sculta.surface.quality.v1';
  const auto=()=>el('quality').value==='adaptive';
  const sizes=()=>auto()?[cache.reduced?64:128,cache.reduced?128:256]:
    quality(el('quality').value,+el('sample-size').value,+el('lit-size').value);
  function updateQuality(){
    el('custom-preview').hidden=el('quality').value!=='custom';
    el('cache-status').textContent='Preview cache · '+Math.round(cache.bytes/1024)+' / 2048 KiB · '+cache.hits+' hits';
  }
  try{
    const data=JSON.parse(localStorage.getItem(qualityKey));
    if(data&&typeof data.etc==='boolean'&&['adaptive','low','medium','high','maximum','custom'].includes(data.tier)){
      quality('custom',data.plain,data.lit);
      el('quality').value=data.tier;
      el('sample-size').value=data.plain;
      el('lit-size').value=data.lit;
      el('etc').checked=data.etc;
    }
  }catch{/* Ignore broken or unavailable local settings. */}
  updateQuality();
  el('quality-panel').onchange=()=>{
    updateQuality();
    try{
      localStorage.setItem(qualityKey,JSON.stringify({tier:el('quality').value,
        plain:+el('sample-size').value,lit:+el('lit-size').value,etc:el('etc').checked}));
    }catch{/* The current session still uses the selected settings. */}
    preview();
  };
  async function sample(name,n,source,signal){
    const key=n+'/'+shader(history.value,name).source;
    const cached=cache.get(key);
    if(cached){updateQuality();return cached;}
    const start=performance.now();
    const pixels=await renderer.render(history.value,name,n,{image:source?.image,signal});
    signal.throwIfAborted();
    cache.store(key,pixels,performance.now()-start);
    updateQuality();
    return pixels;
  }
  async function preview(){
    const id=++renderId;
    const ctx=el('preview').getContext('2d');
    ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
    el('apply').disabled=true;
    try{
      const source=await input();
      if(id!==renderId)return;
      const names=targets();
      await provideFields(names);
      if(id!==renderId)return;
      const [n]=sizes();
      const draw=(pixels,res)=>{
        ctx.canvas.width=ctx.canvas.height=res;
        ctx.putImageData(new ImageData(pixels,res),0,0);
      };
      const pixels=await sample(names[0],n,source,lifetime.signal);
      if(id!==renderId)return;
      draw(pixels,n);
      if(auto()&&n===64){
        await new Promise(resolve=>setTimeout(resolve,150));
        if(id!==renderId)return;
        const full=await sample(names[0],128,source,lifetime.signal);
        if(id!==renderId)return;
        draw(full,128);
      }
      el('apply').disabled=false;
      message(names.length===1?'Apply replaces the active layer and saves this graph.':
        'Preview · '+channels[names[0]]+'. Apply replaces active layers in '+names.length+' channels.');
    }catch(e){if(id===renderId)fail(e);}
  }
  el('channel').onchange=preview;
  el('swatch').onclick=()=>{
    const b=el('swatch');
    b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
  };
  el('apply').onclick=async()=>{
    if(job)return;
    job=new AbortController();
    const outputs=targets();
    for(const child of dialog.children)child.inert=child.tagName!=='HEADER';
    el('undo').disabled=el('redo').disabled=true;
    el('close').textContent='Cancel';
    try{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const source=await input();
      await provideFields(outputs);
      const maps=new Map();
      for(const target of outputs){
        message('Rendering '+channels[target]+'…');
        await new Promise(resolve=>setTimeout(resolve,0));
        const pixels=await renderer.render(history.value,target,size,{image:source?.image,signal:job.signal,
          progress:f=>message(channels[target]+' · '+Math.round(f*100)+'%')});
        maps.set(target,pixels);
      }
      job.signal.throwIfAborted();
      checkBinding();
      apply(history.value,maps,source?.png,el('channel').value==='all'?finishFor(history.value):null);
      close();
    }catch(e){
      if(job.signal.aborted)return;
      job=null;
      for(const child of dialog.children)child.inert=false;
      el('close').textContent='Close';
      updateButtons();
      fail(e);
    }
  };
  const lit=el('lit');
  let studioPreview,lighting;
  function releaseLight(){
    lighting?.abort();
    lighting=null;
    studioPreview?.dispose();
    studioPreview=null;
    el('subject').replaceChildren();
    lit.close();
  }
  el('light-close').onclick=releaseLight;
  lit.oncancel=e=>{e.preventDefault();releaseLight();};
  el('angle').oninput=()=>{
    try{studioPreview?.render(el('angle').valueAsNumber);}catch(e){el('loading').textContent=e.message;}
  };
  function showSubject(){
    const use=el('on-mesh').checked;
    el('turn-row').hidden=!use;
    studioPreview?.subject(use?mesh:null,el('turn').valueAsNumber);
    studioPreview?.render(el('angle').valueAsNumber);
  }
  el('on-mesh').onchange=el('turn').oninput=()=>{
    try{showSubject();}catch(e){el('loading').textContent=e.message;}
  };
  el('light').onclick=async()=>{
    const session=new AbortController();
    lighting=session;
    lit.showModal();
    el('loading').textContent='Rendering maps…';
    try{
      const source=await input(),images={};
      const out=nodes().find(n=>n.type==='surface');
      const names=Object.keys(out.links);
      if(!names.length)throw Error('Connect a surface input first.');
      await provideFields(names);
      const [,n]=sizes();
      for(const name of names){
        await new Promise(resolve=>setTimeout(resolve,0));
        session.signal.throwIfAborted();
        el('loading').textContent=channels[name]+'…';
        const data=await sample(name,n,source,session.signal);
        images[name]=new ImageData(data,n);
      }
      session.signal.throwIfAborted();
      studioPreview=new SampleLight();
      let mips;
      if(el('etc').checked&&images.map&&studioPreview.supportsETC()){
        mips=await requestETC(images.map,window.NativeBridge,session.signal);
        session.signal.throwIfAborted();
      }
      studioPreview.set(images,finishFor(history.value),mips);
      showSubject();
      el('subject').append(studioPreview.canvas);
      el('loading').textContent=names.length+' maps · '+n+' px · '+(mips?'ETC2 · '+mips.length+' levels':'full color');
    }catch(e){if(!session.signal.aborted)el('loading').textContent=e.message;}
  };
  function updateButtons(){
    el('undo').disabled=!history.past.length;
    el('redo').disabled=!history.future.length;
    el('delete').disabled=!spec(find(selected)).output;
    el('send').disabled=!sending&&!spec(find(selected)).output;
    el('send').textContent=sending?'Cancel link':'Connect';
    el('send').setAttribute('aria-pressed',String(!!sending));
    el('info').textContent=nodes().length+' NODES · '+size+' PX';
  }
  function change(op,focus){
    try{
      history.edit(op);
      if(focus)selected=focus;
      refresh();
    }catch(e){draw();details();fail(e);}
  }
  function source(id){
    sending=sending===id?null:id;
    message(sending?'From '+sending+' · tap a matching input to connect.':'Connection cancelled.');
    updateButtons();
    draw();
  }
  el('send').onclick=()=>source(sending??selected);
  function connect(id,port){
    if(!sending){
      choose(id);
      inspect.querySelector('[data-link="'+port+'"]').focus();
      message('Choose a source or select Default to disconnect.');
      return;
    }
    const from=sending;
    sending=null;
    change({id,port,from},id);
    updateButtons();
  }
  function details(){
    const n=find(selected),d=spec(n);
    inspect.replaceChildren();
    if(Object.hasOwn(materialFields,n.type))
      inspect.append(make('small','', 'Separate red for pigment, green for height and blue for finish. Scale and seed are shared across outputs.'));
    if(n.type==='palette'||n.type==='ramp'){
      inspect.append(button('Pick from base',async()=>{
        const target=history.value;
        try{
          reference??=referenceImage(base,photo);
          const colors=paletteFromImage((await reference).image);
          if(!dialog.open||job||target!==history.value||selected!==n.id)return;
          const next=structuredClone(target);
          const params=next.nodes.find(m=>m.id===n.id).params;
          if(n.type==='ramp'){params.low=colors[0];params.high=colors[4];}
          else swatches.forEach((key,i)=>params[key]=colors[i]);
          history.replace(next);
          refresh();
        }catch(e){fail(e);}
      }));
    }
    if(d.fields)inspect.append('Samples this mesh’s curvature, exposure or world orientation. Reapply after edits.');
    if(n.type==='image'){
      inspect.append('Samples a frozen copy of Base color. Import an image as Base color before opening the graph.');
    }
    if(n.type==='group'){
      inspect.append(button('Expand node',()=>{
        try{history.replace(expandGroup(history.value,n.id));refresh();fit();}catch(e){fail(e);}
      }));
    }
    for(const [port,type] of Object.entries(d.ports)){
      const input=button(d.labels?.[port]??label(port),()=>connect(n.id,port));
      input.dataset.input=port;
      tint(input,type);
      const select=make('select','sg-stretch');
      select.setAttribute('aria-label',label(port)+' source');
      select.dataset.link=port;
      select.add(new Option(n.type==='surface'?'Off':'Default',''));
      for(const src of nodes())if(src!==n&&spec(src).output===type)
        select.add(new Option(src.id+' · '+spec(src).title,src.id));
      select.value=n.links[port]??'';
      select.onchange=()=>change({id:n.id,port,from:select.value||null});
      inspect.append(line(input,select));
    }
    const optics=make('details');
    if(n.type==='surface'){
      optics.append(make('summary','','Physical finish'),make('small','','Apply all connected maps to set these properties on the whole material. Thickness uses scene units. Skin wrap affects the lit preview only.'));
    }
    for(const [key,field] of Object.entries(d.params)){
      if(n.links[key])continue;
      const input=make('input');
      input.id='sg-p-'+key;
      input.dataset.param=key;
      if(typeof field.value==='string')input.type='color';
      else Object.assign(input,{type:'number',min:field.min,max:field.max,step:field.step});
      input.value=n.params[key]??field.value;
      const title=make('label','sg-stretch',d.labels?.[key]??(key==='steps'?'Hard steps (0/1)':label(key)));
      title.htmlFor=input.id;
      input.onchange=()=>{
        const value=input.type==='number'?input.valueAsNumber:input.value;
        try{
          history.edit({id:n.id,param:key,value});
          updateButtons();preview();
        }catch(e){input.value=find(n.id).params[key]??field.value;fail(e);}
      };
      input.onkeydown=e=>{if(e.key==='Enter')input.blur();};
      (field.optional?optics:inspect).append(line(title,input));
    }
    if(n.type==='surface')inspect.append(optics);
    if(!inspect.hasChildNodes())inspect.append('This node uses the mesh UVs.');
  }
  function transform(){world.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';}
  function zoomAt(factor){
    const old=zoom,cx=board.clientWidth/2,cy=board.clientHeight/2;
    zoom=Math.max(.1,Math.min(2,zoom*factor));
    x=cx-(cx-x)*zoom/old;y=cy-(cy-y)*zoom/old;
    transform();
  }
  function fit(){
    const minX=Math.min(...nodes().map(n=>n.x)),minY=Math.min(...nodes().map(n=>n.y));
    const w=Math.max(...nodes().map(n=>n.x+172))-minX;
    const h=Math.max(...nodes().map(n=>n.y+48+44*(Object.keys(spec(n).ports).length+Number(!!spec(n).output))))-minY;
    zoom=Math.min(1.15,(board.clientWidth-24)/w,(board.clientHeight-24)/h);
    x=(board.clientWidth-w*zoom)/2-minX*zoom;y=(board.clientHeight-h*zoom)/2-minY*zoom;
    transform();
  }
  el('minus').onclick=()=>zoomAt(.8);
  el('plus').onclick=()=>zoomAt(1.25);
  el('fit').onclick=fit;
  function choose(id,center=false){
    selected=id;
    el('selection').value=id;
    if(center){
      const n=find(id);
      zoom=Math.max(zoom,.9);
      x=board.clientWidth/2-(n.x+86)*zoom;y=20-n.y*zoom;
      transform();
    }
    details();
    inspect.scrollTop=0;
    updateButtons();
    draw();
  }
  el('selection').onchange=e=>choose(e.target.value,true);
  const svgNS='http://www.w3.org/2000/svg';
  function draw(){
    const wires=document.createElementNS(svgNS,'svg');
    world.replaceChildren(wires);
    const pos=n=>drag?.id===n.id?drag:n;
    for(const n of nodes()){
      const d=spec(n),p=pos(n);
      const card=make('div','sg-card'+(n.id===selected?' sg-active':''));
      card.dataset.node=n.id;
      card.style.left=p.x+'px';
      card.style.top=p.y+'px';
      const head=button('',()=>choose(n.id),'sg-handle');
      head.append(make('span','',d.title),make('small','',n.id));
      head.onkeydown=e=>{
        const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
        if(!delta)return;
        e.preventDefault();
        const step=e.shiftKey?40:10;
        change({id:n.id,x:n.x+step*delta[0],y:n.y+step*delta[1]},n.id);
        world.querySelector('[data-node="'+n.id+'"] .sg-handle')?.focus({preventScroll:true});
      };
      card.append(head);
      Object.entries(d.ports).forEach(([port,type],i)=>{
        const src=find(n.links[port]);
        const socket=button((src?'● ':'○ ')+(d.labels?.[port]??label(port)),()=>connect(n.id,port),'sg-socket');
        socket.dataset.port=port;
        tint(socket,type);
        card.append(socket);
        if(!src)return;
        const path=document.createElementNS(svgNS,'path');
        const ax=pos(src).x+170,ay=pos(src).y+68+44*Object.keys(spec(src).ports).length;
        const bx=p.x+2,by=p.y+68+44*i,bend=Math.max(36,Math.abs(bx-ax)*.45);
        path.setAttribute('d','M'+ax+' '+ay+' C'+(ax+bend)+' '+ay+' '+(bx-bend)+' '+by+' '+bx+' '+by);
        tint(path,type);
        wires.append(path);
      });
      if(d.output){
        const output=button(d.output+' ●',()=>source(n.id),'sg-socket sg-source');
        tint(output,d.output);
        output.setAttribute('aria-pressed',String(sending===n.id));
        card.append(output);
      }
      world.append(card);
    }
  }
  board.onpointerdown=e=>{
    if(job||drag||e.button!==0||e.target.closest('.sg-socket'))return;
    const id=e.target.closest('.sg-card')?.dataset.node;
    const point=id?find(id):{x,y};
    drag={id,pointer:e.pointerId,startX:e.clientX,startY:e.clientY,ox:point.x,oy:point.y,x:point.x,y:point.y};
    board.setPointerCapture(e.pointerId);
  };
  board.onpointermove=e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    const factor=drag.id?zoom:1;
    drag.x=drag.ox+(e.clientX-drag.startX)/factor;
    drag.y=drag.oy+(e.clientY-drag.startY)/factor;
    if(drag.id)draw();
    else{x=drag.x;y=drag.y;transform();}
  };
  board.onpointerup=e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    const last=drag;drag=null;
    if(last.id){
      if(Math.hypot(last.x-last.ox,last.y-last.oy)>3)
        change({id:last.id,x:Math.round(last.x),y:Math.round(last.y)},last.id);
      else choose(last.id);
    }
  };
  board.onlostpointercapture=()=>{
    if(drag){drag=null;draw();}
  };
  function refresh(){
    sending=null;
    if(!find(selected))selected=nodes()[0].id;
    el('selection').replaceChildren(...nodes().map(n=>new Option(n.id+' · '+spec(n).title,n.id)));
    choose(selected);
    preview();
  }
  el('undo').onclick=()=>{history.undo();refresh();};
  el('redo').onclick=()=>{history.redo();refresh();};
  function add(n){
    n.id=freeId(nodes());
    n.x=Math.round((board.clientWidth/2-x)/zoom)-86;
    n.y=Math.round((42-y)/zoom);
    change({add:n},n.id);
    if(find(n.id))choose(n.id,true);
  };
  el('add').onclick=()=>add(node(el('kind').value,'new'));
  let shelf;
  const drawer=el('drawer');
  const resolution=el('resolution'),exportChannel=el('export-channel'),streamStatus=el('render-status');
  resolution.replaceChildren(...resolutions.map(n=>new Option(n+' px',n)));
  resolution.value='2048';
  function syncOutputs(){
    const links=nodes().find(n=>n.type==='surface').links;
    const connected=Object.keys(channels).filter(key=>links[key]);
    exportChannel.replaceChildren(...connected.map(k=>new Option(channels[k],k)));
    if(connected.includes(el('channel').value))exportChannel.value=el('channel').value;
    streamStatus.textContent='';
  }
  let transfer;
  function cancelTransfer(){transfer?.abort();}
  drawer.addEventListener('close',cancelTransfer);
  lifetime.signal.addEventListener('abort',cancelTransfer);
  el('cancel-export').onclick=cancelTransfer;
  async function exportGraph(asFile){
    if(transfer)return;
    const control=new AbortController(),signal=control.signal;
    transfer=control;
    for(const item of drawer.querySelectorAll('input,select,button'))
      if(!['sg-dismiss','sg-cancel-export'].includes(item.id))item.disabled=true;
    el('cancel-export').hidden=false;
    streamStatus.textContent='Preparing sources…';
    try{
      const name=exportChannel.value,n=+resolution.value;
      const source=await input();
      await provideFields([name]);
      signal.throwIfAborted();
      const request=jobFor(history.value,name,n,source?.image,fieldBytes);
      const prefix='Sculta-'+name+'-'+n;
      if(!window.NativeBridge?.saveExport)throw Error('Open the Android editor to save files.');
      if(asFile){
        const bytes=new TextEncoder().encode(JSON.stringify(request));
        window.NativeBridge.saveExport(prefix+'.scultasurface','application/json',bytesToBase64(bytes));
        streamStatus.textContent='Job ready for desktop rendering.';
        return;
      }
      const blocks=[];
      let total=0;
      const stats=await renderJob(request,bytes=>{
        total+=bytes.length;
        if(total>25*1024*1024)throw Error('PNG exceeds 25 MiB. Save a desktop job or reduce resolution.');
        blocks.push(bytes);
      },{signal,progress:f=>{
        checkBinding();
        streamStatus.textContent='Rendering '+n+' px · '+Math.floor(100*f)+'%';
      }});
      checkBinding();
      signal.throwIfAborted();
      const payload=new Uint8Array(total);
      let offset=0;
      for(const bytes of blocks){payload.set(bytes,offset);offset+=bytes.length;}
      blocks.length=0;
      window.NativeBridge.saveExport(prefix+'.png','image/png',bytesToBase64(payload));
      streamStatus.textContent='PNG ready · '+stats.tiles+' tiles · '+(total/1048576).toFixed(2)+' MiB';
    }catch(e){
      streamStatus.textContent=signal.aborted?'Export cancelled.':e.message;
    }finally{
      transfer=null;
      el('cancel-export').hidden=true;
      for(const item of drawer.querySelectorAll('input,select,button'))item.disabled=false;
      el('forget').disabled=!shelf.has(el('shelf').value);
      el('group').disabled=['surface','group'].includes(find(selected).type);
    }
  }
  el('export-png').onclick=()=>exportGraph(false);
  el('export-job').onclick=()=>exportGraph(true);

  function list(value){
    shelf=loadLibrary(localStorage);
    el('shelf').replaceChildren(new Option('Studio · Wood grain',''),
      new Option('Smart · Weathered paint','@weather'),
      ...Object.entries(physicalNames).map(([id,name])=>new Option('Physical · '+name,'@'+id)),
      ...Object.entries(titles).map(([id,name])=>new Option('Studio · '+name,'@'+id)),
      ...[...shelf].map(([key,preset])=>new Option((preset.type==='group'?'Node · ':'Graph · ')+key,key)));
    el('shelf').value=value??'';
    el('forget').disabled=!shelf.has(el('shelf').value);
  }
  function leave(){
    drawer.close();
    el('name').value='';
    el('feedback').textContent='';
  }
  el('dismiss').onclick=leave;
  el('shelf').onchange=()=>{el('forget').disabled=!shelf.has(el('shelf').value);};
  el('library').onclick=()=>{
    el('group').disabled=['surface','group'].includes(find(selected).type);
    el('group').textContent='Save '+selected+' as node';
    try{list(el('shelf').value);syncOutputs();drawer.showModal();}catch(e){fail(e);}
  };
  function store(group){
    const title=el('name').value.trim();
    try{
      storeEntry(localStorage,title,group?makeGroup(history.value,selected,title):history.value);
      list(title);
      el('feedback').textContent='Saved '+title+' on this device.';
    }catch(e){el('feedback').textContent=e.message;}
  }
  el('save').onclick=()=>store(false);
  el('group').onclick=()=>store(true);
  el('load').onclick=()=>{
    const selectedItem=el('shelf').value;
    const item=selectedItem==='@weather'?weathered():selectedItem.startsWith('@')?(studio[selectedItem.slice(1)]??physicalStudio[selectedItem.slice(1)])():
      structuredClone(shelf.get(selectedItem)??driftwood());
    leave();
    if(item.type==='group')return add(item);
    history.replace(item);
    selected=item.nodes[0].id;
    el('channel').value=selectedItem.startsWith('@')&&
      (Object.hasOwn(physicalStudio,selectedItem.slice(1))||Object.hasOwn(finishes,selectedItem.slice(1)))?'all':'map';
    refresh();
    fit();
  };
  el('vary').onclick=()=>{
    try{
      const next=variation(history.value,el('seed').valueAsNumber);
      if(JSON.stringify(next)===JSON.stringify(history.value))throw Error('Add a seeded generator or try another seed.');
      history.replace(next);
      leave();
      refresh();
    }catch(e){el('feedback').textContent=e.message;}
  };
  el('forget').onclick=()=>{
    const title=el('shelf').value;
    if(!title||!confirm('Remove “'+title+'” from this device?'))return;
    try{
      storeEntry(localStorage,title,null);
      list();
      el('feedback').textContent='Removed '+title+'.';
    }catch(e){el('feedback').textContent=e.message;}
  };
  el('delete').onclick=()=>change({remove:selected});
  dialog.onkeydown=e=>{
    if(job||drawer.open||lit.open||e.target.matches('input,select'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();e.stopPropagation();
      el(e.shiftKey?'redo':'undo').click();
    }
  };
  document.body.append(dialog);
  dialog.showModal();
  refresh();
  fit();
}
