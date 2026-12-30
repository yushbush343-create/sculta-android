import {maxStrips,stripFields as fields} from './strip-draft.mjs';
import { checkSequence, sequenceDuration, stripLength, stripSample } from './animation-editor.mjs';

const prefix='Sequence: ';
const maxSeconds=60,maxKeys=120_000;
export const isSequenceClip=clip=>clip?.name?.startsWith(prefix);

export function bakeStrips(THREE,name,strips) {
  if(!name.trim()||name.length>40) throw Error('Enter a sequence name up to 40 characters.');
  if(!strips.length||strips.length>maxStrips) throw Error('Add between 1 and 16 strips.');
  const issues=checkSequence(strips);
  if(issues.length) throw Error(issues[0]);
  const duration=sequenceDuration(strips);
  if(duration>maxSeconds) throw Error('Keep the sequence at 60 seconds or less.');
  const sources=new Map(),channels=new Map();
  for(const strip of strips){
    if((strip.weight??1)===0) continue;
    const tracks=new Map();
    for(const track of strip.clip.tracks){
      const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
      if(strip.mask&&!strip.mask.includes(nodeName)) continue;
      if(!['position','quaternion','scale','morphTargetInfluences'].includes(propertyName))
        throw Error('Unsupported animation channel: '+propertyName+'.');
      if(tracks.has(track.name)) throw Error('A source clip contains duplicate animation channels.');
      const interpolant=track.createInterpolant();
      const first=Array.from(interpolant.evaluate(0));
      if(!first.length||!first.every(Number.isFinite)) throw Error('A source clip contains invalid animation values.');
      const prior=channels.get(track.name);
      if(prior&&prior.first.length!==first.length) throw Error('Source clips disagree on channel size.');
      if(!prior) channels.set(track.name,{track,propertyName,first,values:[]});
      tracks.set(track.name,{interpolant,step:track.getInterpolation()===THREE.InterpolateDiscrete});
    }
    sources.set(strip,tracks);
  }
  if(!channels.size) throw Error('Add a strip with a visible animation channel and nonzero weight.');
  const times=new Map();
  const mark=time=>times.set(Math.fround(time),time);
  mark(0);mark(duration);
  for(let i=1;i<duration*30;i++) mark(i/30);
  const bits=new DataView(new ArrayBuffer(4));
  const guard=(time,side)=>{
    // One exported Float32 tick is enough to encode a discontinuity. A fixed
    // guard width can land on the wrong side of a neighboring authored key.
    if(time<=0&&side<0) return;
    bits.setFloat32(0,time);
    bits.setUint32(0,bits.getUint32(0)+side);
    const near=bits.getFloat32(0);
    if(near>0&&near<duration&&!times.has(near)) mark(near);
  };
  for(const s of strips){
    if(!sources.has(s)) continue;
    if((s.repeat??1)>120) throw Error('Keep each strip at 120 repeats or less.');
    const speed=s.speed??1,end=s.start+stripLength(s),cycle=s.clip.duration/speed;
    for(const t of [s.start,s.start+(s.blendIn??0),end-(s.blendOut??0),end]) mark(t);
    if(!s.blendIn) guard(s.start,-1);
    if(!s.blendOut) guard(end,1);
    for(let i=0;i<(s.repeat??1);i++){
      if(i) {
        const restart=s.start+i*cycle;
        mark(restart);
        guard(restart,-1);
      }
      for(const t of s.clip.tracks){
        if(!sources.get(s).has(t.name)) continue;
        const step=t.getInterpolation()===THREE.InterpolateDiscrete;
        for(const key of t.times){
          const time=s.start+i*cycle+key/speed;
          if(time<=end) {
            mark(time);
            if(step) guard(time,-1);
          }
          if(times.size*channels.size>maxKeys) throw Error('Too many sequence keys. Shorten the sequence or use fewer animated channels.');
        }
      }
    }
  }
  if(times.size*channels.size>maxKeys) throw Error('Too many sequence keys. Shorten the sequence or use fewer animated channels.');
  const samples=[...times.keys()].sort((a,b)=>a-b);
  const qa=new THREE.Quaternion(),qb=new THREE.Quaternion();
  for(const time of samples){
    const active=strips.map(s=>[sources.get(s),sources.has(s)?stripSample(s,times.get(time)):null,s.speed??1]).filter(([,sample])=>sample);
    for(const [name,ch] of channels){
      let value=ch.first.slice();
      for(const [tracks,sample,speed] of active){
        const source=tracks.get(name);
        if(!source) continue;
        // Inverting a shifted/scaled time can land a few double-precision ULPs
        // before the original Float32 key, incorrectly holding the prior value.
        const roundoff=source.step?Math.max(times.get(time)*speed,sample.time)*Number.EPSILON*4:0;
        const src=source.interpolant.evaluate(sample.time+roundoff);
        const w=sample.influence;
        if(ch.propertyName==='quaternion') value=qa.fromArray(value).slerp(qb.fromArray(src),w).normalize().toArray();
        else value=value.map((v,i)=>v+(src[i]-v)*w);
      }
      if(!value.every(Number.isFinite)) throw Error('A source clip contains invalid animation values.');
      for(const component of value) ch.values.push(component);
    }
  }
  const tracks=[...channels.values()].map(ch=>new ch.track.constructor(ch.track.name,samples,ch.values));
  return new THREE.AnimationClip(prefix+name.trim(),samples.at(-1),tracks);
}

function node(tag,text) {
  const out=document.createElement(tag);
  if(text!==undefined) out.textContent=text;
  return out;
}

export function onPanelOpen(panel,refresh){
  let observedOpen=false;
  function syncDisclosure(){
    if (observedOpen===panel.open) return;
    observedOpen=panel.open;
    if (observedOpen) refresh();
  }
  // A native details toggle event is deferred. Populate controls atomically
  // with summary activation, including keyboard-generated clicks.
  panel.querySelector(':scope > summary').addEventListener('click',event=>{
    if (event.defaultPrevented) return;
    event.preventDefault();
    panel.open=!panel.open;
    syncDisclosure();
  });
  panel.ontoggle=syncDisclosure;
  syncDisclosure();
}

export function mountStripComposer(parent,getView,save,THREE,listNative) {
  const panel=node('details');
  panel.id='strip-composer';
  panel.append(node('summary','Compose animation strips'),
    node('p','Add imported clips or a snapshot of the current timeline. Lower rows play over upper rows. Fades without another strip underneath use the first pose of each channel.'));
  const status=node('p');
  status.setAttribute('role','status');
  const sources=node('select'),name=node('input'),rows=node('div');
  name.maxLength=40;
  const initialName='New sequence';
  name.value=initialName;
  const add=node('button','Add strip'),bake=node('button','Create sequence clip'),diagram=node('div');
  diagram.setAttribute('role','group');diagram.setAttribute('aria-label','Strip placement');
  function label(text,input,target=panel){const l=node('label',text);l.append(input);target.append(l);}
  label('Source',sources);
  panel.append(add,diagram,rows);
  label('Sequence name',name);
  panel.append(bake,status);
  parent.append(panel);
  let owner=null,clips=null,items=[];
  function refresh(){
    if(!panel.open) return;
    const view=getView();
    if(owner!==view?.modelRoot){
      owner=view?.modelRoot;
      items=view?.stripDraft?.items??[];
      name.value=view?.stripDraft?.name??initialName;
      status.textContent='';
      clips=null;
      render();
    }
    if(clips!==view?.importedClips||!sources.options.length){
      clips=view?.importedClips;
      const last=sources.value;
      sources.replaceChildren(new Option('Current timeline snapshot','native'),...(clips??[]).map((c,i)=>new Option(c.name||'Untitled clip',i)));
      if([...sources.options].some(o=>o.value===last)) sources.value=last;
      else if(clips?.length) sources.selectedIndex=1;
    }
    add.disabled=!owner||items.length>=maxStrips;
    bake.disabled=!items.length;
  }
  function changed(){
    const view=getView();
    if(!owner||owner!==view?.modelRoot) return;
    view.stripDraft={name:name.value,items};
    view.hasEdits=true;
    save();
  }
  name.oninput=changed;
  function draw(){
    diagram.replaceChildren();
    if(!items.length||checkSequence(items).length) return;
    const total=sequenceDuration(items);
    diagram.append(node('p','0 s to '+total.toFixed(2)+' s'));
    items.forEach((item,i)=>{
      const lane=node('div'),bar=node('span',String(i+1));
      lane.title=item.clip.name+' at '+item.start.toFixed(2)+' s';
      Object.assign(lane.style,{position:'relative',height:'1.6em',marginBottom:'2px',background:'#152521'});
      Object.assign(bar.style,{position:'absolute',left:100*item.start/total+'%',width:100*stripLength(item)/total+'%',
        background:'#276a59',textAlign:'center',whiteSpace:'nowrap',overflow:'hidden'});
      lane.append(bar);diagram.append(lane);
    });
  }
  function render(){
    rows.replaceChildren();
    items.forEach((item,i)=>{
      const row=node('fieldset'),title=node('legend',(i+1)+'. '+item.clip.name);
      row.append(title);
      for(const [key,text,,min,max] of fields){
        const input=node('input');
        Object.assign(input,{type:'number',step:'any',min,max,value:Number.isFinite(item[key])?item[key]:''});
        input.oninput=()=>{item[key]=input.validity.valid?input.valueAsNumber:NaN;draw();changed();};
        label(text,input,row);
      }
      const targets=new Map();
      owner.traverse(object=>targets.set(object.uuid,object.userData.scultaBoneId||object.name||object.type));
      const mask=node('select');
      mask.replaceChildren(new Option('All animated targets',''),...[...new Set(item.clip.tracks
        .map(track=>THREE.PropertyBinding.parseTrackName(track.name).nodeName))]
        .map(id=>new Option(targets.get(id)||id,id)));
      mask.value=item.mask?.[0]??'';
      mask.onchange=()=>{item.mask=mask.value?[mask.value]:null;changed();};
      label('Target mask',mask,row);
      for(const [text,delta] of [['Move up',-1],['Move down',1],['Remove',0]]){
        const button=node('button',text);
        button.disabled=delta!==0&&!items[i+delta];
        button.onclick=()=>{
          if(delta) [items[i],items[i+delta]]=[items[i+delta],items[i]];
          else items.splice(i,1);
          render();
          changed();
        };
        row.append(button);
      }
      rows.append(row);
    });
    draw();
    refresh();
  }
  add.onclick=()=>{
    try{
      refresh();
      const view=getView();
      if(!owner) throw Error('Build or open a scene first.');
      if(items.length>=maxStrips) return;
      const clip=sources.value==='native'?listNative(view)[0]:clips[Number(sources.value)];
      if(!(clip?.duration>0)) throw Error('Add timeline keys before capturing a clip.');
      const item=Object.fromEntries(fields.map(([key,,initial])=>[key,initial]));
      item.start=checkSequence(items).length?0:Math.min(maxSeconds,sequenceDuration(items));
      // Snapshot each source so later channel edits cannot change a pending composition.
      item.source=sources.value==='native'?'native':'imported';
      item.clip=new THREE.AnimationClip(clip.name,clip.duration,clip.tracks.slice());
      items.push(item);
      status.textContent='Strip added. Edit its start time to overlap another strip.';
      render();
      changed();
    }catch(error){status.textContent=error.message;}
  };
  bake.onclick=()=>{
    try{
      refresh();
      const view=getView();
      if(!owner) throw Error('Build or open a scene first.');
      const clip=bakeStrips(THREE,name.value,items);
      if(view.importedClips.some(c=>c.name===clip.name)) throw Error('Choose a different sequence name.');
      view.addSequenceClip(clip);
      save();
      refresh();
      status.textContent='Created '+clip.name+' · '+clip.duration.toFixed(2)+' s. Source clips are unchanged.';
    }catch(error){status.textContent=error.message;}
  };
  onPanelOpen(panel,refresh);
  return refresh;
}
