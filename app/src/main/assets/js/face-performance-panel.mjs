// Touch panel for layered facial performance, built inside the fitted face controls.
import {active,faces} from './morph.mjs';
import {MAX_CUE_BYTES} from './mouth-cues.mjs';
import {followVoice} from './voice-guide.mjs';
import {createPerformance,edit,setPoint,presets,SPEECH} from './face-performance.mjs';

let ui;
export function syncFacePerformance(){ui?.draw();}

export function installFacePerformance({getView,changed}){
  const root=document.getElementById('acting-controls');
  // The curve plot needs SVG; documents without it get no panel.
  if(!root||!document.createElementNS) return;
  const make=(tag,props={},...children)=>{
    const node=Object.assign(document.createElement(tag),props);
    node.append(...children);
    return node;
  };
  const number=(id,value,step=.01)=>make('input',{type:'number',id:'face-perf-'+id,value,min:0,max:30,step});
  const button=(id,text)=>make('button',{type:'button',id:'face-perf-'+id,textContent:text});
  const label=(text,input)=>make('label',{},text,input);
  const select=(id,names)=>make('select',{id:'face-perf-'+id},...names.map(n=>make('option',{textContent:n})));

  const cues=make('textarea',{id:'face-perf-cues',maxLength:MAX_CUE_BYTES});
  const file=make('input',{type:'file',id:'face-perf-file',accept:'.json,application/json'});
  const preset=select('preset',presets),weight=number('weight',.7,.05),start=number('start',0),end=number('end',2),fade=number('fade',.2);
  const layers=make('ul',{id:'face-perf-layers'});
  const channel=select('channel',SPEECH),time=number('time',0),value=number('value',.5,.05);
  value.max=weight.max=1;
  const chart=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [k,v] of Object.entries({id:'face-perf-curve',viewBox:'0 0 300 80',width:'100%',height:'80',preserveAspectRatio:'none',role:'img'})) chart.setAttribute(k,v);
  const status=make('p',{id:'face-perf-status'});status.setAttribute('role','status');
  const build=button('build','Create speech performance'),add=button('add','Add emotion layer'),
    point=button('point','Set curve point'),remove=button('remove','Remove nearest point'),forget=button('forget','Clear hand corrections');
  const tools=make('div',{},
    label('Emotion',preset),label('Strength 0 to 1',weight),label('From second',start),label('To second',end),label('Fade seconds',fade),add,layers,
    label('Speech curve',channel),chart,label('Point time (s)',time),label('Point value 0 to 1',value),point,remove,forget);
  root.append(make('details',{id:'face-perf'},make('summary',{textContent:'Speech and emotion layers'}),
    make('p',{textContent:'Paste Rhubarb cue JSON. Speech is blended across neighbouring sounds; emotion and your keyed corrections stay as separate layers. No tongue or teeth shapes.'}),
    label('Cue JSON file',file),label('Or paste cue JSON',cues),build,tools,status));

  const current=()=>{
    const view=getView(),mesh=view?.selectedObject,data=faces.get(mesh),clip=active(mesh);
    if(!data?.performance||!clip) throw Error('Select a fitted face first.');
    return {view,mesh,data,clip};
  };
  const guard=fn=>()=>{
    try{status.textContent='';fn(current());}catch(error){status.textContent=error.message;}
  };
  function refresh({view,mesh,clip},text){
    view.stopAnimation();
    followVoice(mesh,clip);
    view.seekAnimation(view.animationCurrentTime);
    changed(view,mesh);
    status.textContent=text;
    draw();
  }
  function change(state,mutate,text){
    if(!state.clip.perf) throw Error('Create a speech performance first.');
    edit(state.clip,state.data.performance,mutate);
    refresh(state,text);
  }
  function draw(){
    const mesh=getView()?.selectedObject,perf=active(mesh)?.perf;
    tools.hidden=!perf?.speech;
    if(tools.hidden){layers.replaceChildren();return;}
    const curve=perf.speech[channel.value]??[],length=Math.max(.1,...curve.map(p=>p[0]));
    const at=([t,v])=>[t/length*300,76-v*72];
    const shape=(tag,attrs)=>{
      const node=document.createElementNS(chart.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      return node;
    };
    chart.setAttribute('aria-label',channel.value+' curve, '+curve.length+' points over '+length.toFixed(2)+' seconds');
    const playhead=Math.min(length,getView().animationCurrentTime)/length*300;
    chart.replaceChildren(
      shape('polyline',{points:curve.map(p=>at(p).join()).join(' '),fill:'none',stroke:'currentColor','stroke-width':1.5,'vector-effect':'non-scaling-stroke'}),
      shape('line',{x1:playhead,x2:playhead,y1:0,y2:80,stroke:'currentColor',opacity:.4}));
    // Redraws follow playback, so rebuild the list only when the layers change.
    const key=JSON.stringify(perf.layers);
    if(layers.dataset.key===key&&layers.childElementCount===perf.layers.length) return;
    layers.dataset.key=key;
    layers.replaceChildren(...perf.layers.map((l,i)=>{
      const drop=make('button',{type:'button',textContent:'Remove '+l.preset+' '+l.start+'–'+l.end+' s'});
      drop.onclick=guard(state=>change(state,p=>p.layers.splice(i,1),'Layer removed.'));
      return make('li',{},drop);
    }));
  }

  build.onclick=guard(state=>{
    const {mesh,data,clip}=state;
    const replace=Boolean(clip.perf);
    if(!replace&&data.clips.length>=16) throw Error('Clip limit reached.');
    const next=createPerformance(cues.value,clip,data.performance,mesh.morphTargetInfluences);
    if(replace) Object.assign(clip,{keyframes:next.keyframes,perf:next.perf});
    else{
      let n=1;
      while(data.clips.some(c=>c.name==='Performance '+n)) n++;
      next.name='Performance '+n;
      data.active=data.clips.push(next)-1;
    }
    refresh({...state,clip:active(mesh)},active(mesh).name+' · '+active(mesh).keyframes.length+' keys. Press Play or scrub.');
  });
  file.onchange=async()=>{
    const chosen=file.files?.[0];
    file.value='';
    if(!chosen) return;
    if(chosen.size>MAX_CUE_BYTES){status.textContent='Choose cue JSON up to 256 KiB.';return;}
    cues.value=await chosen.text();
    status.textContent=chosen.name+' read. Tap Create speech performance.';
  };
  add.onclick=guard(state=>change(state,p=>p.layers.push({preset:preset.value,weight:+weight.value,start:+start.value,end:+end.value,fade:+fade.value}),preset.value+' layer added.'));
  point.onclick=guard(state=>change(state,p=>setPoint(p.speech[channel.value],+time.value,+value.value),channel.value+' curve edited.'));
  remove.onclick=guard(state=>change(state,p=>{
    const curve=p.speech[channel.value];
    if(curve.length<2) throw Error('A curve needs one point.');
    const near=curve.reduce((best,q,i)=>Math.abs(q[0]-time.value)<Math.abs(curve[best][0]-time.value)?i:best,0);
    curve.splice(near,1);
  },'Point removed.'));
  forget.onclick=guard(state=>{
    if(!state.clip.perf) throw Error('Create a speech performance first.');
    edit(state.clip,state.data.performance,p=>p.corrections=[],false);
    refresh(state,'Hand corrections cleared.');
  });
  channel.onchange=draw;
  ui={draw};
  draw();
}
