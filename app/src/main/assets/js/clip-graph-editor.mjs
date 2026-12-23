import {compileDraft} from './compile-draft.mjs';
import {cleanMotion} from './motion-cleanup.mjs';
import {bakeGraph} from './clip-graph.mjs';
import {graphDraft} from './graph-draft.mjs';

function initial(clips){
  return {version:1,name:'Mix',duration:clips[0].duration||1,fps:30,output:'m',nodes:[
    {id:'a',type:'clip',clip:0,x:12,y:12,sync:true},
    {id:'b',type:'clip',clip:Math.min(1,clips.length-1),x:12,y:100,sync:true},
    {id:'m',type:'blend',a:'a',b:'b',weight:.5,x:174,y:58}]};
}

export function bindClipGraph(getView,save){
  const panel=document.querySelector('#clip-graph');
  const body=document.createElement('div');
  panel.append(body);
  body.innerHTML=`
    <p class="graph-help">Select a node to edit its inputs. Drag nodes to arrange them. Scroll to pan.</p>
    <div class="graph-actions"><button data-do="undo">Undo graph</button><button data-do="redo">Redo graph</button>
    <button data-do="out">− Zoom</button><button data-do="in">+ Zoom</button></div>
    <div class="graph-scroll"><div class="graph-stage"></div></div>
    <div class="graph-actions"><button data-do="clip">+ Clip</button><button data-do="blend">+ Mix</button>
    <button data-do="output">Set output</button><button data-do="delete">Remove</button></div>
    <div class="graph-fields"></div>
    <canvas width="600" height="100" aria-label="First output channel over time"></canvas>
    <div class="graph-actions"><button data-do="bake">Bake to timeline</button></div>
    <details><summary>Clean selected timeline clip</summary>
    <div class="graph-fields">
      <label>Samples / s<input data-clean="fps" type="number" min="1" max="240" value="30"></label>
      <label>Smoothing (0–1)<input data-clean="smooth" type="number" value="0" step=".1"></label>
      <label>Spike threshold (0 off)<input data-clean="spike" type="number" value="0" step="any"></label>
      <label>In-place root<select data-clean="root"></select></label>
    </div><button data-do="clean">Bake cleaned copy</button></details>
    <output role="status"></output>`;
  const find=s=>body.querySelector(s),stage=find('.graph-stage'),fields=find('.graph-fields'),status=find('output');
  const history=[],future=[];
  let root,draft,selected,source,zoom=1;
  function checkBudget(view,clip){
    const bytes=[...view.importedClips,clip].reduce((sum,c)=>
      sum+c.tracks.reduce((n,t)=>n+t.times.byteLength+t.values.byteLength,0),0);
    if(bytes>12*1024*1024||view.importedClips.length>=64)
      throw Error('Clip storage limit. Shorten the output or use a smaller project.');
  }
  function activate(){
    const view=getView();
    if(root!==view?.modelRoot){
      root=view?.modelRoot;
      history.length=future.length=0;
      draft=null;
    }
    if(!view?.importedClips.length){
      stage.replaceChildren();fields.replaceChildren();source=null;
      status.textContent='Open an animated GLB or BVH first.';
      return false;
    }
    if(!draft){
      draft=view.graphDraft??initial(view.importedClips);
      selected=draft.output;
    }
    return true;
  }
  function commit(next){
    const value=graphDraft(next).graphDraft;
    history.push(draft);
    if(history.length>32)history.shift();
    future.length=0;
    install(value);
  }
  function install(value){
    draft=value;
    getView().graphDraft=draft;
    getView().hasEdits=true;
    save();
    render();
  }
  function draw(){
    stage.replaceChildren();
    stage.style.width=Math.max(320,...draft.nodes.map(n=>n.x+142))*zoom+'px';
    stage.style.height=Math.max(190,...draft.nodes.map(n=>n.y+94))*zoom+'px';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    stage.append(svg);
    for(const n of draft.nodes){
      if(n.type!=='clip')for(const [index,key] of ['a','b'].entries()){
        const from=draft.nodes.find(v=>v.id===n[key]);
        if(!from)continue;
        const line=document.createElementNS(svg.namespaceURI,'path');
        const x=(from.x+120)*zoom,y=(from.y+30)*zoom,u=n.x*zoom,v=(n.y+18+24*index)*zoom;
        line.setAttribute('d',`M${x} ${y} C${x+40} ${y} ${u-40} ${v} ${u} ${v}`);
        line.setAttribute('stroke',index?'#e8b374':'#63dcbc');
        svg.append(line);
      }
      const b=document.createElement('button');
      b.dataset.node=n.id;
      b.setAttribute('aria-pressed',String(selected===n.id));
      b.textContent=(draft.output===n.id?'▶ ':'')+n.id+' · '+(n.type==='clip'?
        getView().importedClips[n.clip]?.name||'Missing clip':n.type)+(n.group?' / '+n.group:'');
      b.style.cssText=`left:${n.x*zoom}px;top:${n.y*zoom}px;transform:scale(${zoom})`;
      b.onclick=()=>{selected=n.id;render();};
      b.onpointerdown=e=>{
        b.setPointerCapture(e.pointerId);
        const before=draft;
        const point=ev=>({x:Math.min(4096,Math.max(0,n.x+(ev.clientX-e.clientX)/zoom)),
          y:Math.min(4096,Math.max(0,n.y+(ev.clientY-e.clientY)/zoom))});
        b.onpointermove=ev=>{
          const p=point(ev);b.style.left=p.x*zoom+'px';b.style.top=p.y*zoom+'px';
        };
        b.onpointercancel=()=>draw();
        b.onpointerup=ev=>{
          b.onpointermove=null;
          if(before!==draft||root!==getView().modelRoot)return;
          selected=n.id;
          if(Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)>4){
            const next=structuredClone(draft);
            const p=point(ev);
            for(const node of next.nodes)if(node.id===n.id||(n.group&&n.group===node.group)){
              for(const k of ['x','y'])node[k]=Math.max(0,Math.min(4096,node[k]+p[k]-n[k]));
            }
            commit(next);
          }else render();
        };
      };
      stage.append(b);
    }
  }
  function preview(){
    const ctx=find('canvas').getContext('2d');
    ctx.clearRect(0,0,600,100);
    try{
      const clip=bakeGraph(compileDraft(draft),getView().importedClips);
      const t=clip.tracks[0],size=t.getValueSize();
      const values=t.times.map((_,i)=>t.values[i*size]);
      const min=Math.min(...values),range=Math.max(...values)-min;
      ctx.strokeStyle='#63dcbc';ctx.lineWidth=3;ctx.beginPath();
      values.forEach((v,i)=>ctx.lineTo(i*600/(values.length-1),range?92-84*(v-min)/range:50));
      ctx.stroke();
      status.textContent=clip.tracks.length+' channels · '+clip.duration.toFixed(3)+' s · '+t.name.split('.').at(-1)+' [0]';
      return clip;
    }catch(e){status.textContent=e.message;}
  }
  function render(){
    if(!activate())return;
    const n=draft.nodes.find(v=>v.id===selected)??draft.nodes.find(v=>v.id===draft.output);
    selected=n.id;
    draw();
    const view=getView(),clip=view.importedClips[view.importedClip];
    const choices=clip.tracks.filter(t=>t.name.endsWith('.position')).map(t=>{
      const uuid=t.name.slice(0,-9);
      return new Option(view.modelRoot.getObjectByProperty('uuid',uuid)?.name||uuid,t.name);
    });
    if(source!==clip){
      find('[data-clean=root]').replaceChildren(new Option('Keep travel',''),...choices);
      source=clip;
    }
    fields.replaceChildren();
    const field=(label,key,choices,global=false)=>{
      const wrap=document.createElement('label'),input=document.createElement(choices?'select':'input');
      wrap.textContent=label;wrap.append(input);fields.append(wrap);input.dataset.field=key;
      const value=(global?draft:n)[key];
      if(choices)for(const [v,title] of choices)input.add(new Option(title,v));
      else if(typeof value==='number'){input.type='number';input.step='any';}
      else input.maxLength=40;
      input.value=value??'';
      input.onchange=()=>{
        if(root!==getView().modelRoot)return render();
        const next=structuredClone(draft),target=global?next:next.nodes.find(v=>v.id===n.id);
        target[key]=typeof value==='number'?input.valueAsNumber:input.value;
        if(key==='clip')target.clip=Number(input.value);
        if(key==='type'&&input.value==='machine')Object.assign(target,{
          start:next.duration*.25,exit:0,stop:next.duration*.75,duration:next.duration*.1
        });
        else if(key==='type')Object.assign(target,input.value==='transition'?{start:0,duration:next.duration}:{weight:.5});
        if(key==='sync')target.sync=input.value==='true';
        try{commit(next);}catch(e){render();status.textContent=e.message;}
      };
    };
    if(n.type==='clip'){
      field('Source','clip',getView().importedClips.map((c,i)=>[i,c.name||'Clip '+(i+1)]));
      field('Timing','sync',[[true,'Fit duration'],[false,'Original']]);
    }else{
      field('Operation','type',['blend','additive','transition','machine'].map(t=>[t,t]));
      const choices=draft.nodes.filter(v=>v!==n).map(v=>[v.id,v.id+' · '+v.type]);
      field('Input A','a',choices);field('Input B','b',choices);
      if(n.type==='machine'){
        field('Trigger B (s)','start');field('Minimum A (s)','exit');
        field('Return to A (s)','stop');field('Fade (s)','duration');
      }
      else if(n.type==='transition'){field('Start (s)','start');field('Fade (s)','duration');}
      else field('Weight (0–1)','weight');
    }
    field('Move group','group');field('Output name','name',null,true);field('Length (s)','duration',null,true);
    find('[data-do=undo]').disabled=!history.length;
    find('[data-do=redo]').disabled=!future.length;
    preview();
  }
  for(const b of body.querySelectorAll('[data-do]'))b.onclick=()=>{
    try{
      if(!activate())return;
      const action=b.dataset.do,view=getView();
      if(action==='undo'||action==='redo'){
        const [a,z]=action==='undo'?[history,future]:[future,history];
        if(a.length){z.push(draft);install(a.pop());}return;
      }
      if(action==='in'||action==='out'){
        zoom=Math.max(.75,Math.min(1.75,zoom+(action==='in'?.25:-.25)));draw();return;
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
        view.addSequenceClip(clip);save();render();
        status.textContent='Baked '+clip.name+'. Press Play in the timeline.';return;
      }
      const next=structuredClone(draft);
      if(action==='output')next.output=selected;
      if(action==='delete'){
        if(next.output===selected||next.nodes.some(n=>n.a===selected||n.b===selected))
          throw Error('Reconnect the inputs and change output before removing this node.');
        next.nodes=next.nodes.filter(n=>n.id!==selected);
      }
      if(['clip','blend'].includes(action)){
        let i=1;
        while(next.nodes.some(n=>n.id==='n'+i))i++;
        const id='n'+i;
        next.nodes.push({id,type:action,x:action==='clip'?12:174,y:Math.max(...next.nodes.map(n=>n.y))+84,
          ...(action==='clip'?{clip:view.importedClip,sync:true}:{a:selected,b:next.output,weight:.5})});
        selected=id;
      }
      commit(next);
    }catch(e){status.textContent=e.message;}
  };
  panel.refreshGraph=()=>{
    const v=getView();
    if(panel.open && (root!==v?.modelRoot || source!==v?.importedClips[v.importedClip]))render();
  };
  panel.ontoggle=()=>{if(panel.open)render();};
}
