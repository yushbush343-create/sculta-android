// Touch UI for the nonlinear timeline. Key editing and the library live in their own modules.
import * as THREE from '../vendor/three/build/three.module.js';
import * as N from './nla-core.mjs';
import {PRESETS} from './anim-asset.mjs';
import {stamp} from './history.mjs';
import {onPanelOpen} from './strip-composer.mjs';
import {installKeyTools,easePad} from './nla-keys.mjs';
import {installAnimLibrary} from './nla-library.mjs';
import {detectPlants} from './nla-feet.mjs';
import {lockPlants} from './nla-lock.mjs';

export function node(tag,props={},...children){
  const out=Object.assign(document.createElement(tag),props);
  out.append(...children);
  return out;
}
export const button=(label,onclick)=>node('button',{type:'button',textContent:label,onclick});
export const field=(label,input)=>node('label',{textContent:label},input);
export const select=(pairs,value)=>{
  const out=node('select',{},...pairs.map(([text,v])=>new Option(text,v)));
  if(value!==undefined) out.value=value;
  return out;
};
const number=(value,props={})=>node('input',{type:'number',step:'any',value,...props});
export const labelOf=object=>object.userData.scultaBoneId||object.name||object.type;


export function installNla(host){
  const panel=node('details',{id:'nla-panel'},node('summary',{textContent:'Nonlinear timeline'}));
  const body=node('div'),status=node('p'),lanes=node('div',{className:'nla-scroll'}),inspector=node('div'),top=node('div',{className:'nla-row'});
  status.setAttribute('role','status');
  panel.append(body);
  host.after.after(panel);
  const view=()=>host.view();
  document.head.append(node('link',{rel:'stylesheet',href:'./nla.css'}));
  let root=null,listed=null,selected=[],layer=null,segment=0,zoom=60,time=0,lastPlayed=null;
  const say=message=>{status.textContent=message;};
  const doc=()=>view().nlaDraft??N.emptyNla();
  const output=()=>'Sequence: '+doc().name+' (timeline)';
  const sources=()=>view().importedClips.map((clip,index)=>({clip,index})).filter(s=>s.clip.name!==output());
  const labels=()=>{
    const map=new Map();
    view().modelRoot?.traverse(o=>map.set(o.uuid,labelOf(o)));
    return map;
  };
  const guard=fn=>async(...args)=>{
    try{
      if(!view()?.modelRoot) throw Error('Build or open a scene first.');
      await fn(...args);
    }catch(error){say(error.message);}
  };

  // Swaps a clip object rather than mutating it, so undo can swap it back.
  function replaceClip(index,clip){
    const v=view(),old=v.importedClips[index],current=v.importedClip===index,at=v.animationCurrentTime;
    if(current) v.importedAction?.stop();
    v.importedMixer.uncacheClip(old);
    v.importedClips=v.importedClips.map((c,i)=>i===index?clip:c);
    if(current){v.bindImportedClip(index);v.seekAnimation(Math.min(at,clip.duration));}
    else v.onAnimationChange(v.describeAnimation());
  }
  function publish(){
    const v=view(),map=labels();
    const others=v.importedClips.map(c=>c.name===output()?{name:'',tracks:[]}:c);
    let clip=N.compileNla(THREE,doc(),others,id=>map.get(id)??id).bake(output());
    const size=c=>[...v.importedClips.filter(o=>o.name!==c.name),c]
      .reduce((sum,o)=>sum+o.tracks.reduce((n,t)=>n+t.times.byteLength+t.values.byteLength,0),0);
    if(size(clip)>12*1024*1024) throw Error('Clip storage limit. Shorten the timeline.');
    // Foot locking re-keys the legs densely, so a very long timeline plays without it rather than not at all.
    const locked=lockPlants(THREE,v.modelRoot,doc(),others,clip);
    if(size(locked)<=12*1024*1024) clip=locked;
    else say('Too long to lock the feet. Planted feet may slide.');
    const index=v.importedClips.findIndex(c=>c.name===clip.name);
    if(index<0) v.addSequenceClip(clip);
    else replaceClip(index,clip);
    return clip;
  }
  const published=()=>view().importedClips.some(c=>c.name===output());
  function republish(){
    if(!published()) return;
    try{publish();}catch(error){say('Playback not updated: '+error.message);}
  }

  function history(){
    const v=view();
    if(v.nlaHistory?.root!==v.modelRoot){
      v.nlaHistory=N.nlaHistory(v,()=>doc(),next=>{
        v.nlaDraft=N.validateNla(next);
        v.hasEdits=true;
        republish();render();host.save();
      },stamp);
      v.nlaHistory.root=v.modelRoot;
    }
    return v.nlaHistory;
  }
  function commit(next){
    view().discardRedo?.();
    history().commit(next);
    view().onHistoryChange?.();
  }
  // For edits outside the document, such as keys: run now, stack undo and redo.
  function perform(redo,undo){
    view().discardRedo?.();
    redo();
    const settle=fn=>()=>{fn();view().hasEdits=true;republish();render();host.save();};
    history().record(settle(undo),settle(redo));
    view().hasEdits=true;
    republish();render();host.save();
    view().onHistoryChange?.();
  }

  const api={view,say,guard,perform,replaceClip,commit,doc,sources,labels,output,save:()=>host.save(),saveFile:host.saveFile,THREE,time:()=>time};

  function step(direction){
    if(!history().apply(direction)) say('Nothing to '+direction+' in the timeline.');
    view().onHistoryChange?.();
  }
  function seek(t){
    time=Math.max(0,t);
    const v=view();
    if(v.importedClips[v.importedClip]?.name===output()){v.animationPlaying=false;v.seekAnimation(time);}
    render();
  }

  function stripButton(track,s,d){
    const length=N.stripLength(d,s);
    const out=button(s.clip.name,null);
    out.className='nla-strip';
    out.dataset.strip=s.id;
    out.setAttribute('aria-pressed',selected.includes(s.id));
    out.setAttribute('aria-label',s.clip.name+', '+s.start.toFixed(2)+' to '+(s.start+length).toFixed(2)+' seconds');
    Object.assign(out.style,{left:s.start*zoom+'px',width:Math.max(32,length*zoom)+'px'});
    const pick=()=>{
      layer=track.id;
      selected=selected.includes(s.id)?selected.filter(id=>id!==s.id):
        panel.querySelector('[name=multi]').checked?[...selected,s.id]:[s.id];
      render();
    };
    const drag=(event,edge)=>{
      event.stopPropagation();event.preventDefault();
      const target=event.currentTarget,from=event.clientX;
      let delta=0;
      target.setPointerCapture(event.pointerId);
      target.onpointermove=e=>{
        delta=(e.clientX-from)/zoom;
        if(!edge) out.style.left=Math.max(0,s.start+delta)*zoom+'px';
      };
      target.onpointerup=guard(()=>{
        target.onpointermove=target.onpointerup=null;
        if(Math.abs(delta*zoom)<6){if(!edge) pick();return;}
        if(edge) commit(N.trimStrip(doc(),s.id,edge,N.snapTime(doc(),(edge==='start'?s.start:s.start+length)+delta,doc().snap,[s.id])));
        else{
          const ids=selected.includes(s.id)?[s.id,...selected.filter(id=>id!==s.id)]:[s.id];
          selected=ids;layer=track.id;
          commit(N.moveStrips(doc(),ids,delta,{snap:doc().snap}));
        }
      });
      target.onpointercancel=()=>{target.onpointermove=target.onpointerup=null;render();};
    };
    out.onpointerdown=e=>drag(e);
    out.onclick=e=>{if(e.detail===0) pick();};
    out.onkeydown=guard(e=>{
      const way={ArrowLeft:-1,ArrowRight:1}[e.key];
      if(!way) return;
      e.preventDefault();
      commit(N.moveStrips(doc(),[s.id],way*(doc().snap||1/doc().fps)));
    });
    if(selected.includes(s.id)) for(const edge of ['start','end']){
      const handle=node('span',{className:'nla-edge'});
      handle.dataset.edge=edge;
      handle.style[edge==='start'?'left':'right']='0';
      handle.onpointerdown=e=>drag(e,edge);
      out.append(handle);
    }
    return out;
  }

  function renderLanes(d){
    lanes.replaceChildren();
    const width=Math.max(320,(N.nlaDuration(d)+2)*zoom);
    const ruler=node('div',{className:'nla-ruler'});
    ruler.style.width=width+'px';
    ruler.setAttribute('role','group'); ruler.setAttribute('aria-label','Ruler. Tap to move the timeline playhead.');
    const every=zoom<15?10:zoom<40?5:1;
    for(let t=0;t*zoom<width;t+=every) ruler.append(node('span',{textContent:t+'s',style:'position:absolute;left:'+t*zoom+'px'}));
    ruler.onclick=guard(e=>seek((e.clientX-ruler.getBoundingClientRect().left)/zoom));
    lanes.append(ruler);
    for(const track of d.tracks){
      const group=d.groups.find(g=>g.id===track.group);
      const head=node('div',{className:'nla-row'},
        button((track.id===layer?'▸ ':'')+(group?group.name+' / ':'')+track.name+' · '+track.mode,()=>{layer=track.id;selected=[];render();}));
      for(const [key,label] of [['mute','Mute'],['solo','Solo'],['lock','Lock']]){
        const toggle=button(label,guard(()=>commit(N.updateTrack(doc(),track.id,{[key]:!track[key]}))));
        toggle.setAttribute('aria-pressed',track[key]);
        head.append(toggle);
      }
      if(group) head.append(button(group.collapsed?'Expand group':'Collapse group',guard(()=>
        commit(N.updateDoc(doc(),{groups:doc().groups.map(g=>g.id===group.id?{...g,collapsed:!g.collapsed}:g)})))));
      lanes.append(head);
      if(group?.collapsed) continue;
      const lane=node('div',{className:'nla-lane'});
      lane.dataset.track=track.id;
      lane.style.width=width+'px';
      for(const s of track.strips) lane.append(stripButton(track,s,d));
      for(const m of d.markers) lane.append(node('i',{className:'nla-mark',title:m.name,style:'left:'+m.time*zoom+'px'}));
      lane.append(node('i',{className:'nla-mark',style:'left:'+time*zoom+'px;background:#fff'}));
      lanes.append(lane);
    }
  }

  function inputs(rows,values,apply){
    const boxes=rows.map(([key,label,props])=>[key,props?.options?select(props.options,values[key]):
      props?.type==='checkbox'?node('input',{type:'checkbox',checked:values[key]}):
      number(values[key],props)]);
    boxes.forEach(([key,box],i)=>{
      box.name=key;
      box.onchange=guard(()=>apply(key,box.type==='checkbox'?box.checked:box.type==='number'?box.valueAsNumber:box.value));
      inspector.append(field(rows[i][1],box));
    });
  }

  function renderStrip(d){
    const {track,strip:s}=N.findStrip(d,selected[0]);
    inspector.append(node('h4',{textContent:selected.length>1?selected.length+' strips selected':'Strip: '+s.clip.name}));
    const apply=(key,value)=>commit(N.updateStrips(doc(),selected,{[key]:value}));
    inputs([['start','Start (s)',{min:0}],['in','Source in (s)',{min:0}],['out','Source out (s)',{min:0}],
      ['speed','Speed',{min:.01,max:32}],['repeat','Repeats',{min:1,max:600}],
      ['loop','Loop',{options:[['Repeat','repeat'],['Ping-pong','pingpong']]}],['reverse','Reverse',{type:'checkbox'}],
      ['holdStart','Hold before (s)',{min:0}],['holdEnd','Hold after (s)',{min:0}],['blendIn','Fade in (s)',{min:0}],
      ['blendOut','Fade out (s)',{min:0}],['weight','Weight',{min:0,max:1}],['mute','Mute strip',{type:'checkbox'}]],s,apply);
    const sync=node('input',{value:s.sync,maxLength:40,name:'sync'});
    sync.onchange=guard(()=>apply('sync',sync.value.trim()));
    inspector.append(field('Sync group',sync));
    const plants=node('input',{value:s.plants.map(t=>+t.toFixed(3)).join(' '),placeholder:'left right',name:'plants'});
    plants.onchange=guard(()=>commit(N.updateStrips(doc(),selected,{plants:plants.value.trim()?plants.value.trim().split(/\s+/).map(Number):[],limbs:[]})));
    inspector.append(field('Foot plants (source s)',plants),button('Detect foot plants',guard(()=>{
      const v=view();
      let next=doc(),matched=0;
      for(const id of selected){
        const {strip:row}=N.findStrip(next,id);
        const found=detectPlants(THREE,v.modelRoot,N.resolveClip(row.clip,v.importedClips),{from:row.in,to:row.out});
        next=N.updateStrips(next,[id],{plants:found.times,limbs:found.limbs});
        matched=found.limbs.length;
      }
      commit(next);
      say('Foot plants marked for '+matched+' feet. Strips in one sync group now land and lift the same feet together.');
    })));
    const lead=s.sync&&d.tracks.flatMap(t=>t.strips).find(o=>o.sync===s.sync);
    if(lead&&lead.id!==s.id&&s.plants.length!==lead.plants.length)
      inspector.append(node('p',{textContent:'Foot sync needs the same number of foot plants on both strips.'}));
    const points=node('input',{value:(s.curve??[]).map(p=>p.u+':'+p.v).join(' '),placeholder:'0:0 0.5:0.8 1:1',name:'curve'});
    points.onchange=guard(()=>apply('curve',N.retypeCurve(s.curve,points.value)));
    inspector.append(field('Timing curve (time:progress)',points));
    const shape=s.curve??[{u:0,v:0},{u:1,v:1}];
    segment=Math.min(segment,shape.length-2);
    const which=select(shape.slice(1).map((p,i)=>[(i+1)+': '+shape[i].u+' to '+p.u,i]),segment);
    which.name='segment';
    which.onchange=()=>{segment=+which.value;render();};
    inspector.append(field('Eased segment',which));
    inspector.append(easePad(shape[segment].ease??[.33,.33,.67,.67],'Timing ease',guard(ease=>{
      const curve=structuredClone(shape);
      curve[segment].ease=ease;
      apply('curve',curve);
    })));
    const eventName=node('input',{maxLength:64,value:'event'});
    const presets=select(Object.keys(PRESETS).map(n=>[n,n]));
    inspector.append(node('div',{className:'nla-row'},
      button('Split at time',guard(()=>commit(N.splitStrip(doc(),s.id,time)))),
      button('Duplicate',guard(()=>commit(N.duplicateStrips(doc(),selected)))),
      button('Remove strip',guard(()=>{const ids=selected;selected=[];commit(N.removeStrips(doc(),ids));})),
      button('Crossfade selected',guard(()=>{
        if(selected.length!==2) throw Error('Select two overlapping strips on one track.');
        commit(N.crossfade(doc(),...selected));
      })),
      field('Preset',presets),button('Apply preset',guard(()=>commit(N.updateStrips(doc(),selected,PRESETS[presets.value])))),
      field('Event name',eventName),button('Add event at time',guard(()=>{
        const at=N.sourceAt(doc(),s,time);
        if(!at) throw Error('Move the playhead inside the strip.');
        apply('events',[...s.events,{time:at.time,name:eventName.value.trim()||'event'}]);
      })),
      button('Clear events',guard(()=>apply('events',[])))));
    inspector.append(node('p',{textContent:'Layer '+track.name+' · events: '+(s.events.map(e=>e.name).join(', ')||'none')}));
  }

  function renderLayer(d){
    const track=d.tracks.find(t=>t.id===layer);
    if(!track) return;
    inspector.append(node('h4',{textContent:'Layer: '+track.name}));
    const patch=next=>commit(N.updateTrack(doc(),track.id,next));
    const name=node('input',{value:track.name,maxLength:40,name:'layerName'});
    name.onchange=guard(()=>patch({name:name.value}));
    inspector.append(field('Layer name',name));
    inputs([['mode','Blend mode',{options:[['Override','override'],['Additive','additive']]}],['weight','Layer weight',{min:0,max:1}]],
      track,(key,value)=>patch({[key]:value}));
    inputs(Object.keys(track.channels).map(k=>[k,({position:'Position',quaternion:'Rotation',scale:'Scale',morph:'Face morphs'})[k]+' weight',{min:0,max:1}]),
      track.channels,(key,value)=>patch({channels:{...track.channels,[key]:value}}));
    const map=labels();
    const names=[...new Set([...sources().flatMap(s=>s.clip.tracks.map(t=>map.get(t.name.slice(0,t.name.lastIndexOf('.'))))),...(track.mask??[])].filter(Boolean))];
    const mask=node('select',{multiple:true,size:Math.min(6,names.length+1),name:'mask'},...names.map(n=>new Option(n,n,false,!!track.mask?.includes(n))));
    mask.onchange=guard(()=>{
      const chosen=[...mask.selectedOptions].map(o=>o.value);
      patch({mask:chosen.length?chosen:null});
    });
    inspector.append(field('Mask (none selected means all targets)',mask));
    const group=node('input',{value:d.groups.find(g=>g.id===track.group)?.name??'',maxLength:40,name:'group'});
    group.onchange=guard(()=>commit(N.groupTracks(doc(),[track.id],group.value.trim()&&group.value.trim())));
    inspector.append(field('Group',group),node('div',{className:'nla-row'},
      button('Layer down',guard(()=>commit(N.moveTrack(doc(),track.id,-1)))),
      button('Layer up',guard(()=>commit(N.moveTrack(doc(),track.id,1)))),
      button('Remove layer',guard(()=>{selected=[];commit(N.removeTrack(doc(),track.id));}))));
  }

  const source=node('select',{name:'source'}),timeBox=number(0,{min:0,name:'time'}),markerName=node('input',{value:'marker',maxLength:64});
  const nameBox=node('input',{maxLength:40,name:'timeline'}),snapBox=number(.1,{min:0,max:10,name:'snap'});
  const markerList=node('div',{className:'nla-row'});
  nameBox.onchange=guard(()=>commit(N.updateDoc(doc(),{name:nameBox.value.trim()||'Timeline'})));
  snapBox.onchange=guard(()=>commit(N.updateDoc(doc(),{snap:snapBox.valueAsNumber})));
  timeBox.onchange=guard(()=>seek(timeBox.valueAsNumber||0));
  top.append(
    button('Undo timeline',guard(()=>step('undo'))),button('Redo timeline',guard(()=>step('redo'))),
    button('Zoom out',()=>{zoom=Math.max(4,zoom/1.5);render();}),button('Zoom in',()=>{zoom=Math.min(400,zoom*1.5);render();}),
    field('Multi-select',node('input',{type:'checkbox',name:'multi'})),
    field('Timeline name',nameBox),field('Snap (s)',snapBox),field('Time (s)',timeBox),
    field('Source clip',source),
    button('Add layer',guard(()=>{const next=N.addTrack(doc());layer=next.tracks.at(-1).id;selected=[];commit(next);})),
    button('Add strip',guard(()=>{
      const pick=sources()[source.selectedIndex];
      if(!pick) throw Error('Open an animated GLB or apply a library clip first.');
      let next=doc();
      if(!next.tracks.some(t=>t.id===layer)){next=N.addTrack(next);layer=next.tracks.at(-1).id;}
      const events=(pick.clip.userData?.events??[]).slice(0,64);
      next=N.addStrip(next,layer,{clip:{index:pick.index,name:pick.clip.name},out:pick.clip.duration,events,
        start:N.snapTime(next,time)});
      selected=[next.tracks.find(t=>t.id===layer).strips.at(-1).id];
      commit(next);
    })),
    field('Marker name',markerName),
    button('Add marker at time',guard(()=>commit(N.addMarker(doc(),time,markerName.value.trim()||'marker')))),
    button('Play on timeline',guard(()=>{
      const clip=publish();
      const v=view(),index=v.importedClips.findIndex(c=>c.name===clip.name);
      if(v.importedClip!==index) v.selectImportedClip(index);
      v.seekAnimation(Math.min(time,clip.duration));
      host.save();
      say('Playback holds '+clip.name+' · '+clip.duration.toFixed(2)+' s. Edits update it. Press Play.');
    })));
  body.append(top,markerList,lanes,inspector,status);
  const keys=installKeyTools(body,api),library=installAnimLibrary(body,api);

  function render(){
    if(!panel.open) return;
    const v=view();
    if(!v?.modelRoot) return say('Build or open a scene first.');
    if(root!==v.modelRoot){root=v.modelRoot;selected=[];layer=null;time=0;say('');}
    listed=v.importedClips;
    const d=doc();
    const ids=new Set(d.tracks.flatMap(t=>t.strips.map(s=>s.id)));
    selected=selected.filter(id=>ids.has(id));
    const pick=source.value;
    source.replaceChildren(...sources().map(s=>new Option(s.clip.name||'Untitled clip',s.index)));
    if([...source.options].some(o=>o.value===pick)) source.value=pick;
    nameBox.value=d.name;snapBox.value=d.snap;timeBox.value=+time.toFixed(3);
    markerList.replaceChildren(...d.markers.map((m,i)=>button('Remove marker '+m.name+' @ '+m.time.toFixed(2)+'s',guard(()=>commit(N.removeMarker(doc(),i))))));
    const left=lanes.scrollLeft;
    renderLanes(d);
    lanes.scrollLeft=left;
    inspector.replaceChildren();
    if(selected.length) renderStrip(d);
    renderLayer(d);
    keys.refresh();library.refresh();
  }
  onPanelOpen(panel,render);

  // Called on every animation change: keeps the playhead and announces events during playback,
  // whether or not the panel is open.
  return state=>{
    if(!state||!view()?.modelRoot) return;
    const v=view(),ours=v.importedClips[v.importedClip]?.name===output(),playing=state.playing&&ours;
    if(panel.open&&(root!==v.modelRoot||!playing&&listed!==v.importedClips)) render();
    // The last tick of a play without looping arrives already stopped, with the time moved on.
    if(!playing&&!(ours&&lastPlayed!==null&&state.currentTime>lastPlayed)){lastPlayed=null;return;}
    const now=state.currentTime;
    // A looped playback finishes the last lap before starting the next.
    const spans=lastPlayed===null?[[-1,now]]:now<lastPlayed?[[lastPlayed,N.nlaDuration(doc())],[-1,now]]:[[lastPlayed,now]];
    for(const [from,to] of spans) for(const e of N.events(doc(),from,to)){
      say('Event: '+e.name+' at '+e.time.toFixed(2)+' s');
      document.dispatchEvent(new CustomEvent('sculta-animation-event',{detail:e}));
    }
    lastPlayed=playing?now:null;time=now;
  };
}
