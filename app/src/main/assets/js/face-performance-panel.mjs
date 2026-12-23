// Touch panel for layered facial performance, built inside the fitted face controls.
import {active,faces} from './morph.mjs';
import {MAX_CUE_BYTES} from './mouth-cues.mjs';
import {followVoice} from './voice-guide.mjs';
import {createPerformance,bakeBoneFace,shapesBesideBones,edit,setPoint,movePoint,presets,covered,SPEECH,EXTRA} from './face-performance.mjs';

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
  const channel=select('channel',[...SPEECH,...EXTRA.map(([n])=>n)]),time=number('time',0),value=number('value',.5,.05);
  value.max=weight.max=1;
  const chart=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [k,v] of Object.entries({id:'face-perf-curve',viewBox:'0 0 300 80',width:'100%',height:'140',preserveAspectRatio:'none',role:'img'})) chart.setAttribute(k,v);
  const status=make('p',{id:'face-perf-status'});status.setAttribute('role','status');
  const build=button('build','Create speech performance'),add=button('add','Add emotion layer'),
    point=button('point','Set curve point'),remove=button('remove','Remove nearest point'),forget=button('forget','Clear hand corrections'),
    bones=button('bones','Copy speech to face bones');
  const tools=make('div',{},
    label('Emotion',preset),label('Strength 0 to 1',weight),label('From second',start),label('To second',end),label('Fade seconds',fade),add,layers,
    label('Speech curve',channel),chart,label('Point time (s)',time),label('Point value 0 to 1',value),point,remove,forget,bones);
  root.append(make('details',{id:'face-perf'},make('summary',{textContent:'Speech and emotion layers'}),
    make('p',{textContent:'Paste Rhubarb cue JSON. Speech is blended across neighbouring sounds; emotion and your keyed corrections stay as separate layers. Drag curve points to retime speech. Teeth-on-lip (FV) and tongue (L) need Fit wider set.'}),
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
  const points=perf=>perf.speech[channel.value]??[[0,0]];
  const span=curve=>Math.max(.1,...curve.map(p=>p[0]));
  const place=(curve,length)=>curve.map(([t,v])=>[t/length*300,76-v*72]);
  function plot(curve,length){
    const spots=place(curve,length);
    chart.querySelector('polyline').setAttribute('points',spots.map(p=>p.join()).join(' '));
    // Zero-length strokes stay round although the chart is stretched.
    chart.querySelector('path').setAttribute('d',spots.map(([x,y])=>'M'+x+' '+y+'h0').join(''));
  }
  // Drag a point; the clip is rebuilt once, when the finger lifts.
  let drag;
  const toCurve=e=>{
    const box=chart.getBoundingClientRect();
    return [(e.clientX-box.left)/box.width*drag.length,(76-(e.clientY-box.top)/box.height*80)/72];
  };
  chart.addEventListener('pointerdown',e=>{
    const perf=active(getView()?.selectedObject)?.perf;
    if(!perf?.speech||drag) return;
    const curve=structuredClone(points(perf)),length=span(curve),box=chart.getBoundingClientRect();
    const away=place(curve,length).map(([x,y])=>Math.hypot(x/300*box.width+box.left-e.clientX,y/80*box.height+box.top-e.clientY));
    const index=away.indexOf(Math.min(...away));
    if(away[index]>24) return;
    e.preventDefault();
    chart.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,index,curve,length,channel:channel.value,x:e.clientX,y:e.clientY,moved:false};
    [time.value,value.value]=[curve[index][0],curve[index][1].toFixed(2)];
  });
  chart.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id) return;
    // A tap only picks the point.
    if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4) return;
    drag.moved=true;
    movePoint(drag.curve,drag.index,...toCurve(e));
    [time.value,value.value]=[drag.curve[drag.index][0],drag.curve[drag.index][1].toFixed(2)];
    plot(drag.curve,drag.length);
  });
  const release=e=>{
    if(e.pointerId!==drag?.id) return;
    const done=drag;
    drag=null;
    if(e.type==='pointerup'&&done.moved) guard(state=>change(state,p=>p.speech[done.channel]=done.curve,done.channel+' point moved.'))();
    else draw();
  };
  chart.addEventListener('pointerup',release);
  chart.addEventListener('pointercancel',release);
  function draw(){
    if(drag) return;
    const mesh=getView()?.selectedObject,perf=active(mesh)?.perf;
    tools.hidden=!perf?.speech;
    if(tools.hidden){layers.replaceChildren();return;}
    const curve=points(perf),length=span(curve);
    const shape=(tag,attrs)=>{
      const node=document.createElementNS(chart.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      return node;
    };
    chart.setAttribute('aria-label',channel.value+' curve, '+curve.length+' points over '+length.toFixed(2)+' seconds');
    const playhead=Math.min(length,getView().animationCurrentTime)/length*300;
    chart.replaceChildren(
      shape('polyline',{fill:'none',stroke:'currentColor','stroke-width':1.5,'vector-effect':'non-scaling-stroke'}),
      shape('line',{x1:playhead,x2:playhead,y1:0,y2:80,stroke:'currentColor',opacity:.4}),
      shape('path',{fill:'none',stroke:'currentColor','stroke-width':9,'stroke-linecap':'round','vector-effect':'non-scaling-stroke'}));
    plot(curve,length);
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
  add.onclick=guard(state=>change(state,p=>{
    if(!covered(preset.value,state.data.performance)) throw Error(preset.value+' needs the wider set on a generated person.');
    p.layers.push({preset:preset.value,weight:+weight.value,start:+start.value,end:+end.value,fade:+fade.value});
  },preset.value+' layer added.'));
  point.onclick=guard(state=>change(state,p=>setPoint(p.speech[channel.value]??=[[0,0]],+time.value,+value.value),channel.value+' curve edited.'));
  remove.onclick=guard(state=>change(state,p=>{
    const curve=p.speech[channel.value]??[];
    if(curve.length<2) throw Error('A curve needs one point.');
    const near=curve.reduce((best,q,i)=>Math.abs(q[0]-time.value)<Math.abs(curve[best][0]-time.value)?i:best,0);
    curve.splice(near,1);
  },'Point removed.'));
  forget.onclick=guard(state=>{
    if(!state.clip.perf) throw Error('Create a speech performance first.');
    edit(state.clip,state.data.performance,p=>p.corrections=[],false);
    refresh(state,'Hand corrections cleared.');
  });
  bones.onclick=guard(state=>{
    const {view,mesh,data,clip}=state,rigged=view.riggedMeshes.get(mesh);
    if(!rigged) throw Error('Rig this mesh first.');
    // A generated person's jaw turns 16.15 degrees for the fitted AA shape (JawDrop .8).
    const tracks=bakeBoneFace(clip,rigged.rig,mesh.userData.scultaRecipe?.spec?.base==='human'?{jawMaxRad:.282}:{});
    if(!tracks.length) throw Error('This performance moves none of the face bones.');
    if(data.clips.length>=16) throw Error('Clip limit reached.');
    if(tracks.some(t=>rigged.tracks.get(t.objectId)?.keyframes.length)&&!confirm('Replace existing keys on the face bones?')) return;
    const next={name:'',step:false,keyframes:shapesBesideBones(clip,rigged.rig,tracks)};
    let n=1;
    while(data.clips.some(c=>c.name==='Bone face '+n)) n++;
    next.name='Bone face '+n;
    for(const track of tracks) rigged.tracks.set(track.objectId,track);
    data.active=data.clips.push(next)-1;
    refresh({...state,clip:next},next.name+': '+tracks.length+' bones keyed. Play this facial clip with them; other facial clips would move those parts twice.');
  });
  channel.onchange=draw;
  ui={draw};
  draw();
}
