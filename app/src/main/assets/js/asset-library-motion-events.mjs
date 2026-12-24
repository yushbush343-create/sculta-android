// Accessible named animation marker authoring for the currently selected native
// rig. No marker runs arbitrary script, audio, or game logic.
import {setMotionEvents,validateMotionEvents} from './asset-library-motion.mjs';
import {animationDuration} from './animation-core.mjs';
export function mountMotionEvents(container,{getState,playhead=()=>0,onChange=()=>{}}={}){
 if(!container||typeof getState!=='function')throw Error('Motion event panel requires a selected rig accessor.');
 const doc=container.ownerDocument;
 function el(tag,text='',attrs={}){const e=doc.createElement(tag);e.textContent=text;for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));return e;}
 const wrapper=el('div','',{class:'motion-events'}),heading=el('strong','Animation event markers'),
   help=el('p','Named timeline metadata only. No scripts are executed.'),
   controls=el('div','',{class:'motion-event-controls'}),time=el('input','',{type:'number',min:0,step:.01,'aria-label':'Marker time in seconds'}),
   name=el('input','',{type:'text',maxlength:128,placeholder:'e.g. Footstep', 'aria-label':'Marker name'}),
   atPlayhead=el('button','Use playhead',{type:'button'}),add=el('button','Add marker',{type:'button'}),list=el('ol','',{'aria-label':'Animation event marker list'}),status=el('p','',{role:'status'});
 controls.append(time,name,atPlayhead,add);wrapper.append(heading,help,controls,list,status);container.replaceChildren(wrapper);
 let current=null,editing=-1;
 function message(text){status.textContent=text;}
 function state(){const s=getState();if(!s?.rig||!(s.tracks instanceof Map))throw Error('Select an editable rig.');return s;}
 function duration(s){return animationDuration([...s.tracks.values()]);}
 function refresh(){
   const s=getState();if(current!==s){current=s;editing=-1;name.value='';time.value='0';}
   const active=!!s?.rig&&s.tracks instanceof Map;
   for(const e of [time,name,add,atPlayhead])e.disabled=!active;
   list.replaceChildren();
   if(!active){message('Select a rig to author event markers.');return;}
   const end=duration(s);time.max=String(end);time.value ||= '0';
   let events;try{events=validateMotionEvents(s.events??[],3600);}catch(e){message(e.message);return;}
   add.textContent=editing<0?'Add marker':'Update marker';
   for(const [i,event] of events.entries()){
     const row=el('li'),label=el('span',event.time.toFixed(2)+' s · '+event.name+(event.time>end?' (outside clip)':'')),edit=el('button','Edit',{type:'button','aria-label':'Edit marker '+event.name}),remove=el('button','Remove',{type:'button','aria-label':'Remove marker '+event.name});
     edit.onclick=()=>{editing=i;time.value=String(event.time);name.value=event.name;add.textContent='Update marker';name.focus();};
     remove.onclick=()=>{try{const target=state();if(target!==s)throw Error('Rig selection changed.');target.events=validateMotionEvents(events.filter((_,j)=>j!==i),3600);editing=-1;onChange(target);refresh();message('Marker removed.');}catch(e){message(e.message);}};
     row.append(label,edit,remove);list.append(row);
   }
 }
 atPlayhead.onclick=()=>{try{const s=state(),value=Number(playhead());if(!Number.isFinite(value))throw Error('Invalid playhead.');time.value=String(Math.min(duration(s),Math.max(0,value)));}catch(e){message(e.message);}};
 add.onclick=()=>{try{const s=state();if(current!==s)throw Error('Rig selection changed.');const events=validateMotionEvents(s.events??[],3600),value=validateMotionEvents([{time:time.valueAsNumber,name:name.value}],duration(s))[0];if(editing<0)events.push(value);else events[editing]=value;s.events=validateMotionEvents(events,3600);editing=-1;name.value='';onChange(s);refresh();message('Marker saved.');}catch(e){message(e.message);}};
 refresh();return {refresh,dispose(){wrapper.remove();}};
}
