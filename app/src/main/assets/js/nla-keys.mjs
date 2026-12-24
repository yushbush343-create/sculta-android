// Multi-key dope sheet, key reduction and draggable Bézier handles over imported and native tracks.
import {editKeys,editNative,reduceTrack,reduceNative,continuity} from './curve-core.mjs';
import {editCubicTangents,cubicTangents,isCubicChannel} from './motion.mjs';
import {node,button,field,select} from './nla-editor.mjs';
import {onPanelOpen} from './strip-composer.mjs';

// Two draggable handles for a segment, with a text field for keyboard entry.
export function easePad(ease,label,apply){
  const size=200,value=ease.slice();
  const canvas=node('canvas',{width:size,height:size,className:'nla-pad'});
  const text=node('input',{value:value.join(' '),name:'ease'});
  canvas.setAttribute('aria-label',label);
  const draw=()=>{
    const c=canvas.getContext('2d'),x=v=>v*size,y=v=>size-v*size;
    c.clearRect(0,0,size,size);
    c.strokeStyle='#74e7c8';c.lineWidth=3;c.beginPath();c.moveTo(0,size);
    c.bezierCurveTo(x(value[0]),y(value[1]),x(value[2]),y(value[3]),size,0);c.stroke();
    for(const [i,from] of [[0,[0,size]],[2,[size,0]]]){
      c.strokeStyle='#54766b';c.lineWidth=2;c.beginPath();c.moveTo(...from);c.lineTo(x(value[i]),y(value[i+1]));c.stroke();
      c.fillStyle='#ffc168';c.beginPath();c.arc(x(value[i]),y(value[i+1]),11,0,Math.PI*2);c.fill();
    }
  };
  canvas.onpointerdown=e=>{
    const rect=canvas.getBoundingClientRect();
    const at=ev=>[(ev.clientX-rect.left)/rect.width,1-(ev.clientY-rect.top)/rect.height].map(v=>Math.round(Math.min(1,Math.max(0,v))*100)/100);
    const [px,py]=at(e);
    const i=Math.hypot(px-value[0],py-value[1])<=Math.hypot(px-value[2],py-value[3])?0:2;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove=ev=>{[value[i],value[i+1]]=at(ev);text.value=value.join(' ');draw();};
    canvas.onpointerup=()=>{canvas.onpointermove=canvas.onpointerup=null;apply(value.slice());};
  };
  text.onchange=()=>apply(text.value.trim().split(/\s+/).map(Number));
  draw();
  return node('div',{className:'nla-row'},canvas,field(label,text));
}

// Cubic spline slopes at one key, drawn either side of it: equal slopes make one straight line.
export function tangentPad(incoming,outgoing,label,apply){
  const size=200,mid=size/2,reach=60,value=[incoming,outgoing],scale=70/Math.max(1,...value.map(Math.abs));
  const canvas=node('canvas',{width:size,height:size,className:'nla-pad'});
  const text=node('input',{name:'slopes'});
  canvas.setAttribute('aria-label',label);
  const at=i=>[mid+(i?reach:-reach),mid+(i?-1:1)*value[i]*scale];
  const draw=()=>{
    const c=canvas.getContext('2d');
    text.value=value.map(v=>+v.toFixed(3)).join(' ');
    c.clearRect(0,0,size,size);
    c.strokeStyle='#54766b';c.lineWidth=2;c.beginPath();c.moveTo(0,mid);c.lineTo(size,mid);c.stroke();
    for(const i of [0,1]){
      c.strokeStyle='#74e7c8';c.beginPath();c.moveTo(mid,mid);c.lineTo(...at(i));c.stroke();
      c.fillStyle='#ffc168';c.beginPath();c.arc(...at(i),11,0,Math.PI*2);c.fill();
    }
    c.fillStyle='#fff';c.fillRect(mid-4,mid-4,8,8);
  };
  canvas.onpointerdown=e=>{
    const rect=canvas.getBoundingClientRect(),i=e.clientX-rect.left<rect.width/2?0:1;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove=ev=>{
      const y=Math.min(size,Math.max(0,(ev.clientY-rect.top)/rect.height*size));
      value[i]=Math.round((i?mid-y:y-mid)/scale*100)/100;
      draw();
    };
    canvas.onpointerup=()=>{canvas.onpointermove=canvas.onpointerup=null;apply(value.slice());};
    canvas.onpointercancel=()=>{canvas.onpointermove=canvas.onpointerup=null;};
  };
  text.onchange=()=>apply(text.value.trim().split(/\s+/).map(Number));
  draw();
  return node('div',{className:'nla-row'},canvas,field(label,text));
}

export function installKeyTools(parent,api){
  const panel=node('details',{id:'nla-keys'},node('summary',{textContent:'Multi-key editing'}));
  const tracks=node('select',{multiple:true,size:6,name:'tracks'}),all=button('Select all tracks',()=>{
    for(const o of tracks.options) o.selected=true;
    draw();
  });
  const sheet=node('canvas',{width:340,height:200,style:'width:100%;touch-action:none;background:#152521'});
  sheet.setAttribute('aria-label','Dope sheet of selected tracks. Drag across to select a time range.');
  const num=(name,value)=>node('input',{type:'number',step:'any',value,name});
  const from=num('from',0),to=num('to',1),shift=num('shift',0),scale=num('scale',1),offset=num('offset',0),tolerance=num('tolerance',.001);
  const component=select([['X',0],['Y',1],['Z',2],['W / 4th',3]]),part=select([['Position','position'],['Scale','scale']]);
  const pad=node('div');
  let rows=[];

  function collect(){
    const view=api.view(),out=[],map=api.labels();
    view.importedClips.forEach((clip,c)=>{
      if(clip.name===api.output()) return;
      clip.tracks.forEach((track,t)=>{
        const dot=track.name.lastIndexOf('.'),id=track.name.slice(0,dot);
        out.push({key:'c'+c+':'+t,label:clip.name+' / '+(map.get(id)||id)+track.name.slice(dot),times:Array.from(track.times),c,t});
      });
    });
    const native=(owner,prefix,name)=>{
      for(const [id,track] of owner) if(track.keyframes.length)
        out.push({key:prefix+id,label:name(id),times:track.keyframes.map(k=>k.time),map:owner,id,native:track});
    };
    const names=new Map();
    view.modelRoot.traverse(o=>{if(o.userData.scultaAnimationId) names.set(o.userData.scultaAnimationId,o.name||o.type);});
    native(view.animationTracks,'o:',id=>'Keys / '+(names.get(id)||id));
    for(const [mesh,state] of view.riggedMeshes) native(state.tracks,mesh.uuid+':',id=>'Keys / '+mesh.name+' / '+state.bones.get(id).name);
    return out;
  }
  const chosen=()=>[...tracks.selectedOptions].map(o=>rows.find(r=>r.key===o.value)).filter(Boolean);
  const range=()=>({from:from.valueAsNumber,to:to.valueAsNumber});
  const end=()=>Math.max(1,...chosen().flatMap(r=>r.times));

  function draw(){
    const c=sheet.getContext('2d'),list=chosen(),length=end(),x=t=>8+(sheet.width-16)*t/length;
    sheet.height=Math.max(60,list.length*26);
    c.fillStyle='rgba(116,231,200,.25)';
    c.fillRect(x(from.valueAsNumber),0,x(to.valueAsNumber)-x(from.valueAsNumber),sheet.height);
    list.forEach((row,i)=>{
      for(const t of row.times){
        c.fillStyle=t>=from.valueAsNumber-1e-5&&t<=to.valueAsNumber+1e-5?'#ffdfac':'#ffc168';
        c.fillRect(x(t)-1,i*26+15,2,9);
      }
      c.fillStyle='#fff';c.fillText(row.label.slice(0,60),10,i*26+11);
    });
    pad.replaceChildren();
    drawTangents(list[0]);
    const row=list[0],k=row?.native?.keyframes.findIndex(key=>key.time>=from.valueAsNumber-1e-5);
    if(row?.native&&k>=0&&k<row.native.keyframes.length-1)
      pad.append(easePad(row.native.keyframes[k].ease??[.42,0,.58,1],'Bézier handles from key at '+row.native.keyframes[k].time.toFixed(2)+' s',api.guard(ease=>{
        if(ease.length!==4) throw Error('Enter four handle values.');
        const keyframes=row.native.keyframes.map((key,i)=>i===k?{...key,ease}:key);
        swap([[row,{...row.native,keyframes,step:false}]],'Bézier handles applied.');
      })));
  }
  function drawTangents(row){
    if(!row||row.native) return;
    const track=api.view().importedClips[row.c].tracks[row.t];
    if(!isCubicChannel(track)) return;
    const key=row.times.findIndex(t=>t>=from.valueAsNumber-1e-5),axis=+component.value;
    if(key<0||axis>=track.getValueSize()/3) return;
    pad.append(tangentPad(...cubicTangents(track,key,axis),'Cubic tangents (in out) at key '+row.times[key].toFixed(2)+' s',api.guard(([incoming,outgoing])=>{
      swap([[row,editCubicTangents(track,{key,component:axis,incoming,outgoing})]],'Cubic tangents applied.');
    })));
  }
  sheet.onpointerdown=e=>{
    const rect=sheet.getBoundingClientRect(),length=end();
    const at=ev=>+Math.max(0,((ev.clientX-rect.left)/rect.width*sheet.width-8)/(sheet.width-16)*length).toFixed(3);
    const a=at(e);
    sheet.setPointerCapture(e.pointerId);
    sheet.onpointerup=ev=>{
      sheet.onpointerup=null;
      const b=at(ev);
      from.value=Math.min(a,b);to.value=Math.max(a,b);
      draw();
    };
  };

  // One undo step for every changed track, computed before anything is applied.
  function swap(changes,message){
    const view=api.view(),before=view.importedClips.slice(),clips=new Map(),maps=[];
    for(const [row,next] of changes){
      if(row.native) maps.push([row.map,row.id,row.map.get(row.id),next]);
      else{
        if(!clips.has(row.c)) clips.set(row.c,before[row.c].clone());
        clips.get(row.c).tracks[row.t]=next;
      }
    }
    for(const clip of clips.values()) clip.resetDuration();
    const apply=forward=>{
      for(const [map,id,old,next] of maps) map.set(id,forward?next:old);
      // Found by object, not index: the clip list can change between an edit and its undo.
      for(const [c,clip] of clips){
        const index=view.importedClips.indexOf(forward?before[c]:clip);
        if(index>=0) api.replaceClip(index,forward?clip:before[c]);
        else api.say('“'+clip.name+'” is no longer in the scene; its keys were left alone.');
      }
      view.seekAnimation(view.animationCurrentTime);
    };
    api.perform(()=>apply(true),()=>apply(false));
    api.say(message);
  }
  const each=(message,imported,native)=>api.guard(()=>{
    const list=chosen(),view=api.view();
    if(!list.length) throw Error('Select one or more tracks.');
    view.animationPlaying=false;
    swap(list.map(row=>[row,row.native?native(row.native):imported(view.importedClips[row.c].tracks[row.t])]),message);
  });
  const edit=(message,change)=>each(message,
    track=>editKeys(api.THREE,track,range(),change()),track=>editNative(track,range(),change()));

  panel.append(field('Tracks',tracks),all,sheet,node('div',{className:'nla-row'},
    field('From (s)',from),field('To (s)',to),
    field('Shift (s)',shift),button('Shift keys',edit('Keys shifted.',()=>({shift:shift.valueAsNumber}))),
    field('Time scale',scale),button('Scale keys',edit('Keys scaled from the range start.',()=>({scale:scale.valueAsNumber}))),
    field('Offset',offset),field('Component',component),field('Native part',part),
    button('Offset values',edit('Values offset.',()=>({offset:offset.valueAsNumber,component:+component.value,part:part.value}))),
    button('Delete keys',edit('Keys deleted.',()=>({remove:true}))),
    button('Make stepped',each('Tracks are stepped.',
      track=>editKeys(api.THREE,track,range(),{interpolation:api.THREE.InterpolateDiscrete}),track=>({...track,step:true}))),
    button('Make linear',each('Tracks are linear.',
      track=>editKeys(api.THREE,track,range(),{interpolation:api.THREE.InterpolateLinear}),
      track=>({objectId:track.objectId,keyframes:track.keyframes.map(({ease,...key})=>key)}))),
    field('Tolerance',tolerance),button('Reduce keys',each('Keys reduced within tolerance.',
      track=>reduceTrack(api.THREE,track,tolerance.valueAsNumber),track=>reduceNative(track,tolerance.valueAsNumber))),
    button('Fix quaternion flips',each('Rotations take the short path.',
      track=>continuity(api.THREE,track),track=>track))),pad);
  parent.append(panel);
  tracks.onchange=from.onchange=to.onchange=component.onchange=draw;
  function refresh(){
    if(!panel.open) return;
    const picked=new Set([...tracks.selectedOptions].map(o=>o.value));
    rows=collect();
    tracks.replaceChildren(...rows.map(r=>new Option(r.label,r.key,false,picked.has(r.key))));
    draw();
  }
  // Fill the list as the tap opens it; a toggle event comes later.
  onPanelOpen(panel,refresh);
  return {refresh};
}
