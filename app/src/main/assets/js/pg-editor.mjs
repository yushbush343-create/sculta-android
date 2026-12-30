import {createPgJobs} from './pg-host.mjs';
import {createPgWorkerClient} from './pg-worker-client.mjs';
import {registryForGraph,collapseToSubgraph,exposeParameter,setExposedParameter} from './pg-runtime.mjs';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const clone=v=>structuredClone(v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const W=208, ROW=44, HEIGHT=n=>ROW*(1+Math.max(1,n.inputs.length,n.outputs.length));
const defOf=(r,t)=>r instanceof Map?r.get(t):r[t];
const entries=r=>r instanceof Map?[...r.entries()]:Object.entries(r);
const ports=(def,side)=>Object.entries(def?.[side]??{}).map(([name,v])=>({name,type:typeof v==='string'?v:v.type,default:typeof v==='object'?v.default:undefined}));
const shape=(r,n)=>({inputs:ports(defOf(r,n.type),'inputs'),outputs:ports(defOf(r,n.type),'outputs')});
const label=(r,t)=>defOf(r,t)?.label??t.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]/g,' ');
const tag=(doc,name,props={},...children)=>{
 const el=doc.createElement(name);for(const [k,v] of Object.entries(props)){
  if(k==='className'||k==='textContent'||k==='value'||k==='disabled'||k==='checked'||k==='hidden')el[k]=v;
  else if(k.startsWith('on'))el.addEventListener(k.slice(2).toLowerCase(),v);
  else el.setAttribute(k,String(v));
 }el.append(...children.filter(x=>x!=null));return el;
};
const sv=(doc,name,props={})=>{const el=doc.createElementNS('http://www.w3.org/2000/svg',name);for(const [k,v]of Object.entries(props))el.setAttribute(k,String(v));return el;};

export function createPgHistory(initial,validate=g=>g,limit=50,maxHistoryBytes=8*1024*1024){
 let graph=clone(validate(clone(initial))??initial),undo=[],redo=[],undoBytes=0,redoBytes=0;
 const get=()=>clone(graph),size=g=>JSON.stringify(g).length*2;
 const item=g=>({value:g,bytes:size(g)});
 function remember(queue,entry,key){
  queue.push(entry);if(key==='undo')undoBytes+=entry.bytes;else redoBytes+=entry.bytes;
  while(queue.length>limit||undoBytes+redoBytes>maxHistoryBytes){
   const removed=queue.shift();if(!removed)break;
   if(key==='undo')undoBytes-=removed.bytes;else redoBytes-=removed.bytes;
  }
 }
 function commit(next){
  const validated=clone(validate(clone(next))??next);if(same(graph,validated))return get();
  redo=[];redoBytes=0;
  remember(undo,item(graph),'undo');graph=validated;return get();
 }
 return {get,commit,
  undo(){if(undo.length){const previous=undo.pop();undoBytes-=previous.bytes;remember(redo,item(graph),'redo');graph=previous.value;}return get();},
  redo(){if(redo.length){const next=redo.pop();redoBytes-=next.bytes;remember(undo,item(graph),'undo');graph=next.value;}return get();},
  reset(next){graph=clone(validate(clone(next))??next);undo=[];redo=[];undoBytes=redoBytes=0;return get();},
  canUndo:()=>!!undo.length,canRedo:()=>!!redo.length};
}
export function wireGraph(graph,from,to){
 if(!Array.isArray(from)||!Array.isArray(to)||from.length!==2||to.length!==2)throw Error('Invalid socket.');
 const ids=new Set(graph.nodes.map(n=>n.id));if(!ids.has(from[0])||!ids.has(to[0]))throw Error('Node no longer exists.');
 if(from[0]===to[0])throw Error('Connection would make a cycle.');
 const edges=graph.edges.filter(e=>!same(e.to,to)),seen=new Set(),pending=[to[0]];
 while(pending.length){const id=pending.pop();if(id===from[0])throw Error('Connection would make a cycle.');if(seen.has(id))continue;seen.add(id);
  for(const e of edges)if(e.from[0]===id)pending.push(e.to[0]);}
 return {...graph,edges:[...edges,{from:[...from],to:[...to]}]};
}
export function deleteNodes(graph,ids){
 if(ids.has(graph.output?.[0]))throw Error('Select a different graph output before deleting this node.');
 return {...graph,nodes:graph.nodes.filter(n=>!ids.has(n.id)),edges:graph.edges.filter(e=>!ids.has(e.from[0])&&!ids.has(e.to[0])),...(graph.exposed?{exposed:Object.fromEntries(Object.entries(graph.exposed).filter(([,p])=>!ids.has(p.nodeId)))}:{})};
}
export function zoomAt(view,factor,px,py){
 const zoom=clamp(view.zoom*factor,.2,2.5),k=zoom/view.zoom;
 return {zoom,x:px-(px-view.x)*k,y:py-(py-view.y)*k};
}
export function fitGraph(nodes,width,height,dimensions=()=>ROW*3){
 if(!nodes.length||width<=0||height<=0)return{x:20,y:20,zoom:1};
 const left=Math.min(...nodes.map(n=>n.x??0)),top=Math.min(...nodes.map(n=>n.y??0));
 const right=Math.max(...nodes.map(n=>(n.x??0)+W)),bottom=Math.max(...nodes.map(n=>(n.y??0)+dimensions(n)));
 const zoom=clamp(Math.min((width-32)/Math.max(1,right-left),(height-32)/Math.max(1,bottom-top)),.2,1);
 return {zoom,x:(width-(left+right)*zoom)/2,y:(height-(top+bottom)*zoom)/2};
}
function defaults(def){
 const out=clone(def?.defaults??{});
 for(const [k,p]of Object.entries(def?.params??{}))if(!(k in out)&&p&&typeof p==='object'&&p.default!==undefined)out[k]=clone(p.default);
 for(const p of ports(def,'inputs'))if(!(p.name in out)&&p.default!==undefined)out[p.name]=clone(p.default);
 return out;
}
function paramValue(type,value){
 if(type==='boolean'||type==='bool'){if(typeof value!=='boolean')throw Error('Expected a boolean.');return value;}
 if(['number','scalar','float','int','integer','seed'].includes(type)){const n=Number(value);if(!Number.isFinite(n)||value==='')throw Error('Expected a finite number.');if(['int','integer','seed'].includes(type)&&!Number.isInteger(n))throw Error('Expected an integer.');return n;}
 return value;
}

export const PG_LIBRARY_KEY='sculta.procedural.library.v1';
const PG_PRESET_SCHEMA='sculta.pg-preset',PRESET_LIMIT=64,PRESET_BYTES=4*1024*1024;
const byteLength=text=>new TextEncoder().encode(text).byteLength;
export function createPgLibrary(storage,validate=g=>g){
 const memory=storage??{getItem:()=>null,setItem:()=>{}};
 let records=[];
 const check=(name,graph)=>{
  if(typeof name!=='string'||!name.trim()||name.trim().length>80)throw Error('Preset name must be 1–80 characters.');
  return {name:name.trim(),graph:clone(validate(clone(graph))??graph)};
 };
 const key=name=>String(name).trim().toLocaleLowerCase();
 const parse=data=>{
  if(typeof data!=='string'||byteLength(data)>PRESET_BYTES)throw Error('Preset file exceeds 4 MiB.');
  const value=JSON.parse(data);
  if(value?.schema!==PG_PRESET_SCHEMA||value.version!==1)throw Error('Unsupported procedural preset.');
  return check(value.name,value.graph);
 };
 const store=items=>{
  const text=JSON.stringify(items);if(byteLength(text)>PRESET_BYTES)throw Error('Procedural library exceeds 4 MiB.');
  memory.setItem(PG_LIBRARY_KEY,text);records=items;
 };
 const raw=memory.getItem(PG_LIBRARY_KEY);
 if(raw!==null){if(byteLength(raw)>PRESET_BYTES)throw Error('Stored procedural library exceeds budget.');const value=JSON.parse(raw);if(!Array.isArray(value)||value.length>PRESET_LIMIT)throw Error('Invalid stored procedural library.');records=value.map(r=>check(r.name,r.graph));if(new Set(records.map(r=>key(r.name))).size!==records.length)throw Error('Duplicate stored preset names.');}
 function save(name,graph){
  const entry=check(name,graph);if(records.length>=PRESET_LIMIT)throw Error('Library holds at most 64 presets.');
  if(records.some(r=>key(r.name)===key(entry.name)))throw Error('Preset name already exists.');
  store([...records,entry]);return clone(entry);
 }
 const find=name=>{const entry=records.find(r=>key(r.name)===key(name));if(!entry)throw Error('Preset not found.');return entry;};
 return {list:()=>clone(records),save,remove:name=>{find(name);store(records.filter(r=>key(r.name)!==key(name)));},import:text=>{const r=parse(text);return save(r.name,r.graph);},export:name=>encodePgPreset(find(name).name,find(name).graph),get:name=>clone(find(name))};
}
export function encodePgPreset(name,graph){
 const text=JSON.stringify({schema:PG_PRESET_SCHEMA,version:1,name,graph});
 if(byteLength(text)>PRESET_BYTES)throw Error('Preset exceeds budget.');return text;
}
// Small original orthographic geometry thumbnail: actual triangles, not a
// generator icon. Limit triangle samples to keep processing bounded.
export function drawPgThumbnail(canvas,geometry){
 const ctx=canvas.getContext('2d'),width=canvas.width,height=canvas.height;
 ctx.fillStyle='#14272b';ctx.fillRect(0,0,width,height);
 const instanced=Array.isArray(geometry?.groups);
 if(!instanced&&!Array.isArray(geometry?.parts))return false;
 const triangles=[];
 const count=instanced?geometry.groups.reduce((n,g)=>n+g.prototype.indices.length/3*g.matrices.length/16,0):geometry.parts.reduce((n,p)=>n+p.indices.length/3,0);
 if(!count)return false;
 const step=Math.max(1,Math.ceil(count/6000));
 let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,index=0;
 function project(pos,i,m,offset){let x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2];
  if(m){[x,y,z]=[m[offset]*x+m[offset+4]*y+m[offset+8]*z+m[offset+12],m[offset+1]*x+m[offset+5]*y+m[offset+9]*z+m[offset+13],m[offset+2]*x+m[offset+6]*y+m[offset+10]*z+m[offset+14]];}
  return [(x-z)*.707,-y*.78+(x+z)*.44,y*.55+(x+z)*.55];
 }
 function sample(p,m,offset){
  const {positions,indices,colors}=p;
  for(let i=0;i<indices.length;i+=3){
   if(index++%step)continue;
   const a=project(positions,indices[i],m,offset),b=project(positions,indices[i+1],m,offset),c=project(positions,indices[i+2],m,offset);
   if(![...a,...b,...c].every(Number.isFinite))continue;
   for(const v of [a,b,c]){x0=Math.min(x0,v[0]);x1=Math.max(x1,v[0]);y0=Math.min(y0,v[1]);y1=Math.max(y1,v[1]);}
   let color=colors?Array.from(colors.subarray(indices[i]*3,indices[i]*3+3)):p.color;
   if(!Array.isArray(color)||color.length!==3)color=[.56,.65,.59];
   const area=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
   if(Math.abs(area)<1e-10)continue;
   // Directional shading gives the flat triangle preview readable shape.
   const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
   const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,length=Math.hypot(nx,ny,nz)||1;
   const shade=.58+.42*Math.abs((nx*-.35+ny*-.67+nz*.65)/length);
   triangles.push({v:[a,b,c],depth:(a[2]+b[2]+c[2])/3,color:color.map(v=>v*shade)});
  }
 }
 if(instanced)for(const g of geometry.groups)for(let i=0;i<g.matrices.length;i+=16)sample(g.prototype,g.matrices,i);
 else for(const p of geometry.parts)sample(p);
 if(!triangles.length)return false;
 const scale=Math.min((width-12)/Math.max(.001,x1-x0),(height-12)/Math.max(.001,y1-y0)),ox=(width-scale*(x0+x1))/2,oy=(height-scale*(y0+y1))/2;
 for(const t of triangles.sort((a,b)=>a.depth-b.depth)){
  ctx.fillStyle='rgb('+t.color.map(v=>Math.round(clamp(v,0,1)*220)).join(',')+')';
  ctx.beginPath();t.v.forEach(([x,y],i)=>ctx[i?'lineTo':'moveTo'](ox+x*scale,oy+y*scale));ctx.closePath();ctx.fill();
 }
 return true;
}

// One visible page at a time, one independent worker, and a bounded page image
// cache. Generation never mutates editor graph state or steals the live worker.
export function mountPgGallery(root,{presets=[],getSaved=()=>[],load,active=()=>true,workerFactory=createPgWorkerClient}){
 const doc=root.ownerDocument, h=(...a)=>tag(doc,...a),btn=(text,fn,props={})=>h('button',{type:'button',textContent:text,onclick:fn,...props});
 const search=h('input',{type:'search',placeholder:'Find a procedural preset','aria-label':'Preset search'});
 const category=h('select',{'aria-label':'Preset category'},h('option',{value:'All',textContent:'All categories'}),...Array.from(new Set(presets.map(p=>p.category??'Geometry').concat('Saved'))).map(value=>h('option',{value,textContent:value})));
 const cards=h('div',{className:'pg-gallery-grid'}),status=h('p',{className:'pg-gallery-status',role:'status'});
 const prev=btn('Previous presets',()=>{page=Math.max(0,page-1);refresh();}),next=btn('Next presets',()=>{page++;refresh();});
 const pauseButton=btn('Cancel thumbnails',()=>cancel());
 const retryButton=btn('Generate thumbnails',()=>refresh());
 const count=h('output',{'aria-label':'Preset page'});
 const shell=h('section',{className:'pg-gallery','aria-label':'Procedural preset gallery'},h('div',{className:'pg-toolbar'},search,category),h('div',{className:'pg-toolbar'},prev,count,next),cards,h('div',{className:'pg-toolbar'},pauseButton,retryButton),status);
 shell.dataset.busy='false';root.append(shell);
 const cache=new Map(),PAGE=8,MAX_CACHE=64,CACHE_BYTES=2*1024*1024;let page=0,token=0,client=null,controller=null,cacheBytes=0,disposed=false;
 function cancel(){
  token++;controller?.abort();controller=null;client?.dispose();client=null;shell.dataset.busy='false';pauseButton.disabled=true;status.textContent='Thumbnail generation paused.';
 }
 function filtered(){
  const words=search.value.toLowerCase().trim().split(/\s+/),section=category.value;
  return [...presets.map(p=>({...p,category:p.category??'Geometry'})),...getSaved().map(p=>({...p,category:'Saved'}))].filter(p=>(section==='All'||p.category===section)&&words.every(word=>(p.name+' '+p.category).toLowerCase().includes(word)));
 }
 function remember(key,data){
  if(cache.has(key)){cacheBytes-=(key.length+cache.get(key).length)*2;cache.delete(key);}
  cache.set(key,data);cacheBytes+=(key.length+data.length)*2;
  while(cache.size>MAX_CACHE||cacheBytes>CACHE_BYTES){const k=cache.keys().next().value;if(k===undefined)break;cacheBytes-=(k.length+cache.get(k).length)*2;cache.delete(k);}
 }
 async function cachedImage(canvas,data){
  const img=new Image();img.src=data;await img.decode();canvas.getContext('2d').drawImage(img,0,0);canvas.dataset.rendered='true';
 }
 async function run(items,epoch){
  if(!items.length||!active()||disposed)return;
  controller=new AbortController();const signal=controller.signal;
  let completed=0,rendered=0;
  shell.dataset.busy='true';pauseButton.disabled=false;status.textContent='Generating editable recipe thumbnails…';
  try{
   for(const item of items){
    if(signal.aborted||epoch!==token||disposed||!active())return;
    const {preset,canvas,caption}=item,key=preset.category+'|'+preset.name+'|'+JSON.stringify(preset.graph);
    try{
     const data=cache.get(key);
     if(data){await cachedImage(canvas,data);caption.textContent='Generated geometry';}
     else{
      client??=workerFactory();const result=await client.evaluate(preset.graph,{signal,quality:'high'});
      if(signal.aborted||epoch!==token||disposed||!active())return;
      if(!drawPgThumbnail(canvas,result))throw Error('No visible mesh.');
      canvas.dataset.rendered='true';caption.textContent='Generated geometry';
      remember(key,canvas.toDataURL('image/webp',.8));
     }
     if(canvas.dataset.rendered==='true')rendered++;
    }catch(error){
     if(signal.aborted||epoch!==token)return;
     caption.textContent='Preview unavailable: '+String(error?.message??error).slice(0,160);caption.classList.add('pg-error');
    }
    if(signal.aborted||epoch!==token)return;
    completed++;status.textContent=rendered+' rendered · '+completed+' of '+items.length+' checked.';
    // Yield a browser frame between jobs. Thumbnail sampling is bounded on
    // the main thread while geometry evaluation is isolated in the worker.
    await new Promise(r=>setTimeout(r,0));
   }
  }finally{
   if(epoch===token){client?.dispose();client=null;controller=null;shell.dataset.busy='false';pauseButton.disabled=true;}
  }
 }
 function refresh(){
  cancel();if(disposed)return;
  const results=filtered(),pages=Math.max(1,Math.ceil(results.length/PAGE));page=Math.min(page,pages-1);
  count.textContent=(page+1)+' / '+pages+' · '+results.length+' presets';prev.disabled=page===0;next.disabled=page>=pages-1;
  const jobs=[];
  cards.replaceChildren(...results.slice(page*PAGE,(page+1)*PAGE).map(preset=>{
   const canvas=h('canvas',{width:136,height:90,'aria-label':preset.name+' geometry thumbnail'}),caption=h('span',{className:'pg-thumb-status',textContent:'Thumbnail pending'});
   const card=btn('',()=>load(clone(preset.graph),preset),{'aria-label':'Load '+preset.name+' preset',className:'pg-preset-card'});
   card.dataset.name=preset.name;card.append(canvas,h('strong',{textContent:preset.name}),h('small',{textContent:preset.category}),caption);
   jobs.push({preset,canvas,caption});return card;
  }));
  if(!jobs.length){status.textContent='No matching presets.';return;}
  status.textContent='Open the library to generate current page thumbnails.';
  const epoch=token;
  run(jobs,epoch).catch(error=>{if(epoch===token)status.textContent=String(error?.message??error);});
 }
 search.addEventListener('input',()=>{page=0;refresh();});category.addEventListener('change',()=>{page=0;refresh();});
 return {refresh,cancel,dispose(){disposed=true;cancel();cache.clear();cacheBytes=0;shell.remove();}};
}

/**
 * Touch graph editing is intentionally independent of the evaluator and 3D scene.
 * validate(graph) must return normalized, syntactically valid drafts and reject
 * cycles/invalid socket types; evaluation errors are displayed without changes.
 */
export function mountPgEditor(root,{registry,initialGraph,validate=g=>g,onChange=()=>{},evaluate,onPreview=()=>{},onBake=()=>{},presets=[],bodyMode=false,onImportRequest,onExportPreset}){
 const doc=root.ownerDocument, window=doc.defaultView, h=(...a)=>tag(doc,...a), btn=(label,fn,extra={})=>h('button',{type:'button',textContent:label,onclick:fn,...extra});
 const history=createPgHistory(initialGraph,validate), selection=new Set(),fingers=new Map();
 let gallery=null;
 let graph=history.get(),activeRegistry=registryForGraph(graph,registry),view={x:20,y:20,zoom:1},wire=null,drag=null,multi=false,auto=false,autoTimer=null,busy=false,disposed=false,viewFit=false;
 const status=h('p',{className:'pg-status',role:'status','aria-live':'polite',textContent:'Add a node or choose a preset. Connect outputs to inputs, choose a geometry output, then preview.'});
 const say=(text,bad=false)=>{status.textContent=String(text);status.classList.toggle('pg-error',bad);};
 const reportError=e=>say(e?.message??e,true);
 const guard=fn=>async e=>{try{await fn(e);}catch(error){reportError(error);}};
 const thumbnail=h('canvas',{width:180,height:112,className:'pg-thumb','aria-label':'Generated geometry thumbnail',hidden:true});
 const qualitySelect=h('select',{'aria-label':'Preview budget',title:'Limits generation budget, not topology. Lower node detail to fit.'},...[
  ['draft','Draft budget'],['preview','Balanced budget'],['high','High budget']
 ].map(([value,textContent])=>h('option',{value,textContent})));qualitySelect.value='preview';
 const progress=h('progress',{max:1,hidden:true,'aria-label':'Generation progress'});
 const run=createPgJobs({evaluate,getPreviewQuality:()=>qualitySelect.value,onPreview:async(g,d,signal)=>{await onPreview(g,d,signal);if(!signal.aborted){thumbnail.hidden=!drawPgThumbnail(thumbnail,g);say('Preview ready. Bake to create editable meshes.');}},onError:reportError,onProgress:v=>{
  const amount=typeof v==='number'?v:v?.fraction??v?.progress;
  if(Number.isFinite(amount))progress.value=clamp(amount,0,1);
 },onBusy:(b,kind)=>{busy=b;progress.hidden=!b;progress.removeAttribute('value');previewButton.disabled=b;bakeButton.disabled=b;cancelButton.disabled=!b;if(b)say(kind==='bake'?'Generating final geometry…':'Generating preview…');}});
 const schedule=()=>{clearTimeout(autoTimer);if(auto&&!disposed)autoTimer=setTimeout(()=>run.preview(graph).catch(reportError),140);};
 function changed(next){graph=next;activeRegistry=registryForGraph(graph,registry);catalog();selection.forEach(id=>{if(!graph.nodes.some(n=>n.id===id))selection.delete(id);});wire=null;run.cancel();thumbnail.hidden=true;onChange(clone(graph));render();schedule();}
 const commit=next=>changed(history.commit(next));
 function updateNode(id,params){const next=clone(graph);const n=next.nodes.find(n=>n.id===id);if(!n)throw Error('Node no longer exists.');n.params=params;commit(next);}
 const choose=(id,add=false)=>{if(!add)selection.clear();if(add&&selection.has(id))selection.delete(id);else selection.add(id);render();};
 const outputOf=id=>graph.output?.[0]===id?graph.output[1]:null;
 const seed=h('input',{type:'number',min:0,max:2147483647,step:1,'aria-label':'Graph seed'});
 seed.addEventListener('change',guard(()=>{const value=Number(seed.value);if(!Number.isSafeInteger(value)||value<0||value>2147483647)throw Error('Seed must be an integer in 0–2147483647.');commit({...graph,seed:value});}));
 const search=h('input',{type:'search',placeholder:'Search nodes','aria-label':'Search nodes'});
 const nodeType=h('select',{'aria-label':'Node type'}), presetSelect=h('select',{'aria-label':'Procedural presets'},h('option',{value:'',textContent:'Choose a preset'}));
 for(const [i,p]of presets.entries())presetSelect.append(h('option',{value:String(i),textContent:p.name??p.label??p.id??'Preset '+(i+1)}));
 function catalog(){const terms=search.value.toLowerCase().trim().split(/\s+/);const current=nodeType.value;nodeType.replaceChildren(...entries(activeRegistry).filter(([t,d])=>terms.every(q=>(t+' '+label(activeRegistry,t)+' '+(d.category??'')).toLowerCase().includes(q))).sort(([a],[b])=>label(activeRegistry,a).localeCompare(label(activeRegistry,b))).map(([t,d])=>h('option',{value:t,textContent:label(activeRegistry,t)+' · '+(d.category??'Geometry')})));if([...nodeType.options].some(o=>o.value===current))nodeType.value=current;}
 search.addEventListener('input',catalog);catalog();
 const add=btn('Add node',guard(()=>{
   const type=nodeType.value,def=defOf(activeRegistry,type);if(!def)throw Error('Choose an available node.');
   let i=1;while(graph.nodes.some(n=>n.id==='n'+i))i++;
   const id='n'+i; const x=Math.round((board.clientWidth/2-view.x)/view.zoom-W/2),y=Math.round((24-view.y)/view.zoom);
   let at=y;const dims=shape(activeRegistry,{type});while(graph.nodes.some(n=>Math.abs((n.x??0)-x)<W+12&&at<(n.y??0)+HEIGHT(shape(activeRegistry,n))+16&&at+HEIGHT(dims)+16>(n.y??0)))at+=HEIGHT(dims)+20;
   const n={id,type,x,y:at,params:defaults(def)};selection.clear();selection.add(id);
   const output=graph.output??[id,Object.keys(def.outputs??{})[0]];commit({...graph,nodes:[...graph.nodes,n],output});
   // Bring the new node into view at usable touch scale.
   const zoom=Math.max(1,view.zoom);setView({zoom,x:board.clientWidth/2-(x+W/2)*zoom,y:24-at*zoom});
 }));
 const multiButton=btn('Multi-select',()=>{multi=!multi;multiButton.setAttribute('aria-pressed',String(multi));},{'aria-pressed':'false'});
 const deleteButton=btn('Delete selected',guard(()=>{if(selection.size)commit(deleteNodes(graph,selection));}));
 const undoButton=btn('Undo',guard(()=>changed(history.undo()))),redoButton=btn('Redo',guard(()=>changed(history.redo())));
 const previewButton=btn('Preview',guard(()=>run.preview(graph))),bakeButton=btn('Bake',guard(()=>run.bake(graph,onBake)));
 const cancelButton=btn('Cancel',()=>{clearTimeout(autoTimer);run.cancel();say('Generation cancelled.');},{disabled:true});
 qualitySelect.addEventListener('change',()=>{clearTimeout(autoTimer);run.cancel();thumbnail.hidden=true;const labels={draft:'Draft: 75k vertices, 50k triangles, 12 MiB',preview:'Balanced: 200k vertices, 150k triangles, 32 MiB',high:'High: 350k vertices, 350k triangles, 48 MiB'};say(labels[qualitySelect.value]+' maximum intermediate budget. Lower node detail if generation exceeds it.');schedule();});
 const autoCheck=h('input',{type:'checkbox','aria-label':'Live preview'});autoCheck.addEventListener('change',()=>{auto=autoCheck.checked;if(auto)schedule();else clearTimeout(autoTimer);});
 const viewWorld=h('div',{className:'pg-world'}),wires=sv(doc,'svg',{class:'pg-wires','aria-hidden':'true'}),cards=h('div',{className:'pg-cards'});
 viewWorld.append(wires,cards);
 const board=h('div',{className:'pg-board',tabindex:0,role:'group','aria-label':'Geometry node canvas. Pan background, pinch zoom, select nodes and connect sockets.'},viewWorld);
 const minimap=sv(doc,'svg',{class:'pg-minimap',viewBox:'0 0 128 74','aria-label':'Graph minimap',role:'img'});
 const boardWrap=h('div',{className:'pg-board-wrap'},board,minimap);
 const zoomText=h('output',{textContent:'100%','aria-label':'Canvas zoom'});
 const inspector=h('div',{className:'pg-inspector',role:'group','aria-label':'Node inspector'});
 const groupName=h('input',{type:'text',placeholder:'Module name','aria-label':'Subgraph name',maxlength:56});
 const groupButton=btn('Group selected',guard(()=>{const name=groupName.value.trim();const next=collapseToSubgraph(graph,selection,name,registry);selection.clear();const call=next.nodes.find(n=>n.type==='module.'+name);if(call)selection.add(call.id);commit(next);fit();say('Reusable subgraph added to node catalog.');}));
 const exposedPanel=h('div',{className:'pg-inspector',role:'group','aria-label':'Exposed parameters'});
 function setView(next){view=next;viewWorld.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')';zoomText.textContent=Math.round(view.zoom*100)+'%';drawMap();}
 const point=e=>{const r=board.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top];};
 const toWorld=([x,y])=>[(x-view.x)/view.zoom,(y-view.y)/view.zoom];
 const emptyHint=h('div',{className:'pg-empty-hint',textContent:'Add a node to begin your procedural graph.'});board.append(emptyHint);
 const current=()=>drag?.kind==='move'&&drag.moved?{...graph,nodes:drag.moved}:graph;
 const portLocation=([id,p],side)=>{const n=current().nodes.find(n=>n.id===id);if(!n)return null;const list=shape(activeRegistry,n)[side],i=list.findIndex(v=>v.name===p);return i===-1?null:[(n.x??0)+(side==='outputs'?W:0),(n.y??0)+ROW*(i+1.5)];};
 const path=(a,b)=>{const d=Math.max(30,Math.abs(b[0]-a[0])/2);return 'M '+a.join(' ')+' C '+(a[0]+d)+' '+a[1]+' '+(b[0]-d)+' '+b[1]+' '+b.join(' ');};
 function drawWires(ghost){
  wires.replaceChildren(...graph.edges.flatMap(e=>{const a=portLocation(e.from,'outputs'),b=portLocation(e.to,'inputs');return a&&b?[sv(doc,'path',{d:path(a,b),class:'pg-wire'})]:[];}));
  if(wire&&ghost){const p=portLocation(wire.port,wire.out?'outputs':'inputs');if(p)wires.append(sv(doc,'path',{d:wire.out?path(p,ghost):path(ghost,p),class:'pg-wire pg-wire-ghost'}));}
 }
 function drawMap(){
  // A minimap must show the full graph, even when the editing zoom is clamped.
  const ns=current().nodes;if(!ns.length){minimap.replaceChildren();return;}
  const x0=Math.min(...ns.map(n=>n.x??0)),y0=Math.min(...ns.map(n=>n.y??0)),x1=Math.max(...ns.map(n=>(n.x??0)+W)),y1=Math.max(...ns.map(n=>(n.y??0)+HEIGHT(shape(activeRegistry,n))));
  const k=Math.min(118/Math.max(1,x1-x0),64/Math.max(1,y1-y0)), ox=(128-k*(x0+x1))/2,oy=(74-k*(y0+y1))/2;
  minimap.replaceChildren(...ns.map(n=>sv(doc,'rect',{x:ox+(n.x??0)*k,y:oy+(n.y??0)*k,width:W*k,height:HEIGHT(shape(activeRegistry,n))*k,rx:1,class:selection.has(n.id)?'pg-map-selected':'pg-map-node'})),
    sv(doc,'rect',{x:ox-view.x/view.zoom*k,y:oy-view.y/view.zoom*k,width:board.clientWidth/view.zoom*k,height:board.clientHeight/view.zoom*k,class:'pg-map-view'}));
 }
 function markPort(el,p,out,id){el.dataset.node=id;el.dataset.port=p.name;el.dataset.out=out?'1':'0';}
 function showCards(){
  emptyHint.hidden=graph.nodes.length>0;
  const focused=doc.activeElement;const focusLabel=focused&&cards.contains(focused)&&focused.getAttribute('aria-label');
  cards.replaceChildren(...graph.nodes.map(n=>{
    const d=shape(activeRegistry,n),name=label(activeRegistry,n.type);
    const side=(list,out)=>h('div',{className:out?'pg-outs':'pg-ins'},...list.map(p=>{
      const active=wire&&wire.out===out&&same(wire.port,[n.id,p.name]);
      const b=h('button',{type:'button',className:'pg-port',textContent:p.name,'aria-label':name+' '+(out?'output ':'input ')+p.name+' '+p.type,'aria-pressed':String(!!active)});
      markPort(b,p,out,n.id);b.title=p.type;return b;
    }));
    const head=h('button',{type:'button',className:'pg-card-head',textContent:name+(outputOf(n.id)?' · Output':''),'aria-label':'Select '+name+' '+n.id,'aria-pressed':String(selection.has(n.id))});
    const c=h('div',{className:'pg-card'+(selection.has(n.id)?' pg-selected':'')},head,h('div',{className:'pg-sockets'},side(d.inputs,false),side(d.outputs,true)));
    c.dataset.node=n.id;c.style.left=(n.x??0)+'px';c.style.top=(n.y??0)+'px';c.style.height=HEIGHT(d)+'px';return c;
  }));drawWires();drawMap();
  if(focusLabel&&!fingers.size){const next=[...cards.querySelectorAll('button')].find(el=>el.getAttribute('aria-label')===focusLabel);next?.focus({preventScroll:true});}
 }
 function tapPort(p){
  if(!wire){wire=p;say('Tap an '+(p.out?'input':'output')+' socket to connect.');showCards();return;}
  const a=wire;wire=null;
  if(a.out===p.out){say('Choose an output and an input.',true);showCards();return;}
  try{const [from,to]=a.out?[a.port,p.port]:[p.port,a.port];
    const fromNode=graph.nodes.find(n=>n.id===from[0]),toNode=graph.nodes.find(n=>n.id===to[0]);
    const lhs=shape(activeRegistry,fromNode).outputs.find(v=>v.name===from[1]),rhs=shape(activeRegistry,toNode).inputs.find(v=>v.name===to[1]);
    if(!lhs||!rhs)throw Error('Socket no longer exists.');
    commit(wireGraph(graph,from,to));say('Sockets connected.');
  }catch(error){reportError(error);showCards();}
 }
 const portAt=target=>{const p=target.closest?.('.pg-port');return p?{port:[p.dataset.node,p.dataset.port],out:p.dataset.out==='1'}:null;};
 function tap(target,add,local,isTouch){
  const p=portAt(target),n=target.closest?.('.pg-card')?.dataset.node;
  if(isTouch&&view.zoom<1&&n){const zoom=1;setView(zoomAt(view,zoom/view.zoom,...local));if(p)say('Zoomed in. Tap the socket again.');else choose(n,add);return;}
  if(p)tapPort(p);else if(n)choose(n,add);else {wire=null;if(!add)selection.clear();render();}
 }
 board.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;const at=point(e);fingers.set(e.pointerId,at);board.setPointerCapture(e.pointerId);
  if(fingers.size===2){drag={kind:'pinch'};wire=null;showCards();return;}if(fingers.size>1)return;
  const p=portAt(e.target),node=e.target.closest?.('.pg-card')?.dataset.node;
  drag={kind:p?'wire':node?'move':'pan',p,node,id:e.pointerId,target:e.target,start:at,view:{...view},moved:null,started:false,add:multi||e.shiftKey};
 });
 board.addEventListener('pointermove',e=>{
  if(!fingers.has(e.pointerId))return;const prev=[...fingers.values()],at=point(e);fingers.set(e.pointerId,at);
  if(drag?.kind==='pinch'){
    if(fingers.size===2){const [a,b]=prev,[c,d]=[...fingers.values()],m=[(a[0]+b[0])/2,(a[1]+b[1])/2],n=[(c[0]+d[0])/2,(c[1]+d[1])/2];const next=zoomAt(view,Math.hypot(c[0]-d[0],c[1]-d[1])/Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1])),...m);setView({...next,x:next.x+n[0]-m[0],y:next.y+n[1]-m[1]});}return;
  }
  if(drag?.id!==e.pointerId)return;const dx=at[0]-drag.start[0],dy=at[1]-drag.start[1];
  if(!drag.started){if(Math.hypot(dx,dy)<8)return;drag.started=true;if(drag.kind==='move'&&!selection.has(drag.node)){if(!drag.add)selection.clear();selection.add(drag.node);showCards();}if(drag.kind==='wire')wire=drag.p;}
  if(drag.kind==='pan')setView({...drag.view,x:drag.view.x+dx,y:drag.view.y+dy});
  if(drag.kind==='wire')drawWires(toWorld(at));
  if(drag.kind==='move'){
   drag.moved=graph.nodes.map(n=>selection.has(n.id)?{...n,x:Math.round((n.x??0)+dx/view.zoom),y:Math.round((n.y??0)+dy/view.zoom)}:n);
   const map=new Map(drag.moved.map(n=>[n.id,n]));for(const c of cards.children){const n=map.get(c.dataset.node);c.style.left=(n.x??0)+'px';c.style.top=(n.y??0)+'px';}drawWires();drawMap();
  }
 });
 function release(e){
  if(!fingers.delete(e.pointerId))return;
  if(drag?.kind==='pinch'){if(!fingers.size)drag=null;return;}
  if(drag?.id!==e.pointerId)return;
  const old=drag;drag=null;
  if(e.type!=='pointerup'){wire=null;showCards();return;}
  if(!old.started){tap(old.target,old.add,old.start,e.pointerType!=='mouse');return;}
  try{
   if(old.kind==='move'&&old.moved)commit({...graph,nodes:old.moved});
   if(old.kind==='wire'){const p=portAt(doc.elementFromPoint(e.clientX,e.clientY));if(p&&p.out!==old.p.out)tapPort(p);else{wire=null;showCards();}}
  }catch(error){reportError(error);showCards();}
 }
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])board.addEventListener(ev,release);
 board.addEventListener('wheel',e=>{e.preventDefault();setView(zoomAt(view,Math.exp(-e.deltaY/450),...point(e)));},{passive:false});
 board.addEventListener('focusin',e=>{
  if(fingers.size||!e.target.closest?.('.pg-card'))return;
  const b=board.getBoundingClientRect(),r=e.target.getBoundingClientRect();
  if(r.left>=b.left+4&&r.right<=b.right-4&&r.top>=b.top+4&&r.bottom<=b.bottom-4)return;
  const [x,y]=toWorld([(r.left+r.right)/2-b.left,(r.top+r.bottom)/2-b.top]),zoom=Math.max(1,view.zoom);
  board.scrollLeft=board.scrollTop=0;setView({zoom,x:board.clientWidth/2-x*zoom,y:board.clientHeight/2-y*zoom});
 });
 board.addEventListener('click',e=>{if(e.detail===0)tap(e.target,e.shiftKey||multi,[0,0],false);});
 board.addEventListener('keydown',e=>{
   if(e.key==='Escape'){drag=null;wire=null;showCards();e.preventDefault();}
   else if(selection.size&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
    const [dx,dy]={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];
    try{commit({...graph,nodes:graph.nodes.map(n=>selection.has(n.id)?{...n,x:(n.x??0)+dx,y:(n.y??0)+dy}:n)});}catch(error){reportError(error);}e.preventDefault();
   }
 });
 function nativePause(){gallery?.cancel();closeSubgraph();clearTimeout(autoTimer);run.cancel();const ids=[...fingers.keys()];fingers.clear();drag=null;wire=null;for(const id of ids)if(board.hasPointerCapture(id))board.releasePointerCapture(id);showCards();}
 window?.addEventListener('sculta-native-pause',nativePause);
 function fit(){setView(fitGraph(graph.nodes,board.clientWidth,board.clientHeight,n=>HEIGHT(shape(activeRegistry,n))));viewFit=true;}
 const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>{if(!viewFit&&board.clientWidth)fit();else drawMap();}):null;ro?.observe(board);
 minimap.addEventListener('click',fit);
 function renderInspector(){
  inspector.replaceChildren();
  if(selection.size!==1){inspector.append(h('p',{textContent:selection.size?selection.size+' nodes selected.':'Select a node to inspect its parameters.'}));return;}
  const n=graph.nodes.find(n=>selection.has(n.id));if(!n)return;const def=defOf(activeRegistry,n.type),d=shape(activeRegistry,n);
  inspector.append(h('h3',{textContent:label(activeRegistry,n.type)+' · '+n.id}));
  if(n.type.startsWith('module.')){
    const id=n.type.slice(7),module=graph.subgraphs?.[id];
    if(module){const body=h('textarea',{rows:6,'aria-label':'Subgraph body JSON'});body.value=JSON.stringify(module.graph,null,2);
      inspector.append(btn('Open subgraph canvas',guard(()=>openSubgraph(id))),h('details',{},h('summary',{textContent:'Edit reusable subgraph body'}),h('p',{textContent:'Edit the definition once to update every instance. The input mapping is preserved.'}),body,btn('Apply subgraph body',guard(()=>{const updated=JSON.parse(body.value);commit({...graph,subgraphs:{...graph.subgraphs,[id]:{...module,graph:updated}}});}))));
    }
  }
  if(def.description)inspector.append(h('p',{textContent:def.description}));
  for(const p of d.outputs)inspector.append(btn(outputOf(n.id)===p.name?'Output: '+p.name:'Use '+p.name+' as output',guard(()=>commit({...graph,output:[n.id,p.name]})),{'aria-pressed':String(outputOf(n.id)===p.name)}));
  for(const e of graph.edges)if(e.from[0]===n.id||e.to[0]===n.id)inspector.append(btn('Disconnect '+e.from.join('.')+' → '+e.to.join('.'),guard(()=>commit({...graph,edges:graph.edges.filter(x=>!same(x,e))}))));
  const params={...defaults(def),...n.params};
  for(const [k,value]of Object.entries(params)){
    const spec=def.params?.[k]??{},type=spec.type??(typeof value==='number'?'scalar':typeof value==='boolean'?'boolean':typeof value==='string'?'string':'json');
    if(Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)){
      const vec=h('div',{className:'pg-vector'}),axes=['X','Y','Z'];
      for(const [i,v]of value.entries()){const field=h('input',{type:'number',step:'any',value:String(v),'aria-label':k+' '+axes[i]});
       field.addEventListener('change',guard(()=>{const next=clone(value);next[i]=paramValue('scalar',field.value);updateNode(n.id,{...n.params,[k]:next});}));
       vec.append(h('label',{className:'pg-field'},h('span',{textContent:axes[i]}),field));
      }
      inspector.append(h('div',{className:'pg-field'},h('span',{textContent:spec.label??k}),vec));continue;
    }
    if(!['boolean','bool','number','scalar','float','int','integer','seed','string'].includes(type))continue;
    let field;
    if(['boolean','bool'].includes(type))field=h('input',{type:'checkbox',checked:!!value,'aria-label':k});
    else if(['number','scalar','float','int','integer','seed'].includes(type))field=h('input',{type:'number',step:spec.step??(['int','integer','seed'].includes(type)?1:'any'),value:String(value),'aria-label':k,...(spec.min!=null?{min:spec.min}:{}),...(spec.max!=null?{max:spec.max}:{})});
    else if(Array.isArray(spec.options)){field=h('select',{'aria-label':k},...spec.options.map(option=>h('option',{value:option,textContent:option})));field.value=String(value);}
    else field=h('input',{type:'text',value:String(value),'aria-label':k});
    field.addEventListener('change',guard(()=>{const next=paramValue(type,field.type==='checkbox'?field.checked:field.value);if(typeof next==='number'&&((spec.min!=null&&next<spec.min)||(spec.max!=null&&next>spec.max)))throw Error('Parameter '+k+' is outside its range.');updateNode(n.id,{...n.params,[k]:next});}));
    inspector.append(h('label',{className:'pg-field'},h('span',{textContent:spec.label??k}),field));
  }
  const exposable=Object.entries(params).flatMap(([param,value])=>{
    if(graph.edges.some(e=>same(e.to,[n.id,param]))||Object.values(graph.exposed??{}).some(p=>p.nodeId===n.id&&p.param===param))return [];
    let type=typeof value==='number'?'scalar':typeof value==='boolean'?'boolean':typeof value==='string'?'material':Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?'vector':null;
    const socket=ports(def,'inputs').find(p=>p.name===param);
    if(socket){type=({float:'scalar',bool:'boolean'})[socket.type]??socket.type;if(!['scalar','seed','boolean','material','vector','color'].includes(type))return [];}
    return type?[{param,type,value}]:[];
  });
  if(exposable.length&&!bodyMode){
    const choice=h('select',{'aria-label':'Parameter to expose'},...exposable.map(p=>h('option',{value:p.param,textContent:p.param})));
    const name=h('input',{type:'text',placeholder:'Parameter name','aria-label':'Exposed parameter name',maxlength:64});
    inspector.append(h('div',{className:'pg-toolbar'},choice,name,btn('Expose parameter',guard(()=>{const p=exposable.find(p=>p.param===choice.value);commit(exposeParameter(graph,{name:name.value.trim(),nodeId:n.id,param:p.param,type:p.type,default:p.value},registry));say('Parameter exposed in the graph controls.');}))));
  }
  const json=h('textarea',{rows:4,'aria-label':'Node parameter JSON'});json.value=JSON.stringify(n.params??{},null,2);
  inspector.append(h('label',{className:'pg-field'},h('span',{textContent:'Advanced parameters (JSON)'}),json),btn('Apply parameters',guard(()=>{const p=JSON.parse(json.value);if(!p||Array.isArray(p)||typeof p!=='object')throw Error('Parameters must be an object.');updateNode(n.id,p);}),{className:'pg-wide'}));
 }
 let modal=null,subeditor=null;
 function closeSubgraph(){subeditor?.dispose();subeditor=null;if(modal){modal.close();modal.remove();modal=null;}}
 function openSubgraph(id){
  closeSubgraph();
  const module=graph.subgraphs?.[id];if(!module)throw Error('Subgraph no longer exists.');
  const bodyRoot=h('div',{className:'pg-body-editor'});
  modal=h('dialog',{className:'pg-dialog','aria-label':'Edit reusable subgraph'},
   h('h3',{textContent:'Edit module · '+id}),
   h('p',{textContent:'Changes update all instances. External sockets and output type are preserved.'}),
   h('div',{className:'pg-toolbar'},
    btn('Apply subgraph',guard(()=>{const body=subeditor.getGraph();commit({...graph,subgraphs:{...graph.subgraphs,[id]:{...module,graph:body}}});closeSubgraph();say('Reusable subgraph updated.');})),
    btn('Cancel subgraph',closeSubgraph)),
   bodyRoot);
  root.append(modal);
  modal.addEventListener('cancel',e=>{e.preventDefault();closeSubgraph();});
  const localRegistry=registryForGraph(graph,registry);
  const validateBody=body=>{
   // The module's external socket mapping is part of its contract. Validate
   // against the full parent before allowing any local mutation.
   const normalized=validate({...graph,subgraphs:{...graph.subgraphs,[id]:{...module,graph:body}}});
   return normalized.subgraphs[id].graph;
  };
  subeditor=mountPgEditor(bodyRoot,{registry:localRegistry,initialGraph:module.graph,validate:validateBody,evaluate:()=>{throw Error('Preview the parent graph to evaluate a subgraph.');},bodyMode:true});
  modal.showModal();
 }
 function renderExposed(){
  exposedPanel.replaceChildren(h('h3',{textContent:'Exposed parameters'}));
  for(const [name,p]of Object.entries(graph.exposed??{})){
    const value=graph.nodes.find(n=>n.id===p.nodeId)?.params[p.param]??p.default;
    const boolean=p.type==='boolean',number=p.type==='scalar'||p.type==='seed',vector=p.type==='vector'||p.type==='color';
    const field=h('input',{type:boolean?'checkbox':number?'number':'text',...(boolean?{checked:value}:{value:vector?JSON.stringify(value):String(value)}),...(number?{step:p.type==='seed'?1:'any'}:{}),'aria-label':'Exposed '+name});
    field.addEventListener('change',guard(()=>commit(setExposedParameter(graph,name,boolean?field.checked:vector?JSON.parse(field.value):number?paramValue(p.type,field.value):field.value,registry))));
    const remove=btn('Unexpose '+name,guard(()=>{const exposed={...graph.exposed};delete exposed[name];commit({...graph,exposed});}));
    exposedPanel.append(h('label',{className:'pg-field'},h('span',{textContent:name}),field),remove);
  }
  if(!Object.keys(graph.exposed??{}).length)exposedPanel.append(h('p',{textContent:'Select a node to expose its editable parameters.'}));
 }
 function render(){
  seed.value=String(graph.seed);undoButton.disabled=!history.canUndo();redoButton.disabled=!history.canRedo();deleteButton.disabled=!selection.size;groupButton.disabled=!selection.size;
  showCards();renderInspector();renderExposed();
 }
 let library;
 try{if(!bodyMode)library=createPgLibrary(window.localStorage,validate);}catch(error){reportError(error);}
 const localSelect=h('select',{'aria-label':'Saved procedural presets'}),libraryName=h('input',{type:'text',placeholder:'New preset name','aria-label':'Preset name',maxlength:80});
 function refreshLibrary(){localSelect.replaceChildren(h('option',{value:'',textContent:'Saved presets'}),...(library?.list()??[]).map(p=>h('option',{value:p.name,textContent:p.name})));gallery?.refresh();}
 const needLibrary=()=>{if(!library)throw Error('Local preset storage unavailable.');return library;};
 const localSave=btn('Save preset',guard(()=>{const entry=needLibrary().save(libraryName.value,graph);refreshLibrary();localSelect.value=entry.name;say('Preset saved to this device.');}));
 const localLoad=btn('Open saved preset',guard(()=>{commit(needLibrary().get(localSelect.value).graph);fit();say('Saved preset loaded.');}));
 const localRemove=btn('Remove saved preset',guard(()=>{needLibrary().remove(localSelect.value);refreshLibrary();say('Saved preset removed.');}));
 const exportPreset=btn('Export preset',guard(async()=>{
   const name=libraryName.value.trim()||'Procedural preset',source=encodePgPreset(name,validate(graph)??graph),file=name.replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,70)+'.scultapg';
   if(onExportPreset){await onExportPreset(file,source);}
   else if(window.NativeBridge?.saveExport){const data=new TextEncoder().encode(source);let binary='';for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192));window.NativeBridge.saveExport(file,'application/json',window.btoa(binary));}
   else{const a=h('a',{href:URL.createObjectURL(new Blob([source],{type:'application/json'})),download:file});a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
   say('Editable preset exported.');
 }));
 const importFile=h('input',{type:'file',accept:'.scultapg,.json,application/json','aria-label':'Import procedural preset'});
 function importPreset(text){const entry=needLibrary().import(text);commit(entry.graph);fit();refreshLibrary();localSelect.value=entry.name;say('Imported editable preset.');return clone(entry.graph);}
 importFile.addEventListener('change',guard(async()=>{try{const f=importFile.files[0];if(!f)return;if(f.size>PRESET_BYTES)throw Error('Preset exceeds budget.');importPreset(await f.text());}finally{importFile.value='';}}));
 const importControl=onImportRequest?btn('Import procedural preset',guard(()=>onImportRequest()),{'aria-label':'Import procedural preset'}):importFile;
 refreshLibrary();
 const galleryRoot=h('div',{className:'pg-gallery-root'});
 const libraryPanel=h('details',{className:'pg-library'},h('summary',{textContent:'Editable preset library'}),h('div',{className:'pg-toolbar'},libraryName,localSave,exportPreset),h('div',{className:'pg-toolbar'},localSelect,localLoad,localRemove),h('label',{className:'pg-field'},h('span',{textContent:'Import .scultapg file'}),importControl),thumbnail,galleryRoot);
 if(!bodyMode){gallery=mountPgGallery(galleryRoot,{presets,getSaved:()=>library?.list()??[],load:(g,p)=>{try{commit(g);fit();say(p.name+' loaded.');}catch(error){reportError(error);}},active:()=>libraryPanel.open&&!disposed});libraryPanel.addEventListener('toggle',()=>{if(libraryPanel.open)gallery.refresh();else gallery.cancel();});}
 const presetButton=btn('Load preset',guard(()=>{const p=presets[Number(presetSelect.value)];if(presetSelect.value===''||!p)throw Error('Choose a preset.');commit(clone(p.graph??p));fit();say('Preset loaded.');}));
 root.replaceChildren(h('section',{className:'pg-editor','aria-label':'Procedural generation'},
  bodyMode?null:h('div',{className:'pg-toolbar'},h('label',{className:'pg-field'},h('span',{textContent:'Seed'}),seed),presetSelect,presetButton,btn('New graph',guard(()=>{selection.clear();commit({version:1,seed:graph.seed,nodes:[],edges:[],output:null});fit();say('Empty editable graph. Use Undo to restore your previous recipe.');}))),
  h('div',{className:'pg-toolbar'},search,nodeType,add),
  boardWrap,h('div',{className:'pg-toolbar'},multiButton,deleteButton,btn('Fit',fit),btn('−',()=>setView(zoomAt(view,.8,board.clientWidth/2,board.clientHeight/2)),{'aria-label':'Zoom out'}),zoomText,btn('+',()=>setView(zoomAt(view,1.25,board.clientWidth/2,board.clientHeight/2)),{'aria-label':'Zoom in'})),
  h('div',{className:'pg-toolbar'},undoButton,redoButton,...(bodyMode?[]:[previewButton,bakeButton,cancelButton,qualitySelect,h('label',{className:'pg-live'},autoCheck,'Live preview')])),
  bodyMode?null:h('div',{className:'pg-toolbar'},groupName,groupButton),status,progress,inspector,bodyMode?null:exposedPanel,bodyMode?null:libraryPanel));
 render();if(board.clientWidth)fit();else setView(view);
 return {get busy(){return run.busy;},getGraph:()=>clone(graph),commitReviewed(next){if(disposed||run.busy||modal||drag||fingers.size)throw Error('Finish active procedural edit first.');commit(next);return clone(graph);},get reviewBusy(){return disposed||run.busy||!!modal||!!drag||!!fingers.size;},importPreset,loadGraph(next){closeSubgraph();clearTimeout(autoTimer);run.cancel();graph=history.reset(next);activeRegistry=registryForGraph(graph,registry);catalog();selection.clear();wire=null;thumbnail.hidden=true;render();fit();},preview:()=>run.preview(graph),bake:()=>run.bake(graph,onBake),cancel:()=>{clearTimeout(autoTimer);run.cancel();gallery?.cancel();},render,dispose(){gallery?.dispose();closeSubgraph();disposed=true;clearTimeout(autoTimer);run.dispose();ro?.disconnect();window?.removeEventListener('sculta-native-pause',nativePause);root.replaceChildren();}};
}
