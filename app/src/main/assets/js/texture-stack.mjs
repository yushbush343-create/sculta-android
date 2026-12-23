const defaults={
  name:'',group:0,groupOpacity:1,groupVisible:true,
  brightness:100,contrast:100,saturation:100,invert:false,
  generator:'none',scale:8,seed:7,cutoff:50
};
export function layerSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(k=>!Object.hasOwn(defaults,k)))throw Error('Invalid layer settings.');
  const v={...defaults,...input};
  const range=(k,min,max)=>Number.isInteger(v[k])&&v[k]>=min&&v[k]<=max;
  if(typeof v.name!=='string'||v.name.length>32||!range('group',0,6)||
    typeof v.groupVisible!=='boolean'||!Number.isFinite(v.groupOpacity)||v.groupOpacity<0||v.groupOpacity>1||
    typeof v.invert!=='boolean'||!['none','noise','cells','checker','wave'].includes(v.generator)||
    !range('seed',0,65535)||!range('cutoff',0,100)||!range('scale',1,128)||
    !['brightness','contrast','saturation'].every(k=>range(k,0,200)))
    throw Error('Invalid layer settings. Check name, mask and filter values.');
  return v;
}
const single={group:0,groupOpacity:1,groupVisible:true};
export function checkGroups(layers){
  const seen=new Set();
  for(let i=0;i<layers.length;){
    const {group,groupOpacity,groupVisible}=layers[i].style;
    if(!group){i++;continue;}
    if(seen.has(group)||layers[i+1]?.style.group!==group)throw Error('Groups must contain adjacent layers.');
    seen.add(group);
    while(layers[i]?.style.group===group){
      const s=layers[i++].style;
      if(s.groupOpacity!==groupOpacity||s.groupVisible!==groupVisible)throw Error('Inconsistent layer group.');
    }
  }
  return layers;
}
const meta=layers=>layers.map(l=>({style:{...l.style},blend:l.blend,visible:l.visible,opacity:l.opacity}));
function changeGroup(layers,group,patch){
  for(const layer of layers)if(layer.style.group===group)layer.style={...layer.style,...patch};
}
function indexOk(layers,i){return Number.isInteger(i)&&i>=0&&i<layers.length;}
export function stackChange(layers,index,op){
  if(!indexOk(layers,index))throw Error('Select a layer.');
  const attrs=meta(layers),layer=layers[index],group=layer.style.group;
  let action={kind:'metadata'},next=index;
  if(op.kind==='group'){
    if(!index)throw Error('Select a layer above another layer.');
    const below=layers[index-1].style;
    if(group&&group===below.group)throw Error('Already grouped.');
    const id=below.group||group||[1,2,3,4,5,6].find(n=>!layers.some(l=>l.style.group===n));
    const patch={group:id,groupOpacity:below.groupOpacity,groupVisible:below.groupVisible};
    if(group)changeGroup(layers,group,patch);
    else layer.style={...layer.style,...patch};
    if(!below.group)layers[index-1].style={...below,...patch};
  }else if(op.kind==='ungroup'){
    if(!group)throw Error('Choose a grouped layer.');
    changeGroup(layers,group,single);
  }else if(op.kind==='style'){
    if('group' in op.patch)throw Error('Use Group to change membership.');
    const style=layerSettings({...layer.style,...op.patch});
    if(group)changeGroup(layers,group,{groupVisible:style.groupVisible,groupOpacity:style.groupOpacity});
    layer.style=style;
  }else if(op.kind==='move'){
    if(!indexOk(layers,op.to)||Math.abs(op.to-index)!==1)throw Error('Reached the edge of the stack.');
    if(layers[op.to].style.group!==group)throw Error('Ungroup before moving between groups.');
    [layers[index],layers[op.to]]=[layers[op.to],layer];
    next=op.to;
    action={kind:'move',index:next,to:index};
  }else if(op.kind==='remove'){
    if(layers.length<2)throw Error('Keep one layer in this channel.');
    action={kind:'insert',index,layer};
    layers.splice(index,1);
    next=Math.min(index,layers.length-1);
    if(group&&layers.filter(l=>l.style.group===group).length===1)changeGroup(layers,group,single);
  }else if(op.kind==='insert'){
    if(layers.length>=6||!op.layer?.ctx)throw Error('Cannot add a layer.');
    next=op.index??index+1;
    if(!Number.isInteger(next)||next<0||next>layers.length)throw Error('Invalid layer location.');
    layers.splice(next,0,op.layer);
    action={kind:'remove',index:next};
  }else if(op.kind==='mask'){
    action={kind:'mask',index,mask:layer.mask};
    layer.mask=op.mask;
  }else if(op.kind!=='metadata')throw Error('Unknown layer action.');
  return {attrs,action,index,next};
}
// Only detached layers or old masks retain canvas memory. Reorders and
// property edits hold small descriptors and work after the editor reopens.
export function undoStack(layers,entry){
  const op=entry.action;
  const inverse=stackChange(layers,Math.min(op.index??entry.index,layers.length-1),op);
  entry.attrs.forEach((attr,i)=>Object.assign(layers[i],attr));
  inverse.index=entry.next;
  inverse.next=entry.index;
  return inverse;
}
