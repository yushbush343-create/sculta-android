import * as T from '../vendor/three/build/three.module.js';
import {compileDraft} from './compile-draft.mjs';
import {cleanMotion} from './motion-cleanup.mjs';
import {bakeGraph} from './clip-graph.mjs';
import {graphDraft,inputsOf,resolveClips} from './graph-draft.mjs';
import {channelKeys,channelOwners} from './channel-ownership.mjs';
import {active as facialClip} from './morph.mjs';

const NODE=136,PORT=44,COLORS=['#63dcbc','#e8b374','#8fb8ff','#f08fb0'];
const TWO=['blend','additive','transition','machine'];
const TYPES=[['blend','Blend'],['additive','Additive layer'],['transition','Timed crossfade'],
  ['machine','A → B → A'],['states','State machine'],['space','Blend space']];

function initial(clips){
  return {version:1,name:'Mix',duration:clips[0].duration||1,fps:30,output:'m',nodes:[
    {id:'a',type:'clip',clip:0,x:12,y:12,sync:true},
    {id:'b',type:'clip',clip:Math.min(1,clips.length-1),x:12,y:124,sync:true},
    {id:'m',type:'blend',a:'a',b:'b',weight:.5,x:174,y:58}]};
}

// Authored keys that share the scene with graph output, as runtime channel names.
function keyedChannels(view){
  const trs=uuid=>['position','quaternion','scale'].map(p=>uuid+'.'+p);
  const facial=[],object=[],rig=[];
  view.modelRoot.traverse(o=>{
    if(facialClip(o))facial.push(o.uuid+'.morphTargetInfluences');
    if(view.animationTracks.get(view.animationObjectId(o,false))?.keyframes.length)object.push(...trs(o.uuid));
  });
  for(const state of view.riggedMeshes.values())for(const [id,track] of state.tracks)
    if(track.keyframes.length&&state.bones.get(id))rig.push(...trs(state.bones.get(id).uuid));
  return {facial,object,rig};
}

export function bindClipGraph(getView,save){
  const panel=document.querySelector('#clip-graph');
  const body=document.createElement('div');
  panel.append(body);
  body.innerHTML=`
    <p class="graph-help">Tap a node to edit it. Tap ▸, then A or B, to connect. Drag nodes to arrange and the background to pan.</p>
    <div class="graph-actions"><button data-do="undo">Undo graph</button><button data-do="redo">Redo graph</button>
    <button data-do="out">− Zoom</button><button data-do="in">+ Zoom</button></div>
    <div class="graph-scroll"><div class="graph-stage"></div></div>
    <div class="graph-actions"><button data-do="clip">+ Clip</button><button data-do="blend">+ Mix</button>
    <button data-do="multi" aria-pressed="false">Select several</button><button data-do="group">Group selected</button>
    <button data-do="output">Set output</button><button data-do="delete">Remove</button></div>
    <div class="graph-fields" data-part="node"></div>
    <div data-part="extra"></div>
    <details><summary>Graph parameters</summary><div data-part="params"></div></details>
    <label class="graph-channel">Preview channel<select data-part="channel"></select></label>
    <canvas width="600" height="100" aria-label="Selected output channel over time"></canvas>
    <div class="graph-actions"><button data-do="live" aria-pressed="false">Play on model</button>
    <button data-do="bake">Bake to timeline</button></div>
    <details data-box="clean"><summary>Clean selected timeline clip</summary>
    <div class="graph-fields">
      <label>Samples / s<input data-clean="fps" type="number" min="1" max="240" value="30"></label>
      <label>Smoothing (0–1)<input data-clean="smooth" type="number" value="0" step=".1"></label>
      <label>Spike threshold (0 off)<input data-clean="spike" type="number" value="0" step="any"></label>
      <label>In-place root<select data-clean="root"></select></label>
    </div><button data-do="clean">Bake cleaned copy</button></details>
    <output role="status"></output>`;
  const find=s=>body.querySelector(s),stage=find('.graph-stage'),fields=find('[data-part=node]'),
    extra=find('[data-part=extra]'),channelPick=find('[data-part=channel]'),status=find('output');
  const history=[],future=[],picked=new Set();
  let root,draft,selected,source,zoom=1,multi=false,from=null,baked=null,failed=null,live=null;

  const scene=()=>{
    const view=getView();
    return channelKeys(view.modelRoot,new Set(view.importedClips.flatMap(c=>c.tracks.map(t=>t.name))));
  };
  const compile=()=>bakeGraph(compileDraft(draft,scene()),getView().importedClips);
  function checkBudget(view,clip){
    const bytes=[...view.importedClips,clip].reduce((sum,c)=>
      sum+c.tracks.reduce((n,t)=>n+t.times.byteLength+t.values.byteLength,0),0);
    if(bytes>12*1024*1024||view.importedClips.length>=64)
      throw Error('Clip storage limit. Shorten the output or use a smaller project.');
  }
  function activate(){
    const view=getView();
    if(root!==view?.modelRoot){
      stopLive();
      root=view?.modelRoot;
      history.length=future.length=0;
      picked.clear();
      draft=null;
    }
    if(!view?.importedClips.length){
      stage.replaceChildren();fields.replaceChildren();extra.replaceChildren();source=null;
      status.textContent='Open an animated GLB or BVH first.';
      return false;
    }
    if(!draft){
      draft=view.graphDraft??initial(view.importedClips);
      selected=draft.output;
    }
    draft=resolveClips(draft,view.importedClips);
    if(view.graphDraft)view.graphDraft=draft;
    return true;
  }
  function commit(next){
    const value=graphDraft(resolveClips(next,getView().importedClips)).graphDraft;
    history.push(draft);
    if(history.length>32)history.shift();
    future.length=0;
    install(value);
  }
  function install(value){
    stopLive();
    draft=value;
    getView().graphDraft=draft;
    getView().hasEdits=true;
    save();
    render();
  }
  // Apply one change to a copy of the draft, then show why if it is refused.
  function edit(change){
    if(root!==getView().modelRoot)return render();
    const next=structuredClone(draft);
    try{change(next,next.nodes.find(n=>n.id===selected));commit(next);}
    catch(e){render();status.textContent=e.message;}
  }
  function reaches(id,goal,seen=new Set()){
    if(id===goal)return true;
    if(seen.has(id))return false;
    seen.add(id);
    return inputsOf(draft.nodes.find(n=>n.id===id)).some(v=>reaches(v,goal,seen));
  }

  function draw(){
    stage.replaceChildren();
    stage.style.width=Math.max(320,...draft.nodes.map(n=>n.x+NODE+16))*zoom+'px';
    stage.style.height=Math.max(230,...draft.nodes.map(n=>n.y+116))*zoom+'px';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    stage.append(svg);
    const place=(el,x,y)=>{el.style.cssText=`left:${x*zoom}px;top:${y*zoom}px;transform:scale(${zoom})`;stage.append(el);};
    for(const n of draft.nodes){
      inputsOf(n).forEach((id,index)=>{
        const a=draft.nodes.find(v=>v.id===id);
        const line=document.createElementNS(svg.namespaceURI,'path');
        const two=TWO.includes(n.type);
        const x=(a.x+92+PORT/2)*zoom,y=(a.y+56+PORT/2)*zoom;
        const u=(n.x+(two?46*index+PORT/2:0))*zoom,v=(n.y+(two?56+PORT/2:28))*zoom;
        line.setAttribute('d',`M${x} ${y} C${x+40} ${y} ${u-40} ${v} ${u} ${v}`);
        line.setAttribute('stroke',COLORS[index%2]);
        svg.append(line);
      });
      const b=document.createElement('button');
      b.className='graph-node'+(failed===n.id||n.lost?' graph-error':'');
      b.dataset.node=n.id;
      b.setAttribute('aria-pressed',String(multi?picked.has(n.id):selected===n.id));
      b.textContent=(draft.output===n.id?'▶ ':'')+n.id+' · '+(n.type==='clip'?
        n.lost?'Missing '+n.source.name:getView().importedClips[n.clip]?.name||'Missing clip':
        TYPES.find(t=>t[0]===n.type)[1])+(n.group?' / '+n.group:'');
      b.onclick=()=>{
        selected=n.id;
        if(multi)picked[picked.has(n.id)?'delete':'add'](n.id);
        render();
      };
      b.onpointerdown=e=>{
        e.stopPropagation();
        b.setPointerCapture(e.pointerId);
        const before=draft;
        const moving=draft.nodes.filter(v=>v.id===n.id||(n.group&&n.group===v.group)||
          (multi&&picked.has(n.id)&&picked.has(v.id)));
        const shift=ev=>({x:(ev.clientX-e.clientX)/zoom,y:(ev.clientY-e.clientY)/zoom});
        const clamp=v=>Math.min(4096,Math.max(0,v));
        b.onpointermove=ev=>{
          const d=shift(ev);b.style.left=clamp(n.x+d.x)*zoom+'px';b.style.top=clamp(n.y+d.y)*zoom+'px';
        };
        b.onpointercancel=()=>draw();
        b.onpointerup=ev=>{
          b.onpointermove=null;
          if(before!==draft||root!==getView().modelRoot)return;
          if(Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<=4)return;
          selected=n.id;
          const d=shift(ev),ids=new Set(moving.map(v=>v.id));
          edit(next=>{
            for(const v of next.nodes)if(ids.has(v.id)){v.x=clamp(v.x+d.x);v.y=clamp(v.y+d.y);}
          });
        };
      };
      place(b,n.x,n.y);
      const port=(label,name,x,action)=>{
        const p=document.createElement('button');
        p.className='graph-port';p.textContent=label;p.setAttribute('aria-label',name);
        p.dataset.port=n.id+'-'+label;
        if(label==='▸')p.setAttribute('aria-pressed',String(from===n.id));
        p.onpointerdown=e=>e.stopPropagation();
        p.onclick=action;
        place(p,n.x+x,n.y+56);
      };
      if(TWO.includes(n.type))['a','b'].forEach((key,i)=>port(key.toUpperCase(),'Input '+key.toUpperCase()+' of '+n.id,46*i,()=>{
        const chosen=from;from=null;
        if(!chosen){status.textContent='Tap ▸ on the source node first.';return;}
        if(reaches(chosen,n.id)){draw();status.textContent='That link would make a cycle.';return;}
        edit(next=>{next.nodes.find(v=>v.id===n.id)[key]=chosen;});
      }));
      port('▸','Output of '+n.id,92,()=>{
        from=from===n.id?null:n.id;draw();
        status.textContent=from?'Now tap input A or B.':'';
      });
    }
  }
  stage.onpointerdown=e=>{
    const scroll=stage.parentElement,left=scroll.scrollLeft+e.clientX,top=scroll.scrollTop+e.clientY;
    stage.setPointerCapture(e.pointerId);
    stage.onpointermove=ev=>{scroll.scrollLeft=left-ev.clientX;scroll.scrollTop=top-ev.clientY;};
    stage.onpointerup=stage.onpointercancel=()=>{stage.onpointermove=null;};
  };

  // Form controls. `apply(next, node, value)` edits a copy of the draft.
  function control(parent,label,key,value,apply,choices){
    const wrap=document.createElement('label'),input=document.createElement(choices?'select':'input');
    wrap.textContent=label;wrap.append(input);parent.append(wrap);input.dataset.field=key;
    if(choices){
      for(const [v,title] of choices)input.add(new Option(title,v));
      input.value=String(value??'');
    }else if(typeof value==='boolean'){
      input.type='checkbox';input.checked=value;
    }else{
      if(typeof value==='number'){input.type='number';input.step='any';}
      else input.maxLength=80;
      input.value=value??'';
    }
    input.onchange=()=>{
      const v=input.type==='checkbox'?input.checked:input.type==='number'?input.valueAsNumber:input.value;
      edit((next,node)=>apply(next,node,v));
    };
    return input;
  }
  function button(parent,text,key,action){
    const b=document.createElement('button');
    b.textContent=text;b.dataset.act=key;b.onclick=action;parent.append(b);
  }
  function box(title,key){
    const set=document.createElement('fieldset'),legend=document.createElement('legend');
    set.className='graph-fields';set.dataset.box=key;legend.textContent=title;set.append(legend);extra.append(set);
    return set;
  }
  const numberOrName=v=>v.trim()!==''&&Number.isFinite(Number(v))?Number(v):v.trim();
  const knots=v=>v.split(',').map(s=>s.trim()).filter(Boolean).map(Number);
  const paramNames=()=>Object.keys(draft.parameters??{});

  function retype(next,node,type){
    const ids=next.nodes.filter(v=>v.type==='clip').map(v=>v.id);
    const clips=ids.length>1?ids:[ids[0],ids[0]];
    for(const k of Object.keys(node))if(!['id','x','y','group'].includes(k))delete node[k];
    node.type=type;
    const length=next.duration;
    if(TWO.includes(type))Object.assign(node,{a:clips[0],b:clips[1]});
    if(type==='blend'||type==='additive')node.weight=.5;
    if(type==='transition')Object.assign(node,{start:0,duration:length});
    if(type==='machine')Object.assign(node,{start:length*.25,exit:0,stop:length*.75,duration:length*.1});
    if(type==='states'){
      next.parameters={speed:0,...next.parameters};
      const param=Object.keys(next.parameters)[0];
      Object.assign(node,{inputs:ids.slice(0,8),initial:ids[0],
        transitions:clips[0]===clips[1]?[]:[{from:clips[0],to:clips[1],exit:0,duration:length*.1,when:{param,op:'>',value:0}}],
        events:[{time:length*.25,param,value:1}]});
    }
    if(type==='space'){
      next.parameters={speed:.5,...next.parameters};
      Object.assign(node,{px:Object.keys(next.parameters)[0],xs:[0,1],rows:[[clips[0],clips[1]]],phase:false});
    }
  }

  function maskControls(n){
    const keys=[...scene().keys()].slice(0,512);
    const list=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent='Channel mask · '+(n.mask?n.mask.length+' selected':'all channels');
    list.dataset.box='mask';list.append(summary);extra.append(list);
    for(const key of keys){
      const wrap=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.dataset.mask=key;input.checked=!!n.mask?.includes(key);
      wrap.className='graph-check';wrap.append(input,key);list.append(wrap);
      input.onchange=()=>{
        edit((next,node)=>{
          const mask=new Set(node.mask);mask[input.checked?'add':'delete'](key);
          if(mask.size)node.mask=[...mask];else delete node.mask;
        });
        const again=extra.querySelector('[data-box=mask]');if(again)again.open=true;
      };
    }
  }

  function stateControls(n){
    const clips=draft.nodes.filter(v=>v.type==='clip');
    const title=v=>v.id+' · '+(getView().importedClips[v.clip]?.name||'Missing clip');
    const states=n.inputs.map(id=>[id,title(clips.find(v=>v.id===id)??{id})]);
    const general=box('States','states');
    for(const c of clips)control(general,title(c),'state-'+c.id,n.inputs.includes(c.id),(next,node,on)=>{
      node.inputs=on?[...node.inputs,c.id]:node.inputs.filter(id=>id!==c.id);
      node.transitions=node.transitions.filter(t=>node.inputs.includes(t.from)&&node.inputs.includes(t.to));
      if(!node.inputs.includes(node.initial))node.initial=node.inputs[0];
    });
    control(general,'Start state','initial',n.initial,(next,node,v)=>{node.initial=v;},states);
    const params=paramNames().map(p=>[p,p]);
    n.transitions.forEach((t,i)=>{
      const set=box('Transition '+(i+1),'transition');
      const at=node=>node.transitions[i];
      control(set,'From',`t${i}-from`,t.from,(x,node,v)=>{at(node).from=v;},states);
      control(set,'To',`t${i}-to`,t.to,(x,node,v)=>{at(node).to=v;},states);
      control(set,'Exit time (s)',`t${i}-exit`,t.exit,(x,node,v)=>{at(node).exit=v;});
      control(set,'Fade (s)',`t${i}-duration`,t.duration,(x,node,v)=>{at(node).duration=v;});
      control(set,'Condition',`t${i}-param`,t.when?.param??'',(x,node,v)=>{
        if(v)at(node).when={param:v,op:at(node).when?.op??'>',value:at(node).when?.value??0};
        else delete at(node).when;
      },[['','Always'],...params]);
      if(t.when){
        control(set,'Comparison',`t${i}-op`,t.when.op,(x,node,v)=>{at(node).when.op=v;},['>','>=','<','<=','==','!='].map(o=>[o,o]));
        control(set,'Value',`t${i}-value`,t.when.value,(x,node,v)=>{at(node).when.value=v;});
      }
      button(set,'Remove transition',`t${i}-remove`,()=>edit((x,node)=>{node.transitions.splice(i,1);}));
    });
    n.events.forEach((event,i)=>{
      const set=box('Parameter change '+(i+1),'event');
      control(set,'At (s)',`e${i}-time`,event.time,(x,node,v)=>{node.events[i].time=v;});
      control(set,'Parameter',`e${i}-param`,event.param,(x,node,v)=>{node.events[i].param=v;},params);
      control(set,'New value',`e${i}-value`,event.value,(x,node,v)=>{node.events[i].value=v;});
      button(set,'Remove change',`e${i}-remove`,()=>edit((x,node)=>{node.events.splice(i,1);}));
    });
    const add=document.createElement('div');add.className='graph-actions';extra.append(add);
    button(add,'+ Transition','add-transition',()=>edit((next,node)=>{
      if(node.inputs.length<2)throw Error('Add a second state first.');
      node.transitions.push({from:node.inputs[1],to:node.inputs[0],exit:0,duration:next.duration*.1});
    }));
    button(add,'+ Parameter change','add-event',()=>edit((next,node)=>{
      const param=Object.keys(next.parameters??{})[0];
      if(!param)throw Error('Add a graph parameter first.');
      node.events.push({time:next.duration/2,param,value:0});
    }));
  }

  function spaceControls(n){
    const set=box('Blend space','space');
    control(set,'X value or parameter','px',String(n.px??''),(x,node,v)=>{node.px=numberOrName(v);});
    control(set,'X positions','xs',n.xs.join(', '),(next,node,v)=>{
      node.xs=knots(v);
      node.rows=node.rows.map(row=>node.xs.map((x,i)=>row[i]??row.at(-1)));
    });
    control(set,'Y value or parameter (2D)','py',String(n.py??''),(x,node,v)=>{node.py=numberOrName(v);});
    control(set,'Y positions (blank = 1D)','ys',n.ys?.join(', ')??'',(next,node,v)=>{
      const ys=knots(v);
      if(ys.length){
        node.ys=ys;node.py??=ys[0];
        node.rows=ys.map((y,i)=>[...(node.rows[i]??node.rows.at(-1))]);
      }else{delete node.ys;node.rows=[node.rows[0]];}
    });
    control(set,'Phase sync (looping clips)','phase',!!n.phase,(x,node,v)=>{node.phase=v;});
    const choices=draft.nodes.filter(v=>v.id!==n.id).map(v=>[v.id,v.id+' · '+v.type]);
    n.rows.forEach((row,y)=>row.forEach((id,x)=>
      control(set,`At x ${n.xs[x]}`+(n.ys?`, y ${n.ys[y]}`:''),`cell-${y}-${x}`,id,(next,node,v)=>{
        if(reaches(v,node.id))throw Error('That link would make a cycle.');
        node.rows[y][x]=v;
      },choices)));
  }

  function paramControls(){
    const list=find('[data-part=params]');list.replaceChildren();
    const row=document.createElement('div');row.className='graph-fields';list.append(row);
    for(const [name,value] of Object.entries(draft.parameters??{})){
      control(row,name,'param-'+name,value,(next,node,v)=>{next.parameters[name]=v;});
      button(row,'Remove '+name,'param-remove',()=>edit(next=>{delete next.parameters[name];delete next.curves?.[name];}));
      control(row,name+' over time (seconds:value, …)','curve-'+name,
        (draft.curves?.[name]??[]).map(k=>k.time+':'+k.value).join(', '),(next,node,v)=>{
        const keys=v.split(',').filter(s=>s.trim()).map(s=>{
          const [time,value,extra]=s.split(':').map(p=>p.trim()===''?NaN:Number(p));
          if(!(time>=0)||!Number.isFinite(value)||extra!==undefined)throw Error('Write keys as seconds:value, for example 0:0, 2:1.');
          return {time,value};
        }).sort((a,b)=>a.time-b.time);
        if(keys.some((k,i)=>i&&k.time===keys[i-1].time))throw Error('Each key needs its own time.');
        next.curves={...next.curves,[name]:keys};
        if(!keys.length)delete next.curves[name];
      });
    }
    const name=document.createElement('input');name.maxLength=24;name.dataset.field='new-param';
    name.setAttribute('aria-label','New parameter name');name.placeholder='Parameter name';row.append(name);
    button(row,'+ Parameter','add-param',()=>edit(next=>{
      const key=name.value.trim();
      if(!/^[A-Za-z_]\w*$/.test(key))throw Error('Name parameters with letters, digits and _.');
      next.parameters={...next.parameters,[key]:next.parameters?.[key]??0};
    }));
  }

  function plot(){
    const ctx=find('canvas').getContext('2d');
    ctx.clearRect(0,0,600,100);
    const t=baked?.tracks.find(v=>v.name===channelPick.value);
    if(!t)return;
    const size=t.getValueSize(),shown=Math.min(size,4);
    let min=Infinity,max=-Infinity;
    for(let i=0;i<t.times.length;i++)for(let c=0;c<shown;c++){
      min=Math.min(min,t.values[i*size+c]);max=Math.max(max,t.values[i*size+c]);
    }
    for(let c=0;c<shown;c++){
      ctx.strokeStyle=COLORS[c];ctx.lineWidth=2;ctx.beginPath();
      for(let i=0;i<t.times.length;i++)
        ctx.lineTo(i*600/(t.times.length-1),max>min?92-84*(t.values[i*size+c]-min)/(max-min):50);
      ctx.stroke();
    }
    ctx.fillStyle='#edf9f5';ctx.font='14px sans-serif';
    ctx.fillText(min.toFixed(3)+' to '+max.toFixed(3),4,96);
  }
  channelPick.onchange=plot;
  function preview(){
    const previous=channelPick.value;
    failed=null;baked=null;
    try{baked=compile();}
    catch(e){failed=e.node??null;status.textContent=e.message;channelPick.replaceChildren();plot();return;}
    const names=new Map([...scene()].map(([key,track])=>[track,key]));
    channelPick.replaceChildren(...baked.tracks.map(t=>new Option(names.get(t.name)??t.name,t.name)));
    if(baked.tracks.some(t=>t.name===previous))channelPick.value=previous;
    plot();
    status.textContent=baked.tracks.length+' channels · '+baked.duration.toFixed(3)+' s';
    return baked;
  }

  function stopLive(){
    if(!live)return;
    const {mixer,view,model,frame}=live;
    live=null;
    cancelAnimationFrame(frame);
    mixer.stopAllAction();mixer.uncacheRoot(model);
    if(view.modelRoot===model)view.seekAnimation(view.animationCurrentTime);
    find('[data-do=live]').setAttribute('aria-pressed','false');
    find('[data-do=live]').textContent='Play on model';
  }
  function startLive(){
    const clip=preview();
    if(!clip)return;
    const view=getView(),model=view.modelRoot;
    view.stopAnimation();
    const mixer=new T.AnimationMixer(model),began=performance.now();
    mixer.clipAction(clip).play();
    live={mixer,view,model};
    const tick=now=>{
      if(view.modelRoot!==model||!panel.open||!panel.offsetParent)return stopLive();
      mixer.setTime(Math.max(0,now-began)/1000%clip.duration);
      model.updateMatrixWorld(true);
      live.frame=requestAnimationFrame(tick);
    };
    live.frame=requestAnimationFrame(tick);
    find('[data-do=live]').setAttribute('aria-pressed','true');
    find('[data-do=live]').textContent='Stop preview';
  }
  // Any other action ends the preview first, so saves and edits never see its pose.
  for(const type of ['pointerdown','keydown'])document.addEventListener(type,e=>{
    if(live&&e.target.dataset?.do!=='live')stopLive();
  },true);

  function render(){
    if(!activate())return;
    const n=draft.nodes.find(v=>v.id===selected)??draft.nodes.find(v=>v.id===draft.output);
    selected=n.id;
    for(const id of picked)if(!draft.nodes.some(v=>v.id===id))picked.delete(id);
    const view=getView(),clip=view.importedClips[view.importedClip];
    const choices=clip.tracks.filter(t=>t.name.endsWith('.position')).map(t=>{
      const uuid=t.name.slice(0,-9);
      return new Option(view.modelRoot.getObjectByProperty('uuid',uuid)?.name||uuid,t.name);
    });
    if(source!==clip){
      find('[data-clean=root]').replaceChildren(new Option('Keep travel',''),...choices);
      source=clip;
    }
    fields.replaceChildren();extra.replaceChildren();
    if(n.type==='clip'){
      control(fields,'Source','clip',n.clip,(next,node,v)=>{node.clip=Number(v);delete node.source;delete node.lost;},
        view.importedClips.map((c,i)=>[i,c.name||'Clip '+(i+1)]));
      control(fields,'Timing','sync',n.sync??false,(next,node,v)=>{node.sync=v==='loop'?v:v==='true';},
        [[true,'Fit duration'],[false,'Original'],['loop','Loop']]);
    }else{
      control(fields,'Operation','type',n.type,retype,TYPES);
      if(TWO.includes(n.type)){
        const inputs=draft.nodes.filter(v=>v!==n).map(v=>[v.id,v.id+' · '+v.type]);
        for(const key of ['a','b'])control(fields,'Input '+key.toUpperCase(),key,n[key],(next,node,v)=>{
          if(reaches(v,node.id))throw Error('That link would make a cycle.');
          node[key]=v;
        },inputs);
      }
      const number=(label,key)=>control(fields,label,key,n[key],(next,node,v)=>{node[key]=v;});
      if(n.type==='machine'){
        number('Trigger B (s)','start');number('Minimum A (s)','exit');
        number('Return to A (s)','stop');number('Fade (s)','duration');
      }else if(n.type==='transition'){
        number('Start (s)','start');number('Fade (s)','duration');
      }else if(n.type==='blend'||n.type==='additive'){
        control(fields,'Weight (0–1 or parameter)','weight',String(n.weight),(next,node,v)=>{node.weight=numberOrName(v);});
      }
      if(n.type==='states')stateControls(n);
      else if(n.type==='space')spaceControls(n);
      else maskControls(n);
    }
    control(fields,'Move group','group',n.group??'',(next,node,v)=>{node.group=v;});
    control(fields,'Output name','name',draft.name,(next,node,v)=>{next.name=v;});
    control(fields,'Length (s)','duration-graph',draft.duration,(next,node,v)=>{next.duration=v;});
    paramControls();
    find('[data-do=undo]').disabled=!history.length;
    find('[data-do=redo]').disabled=!future.length;
    preview();
    draw();
  }
  for(const b of body.querySelectorAll('[data-do]'))b.onclick=()=>{
    try{
      const action=b.dataset.do;
      if(action==='live'&&live){stopLive();return;}
      if(!activate())return;
      const view=getView();
      if(action==='live'){startLive();return;}
      if(action==='undo'||action==='redo'){
        const [a,z]=action==='undo'?[history,future]:[future,history];
        if(a.length){z.push(draft);install(a.pop());}return;
      }
      if(action==='in'||action==='out'){
        zoom=Math.max(.5,Math.min(1.75,zoom+(action==='in'?.25:-.25)));draw();return;
      }
      if(action==='multi'){
        multi=!multi;picked.clear();b.setAttribute('aria-pressed',String(multi));draw();return;
      }
      if(action==='clean'){
        const rootTrack=find('[data-clean=root]').value;
        const clip=cleanMotion(view.importedClips[view.importedClip],{
          fps:find('[data-clean=fps]').valueAsNumber,smooth:find('[data-clean=smooth]').valueAsNumber,
          spike:find('[data-clean=spike]').valueAsNumber,inPlace:!!rootTrack,root:rootTrack});
        clip.name='Sequence: Clean '+draft.name.trim();
        if(view.importedClips.some(c=>c.name===clip.name))throw Error('Change output name before cleaning again.');
        checkBudget(view,clip);
        view.addSequenceClip(clip);save();render();status.textContent='Created '+clip.name;return;
      }
      if(action==='bake'){
        const clip=preview();
        if(!clip)return;
        clip.name='Sequence: '+draft.name.trim();
        if(view.importedClips.some(c=>c.name===clip.name))throw Error('Choose a new output name.');
        view.graphDraft=draft;
        checkBudget(view,clip);
        const {suppressed}=channelOwners({clip:clip.tracks.map(t=>t.name),sequence:true,...keyedChannels(view)});
        view.addSequenceClip(clip);save();render();
        status.textContent='Baked '+clip.name+'. Press Play in the timeline.'+(suppressed.length?
          ' This clip owns playback: '+suppressed.length+' keyed channels stay paused while it is selected.':'');
        return;
      }
      const chosen=multi&&picked.size?new Set(picked):new Set([selected]);
      edit(next=>{
        if(action==='output')next.output=selected;
        if(action==='group'){
          if(chosen.size<2)throw Error('Use Select several and pick at least two nodes.');
          let i=1;
          while(next.nodes.some(n=>n.group==='g'+i))i++;
          for(const n of next.nodes)if(chosen.has(n.id))n.group='g'+i;
        }
        if(action==='delete'){
          if(chosen.has(next.output)||next.nodes.some(n=>!chosen.has(n.id)&&inputsOf(n).some(id=>chosen.has(id))))
            throw Error('Reconnect the inputs and change output before removing this node.');
          next.nodes=next.nodes.filter(n=>!chosen.has(n.id));
        }
        if(action==='clip'||action==='blend'){
          let i=1;
          while(next.nodes.some(n=>n.id==='n'+i))i++;
          const id='n'+i;
          next.nodes.push({id,type:action,x:action==='clip'?12:174,y:Math.max(...next.nodes.map(n=>n.y))+112,
            ...(action==='clip'?{clip:view.importedClip,sync:true}:{a:selected,b:next.output,weight:.5})});
          selected=id;
        }
      });
    }catch(e){status.textContent=e.message;}
  };
  panel.refreshGraph=()=>{
    const v=getView();
    if(panel.open && (root!==v?.modelRoot || source!==v?.importedClips[v.importedClip]))render();
  };
  panel.ontoggle=()=>{if(panel.open)render();else stopLive();};
}
