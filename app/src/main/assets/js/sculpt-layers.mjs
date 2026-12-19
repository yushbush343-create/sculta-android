import {buildAdaptiveMirror} from './sculpt-mirror.mjs';
import {bytesToBase64,base64ToBytes} from './core.mjs';

// Layers stay attached to the original indexed mesh. History shares immutable
// base and untouched layer buffers, copying only the layer that received a dab.
export const layersFor=new WeakMap();
export const MAX_SCULPT_LAYERS=8;
const maxComponents=3*40000;

export const sculptLayerName=(item,index)=>item?.name??'Layer '+(index+1);
export function sculptLayerShapeBlock(state){
  const active=state?.items[state.active];
  if(active?.locked)return 'This sculpt layer is locked. Unlock it or choose another layer.';
  if(active&&active.opacity!==1)return 'Set the active layer to 100% to sculpt, or add a layer.';
  return '';
}

function layerName(value){
  const name=typeof value==='string'?value.normalize('NFC').trim():'';
  if(!name||name.length>32||/[\u0000-\u001f\u007f]/.test(name))throw Error('Use a layer name from 1 to 32 characters.');
  return name;
}
function checkLayerNames(items){
  const names=new Set();
  for(let i=0;i<items.length;i++){
    const name=sculptLayerName(items[i],i).toLowerCase();
    if(names.has(name))throw Error('That sculpt layer name is already in use.');
    names.add(name);
  }
}

function variantLayerName(items,sourceName,label){
  const used=new Set(items.map(item=>item.name.toLowerCase()));
  for(let n=1;;n++){
    const suffix=n===1?' '+label:' '+label+' '+n;
    let prefix='';
    // Match the editor's UTF-16 limit without cutting a surrogate pair.
    for(const letter of sourceName){
      if(prefix.length+letter.length+suffix.length>32)break;
      prefix+=letter;
    }
    const name=prefix.trimEnd()+suffix;
    if(!used.has(name.toLowerCase()))return name;
  }
}

function verifyShapePrecision(state,items,action){
  const original=compose(state),result=compose({...state,items});
  if(result.some((v,i)=>Math.abs(v-original[i])>2e-7*Math.max(1e-20,Math.abs(original[i]))))
    throw Error('Cannot '+action+' these layers without losing precision.');
}

export function compose(state) {
  const result=state.base.slice();
  for(const {opacity,delta} of state.items) {
    if(!opacity) continue;
    for(let i=0;i<result.length;i++)if(delta[i]!==0)result[i]+=delta[i]*opacity;
  }
  if(!result.every(Number.isFinite)) throw Error('Invalid sculpt layer result.');
  return result;
}

// The live surface already matches this stack outside the touched vertices.
export function composeLayerVertices(positions,state,vertices){
  if(positions.length!==state.base.length)throw Error('Sculpt layer topology changed.');
  const values=new Float32Array(vertices.length*3);
  for(let i=0;i<vertices.length;i++){
    const v=3*vertices[i];
    if(!Number.isInteger(v)||v<0||v+2>=positions.length)throw Error('Invalid sculpt layer vertex.');
    for(let k=0;k<3;k++){
      const at=v+k;
      let value=state.base[at];
      for(const {opacity,delta} of state.items){
        if(opacity&&delta[at]!==0)value=Math.fround(value+delta[at]*opacity);
      }
      if(!Number.isFinite(value))throw Error('Invalid sculpt layer result.');
      values[3*i+k]=value;
    }
  }
  for(let i=0;i<vertices.length;i++)for(let k=0;k<3;k++)
    positions[3*vertices[i]+k]=values[3*i+k];
}

// Adaptive refinement can only append vertices while a layer stack is present.
export function remapLayerSplits(state,parents,components,direction){
  if(!(parents instanceof Uint32Array)||!parents.length||parents.length>16||parents.length%2||
     !Number.isInteger(components)||components%3||components>maxComponents||
     !['undo','redo'].includes(direction))
    throw Error('Invalid sculpt layer split history.');
  const shrink=direction==='undo',added=parents.length/2;
  if(!state?.items.length||state.base.length!==components+(shrink?3:-3)*added||
     state.items.some(item=>item.delta.length!==state.base.length))
    throw Error('Sculpt layer topology changed.');
  const first=Math.min(components,state.base.length)/3;
  if(first<3)throw Error('Invalid sculpt layer split history.');
  for(let i=0;i<added;i++){
    const a=parents[i*2],b=parents[i*2+1];
    if(a>=first+i||b>=first+i||a===b)throw Error('Invalid sculpt layer split parents.');
  }
  const resize=before=>{
    if(shrink)return before.slice(0,components);
    const after=new Float32Array(components);after.set(before);
    for(let i=0;i<added;i++){
      const a=parents[i*2]*3,b=parents[i*2+1]*3,v=(first+i)*3;
      for(let k=0;k<3;k++)after[v+k]=(after[a+k]+after[b+k])/2;
    }
    return after;
  };
  return {...state,base:resize(state.base),items:state.items.map(item=>({...item,delta:resize(item.delta)}))};
}

export function changeLayers(state,positions,action,value) {
  if(positions.length>maxComponents) throw Error('Use a mesh with up to 40,000 vertices.');
  const items=state?.items.slice()??[];
  const nameItems=()=>items.forEach((item,i)=>{if(!item.name)items[i]={...item,name:sculptLayerName(item,i)};});
  let active=state?.active??0;
  if(action==='add') {
    if(items.length>=MAX_SCULPT_LAYERS) throw Error('Bake layers before adding more than eight.');
    nameItems();
    active=items.length;
    let n=active+1;
    const names=new Set(items.map(item=>item.name.toLowerCase()));
    while(names.has('layer '+n))n++;
    items.push({name:'Layer '+n,opacity:1,delta:new Float32Array(positions.length)});
  } else if(!items.length) throw Error('Add a sculpt layer first.');
  else if(action==='select' && Number.isInteger(value) && items[value]) active=value;
  else if(action==='remove') {
    if(items[active].locked)throw Error('Unlock this sculpt layer before removing it.');
    nameItems();items.splice(active,1);
    active=Math.max(0,Math.min(items.length-1,active));
  } else if(action==='duplicate'){
    if(items.length>=MAX_SCULPT_LAYERS)throw Error('Bake layers before adding more than eight.');
    nameItems();
    const source=items[active],name=variantLayerName(items,source.name,'copy');
    active=items.length;
    items.push({name,opacity:0,delta:source.delta,hiddenOpacity:source.opacity||source.hiddenOpacity||1});
  } else if(action==='mirrorX'){
    if(items.length>=MAX_SCULPT_LAYERS)throw Error('Bake layers before adding more than eight.');
    if(!(value instanceof Uint32Array)||value.length>240000)
      throw Error('Mirror detail needs a bounded indexed base mesh.');
    const {partner}=buildAdaptiveMirror({positions:state.base,indices:value},{axis:'x'});
    nameItems();
    const source=items[active],delta=new Float32Array(source.delta.length);
    for(let i=0;i<partner.length;i++){
      const j=partner[i]*3,k=i*3;
      delta[j]=-source.delta[k];delta[j+1]=source.delta[k+1];delta[j+2]=source.delta[k+2];
    }
    const name=variantLayerName(items,source.name,'mirror');
    active=items.length;
    items.push({name,opacity:0,delta,hiddenOpacity:source.opacity||source.hiddenOpacity||1});
  } else if(action==='splitMask'){
    if(items.length>=MAX_SCULPT_LAYERS)throw Error('Bake layers before adding more than eight.');
    if(items[active].locked)throw Error('Unlock this sculpt layer before splitting it.');
    if(!(value instanceof Float32Array)||value.length*3!==positions.length||
       !value.every(w=>Number.isFinite(w)&&w>=0&&w<=1))
      throw Error('Paint a valid sculpt mask to split the layer.');
    nameItems();
    const source=items[active],masked=new Float32Array(source.delta.length),rest=new Float32Array(source.delta.length);
    for(let i=0;i<source.delta.length;i++){
      masked[i]=source.delta[i]*value[Math.floor(i/3)];
      rest[i]=source.delta[i]-masked[i];
    }
    if(!masked.some(Boolean)||!rest.some(Boolean))throw Error('Mask part of the layer detail so both parts contain sculpt changes.');
    const name=variantLayerName(items,source.name,'mask');
    items.splice(active,1,{...source,delta:rest},{...source,name,delta:masked});
    active++;
    verifyShapePrecision(state,items,'split');
  } else if(action==='move'){
    const next=active+value;
    if(![-1,1].includes(value)||next<0||next>=items.length)
      throw Error('The layer cannot move farther in the stack.');
    nameItems();
    [items[active],items[next]]=[items[next],items[active]];
    active=next;
    verifyShapePrecision(state,items,'reorder');
  } else if(action==='merge'){
    if(active<1)throw Error('Choose a sculpt layer with a layer below it.');
    if(items[active].locked||items[active-1].locked)throw Error('Unlock both sculpt layers before merging.');
    nameItems();
    const bottom=items[active-1];
    const prefix=compose({...state,items:items.slice(0,active-1)});
    const pair=compose({base:prefix,items:items.slice(active-1,active+1)});
    const delta=pair.map((v,i)=>v-prefix[i]);
    items.splice(active-1,2,{name:bottom.name,opacity:1,delta});active--;
    verifyShapePrecision(state,items,'merge');
  } else if(action==='rename'){
    nameItems();items[active]={...items[active],name:layerName(value)};
    checkLayerNames(items);
  } else if(action==='lock'&&typeof value==='boolean'){
    items[active]={...items[active],locked:value};
  } else if(action==='toggleVisibility'||action==='opacity'&&Number.isFinite(value)&&value>=0&&value<=1){
    const {opacity,hiddenOpacity,...item}=items[active];
    const previous=opacity||hiddenOpacity||1;
    const next=action==='toggleVisibility'?(opacity?0:previous):value;
    items[active]={...item,opacity:next,...(!next?{hiddenOpacity:previous}:{})};
  } else throw Error('Invalid layer action.');
  return {base:state?.base??positions.slice(),items,active};
}

export function recordLayerStroke(state,stroke) {
  const {items,active}=state;
  if(items[active].locked)throw Error('This sculpt layer is locked.');
  const delta=items[active].delta.slice();
  stroke.vertexIndices.forEach((vertex,j)=>{
    for(let k=0;k<3;k++) delta[3*vertex+k]+=stroke.after[3*j+k]-stroke.before[3*j+k];
  });
  const next=items.slice();
  next[active]={...items[active],delta};
  return {...state,items:next};
}

function layerBytes(values){
  return bytesToBase64(new Uint8Array(values.buffer,values.byteOffset,values.byteLength));
}

function encodeLayerDelta(values){
  const words=new Uint32Array(values.buffer,values.byteOffset,values.length);
  let used=0;
  for(const word of words)if(word!==0)used++;
  const chars=bytes=>4*Math.ceil(bytes/3);
  // Include wrapper overhead when choosing the smaller JSON representation.
  if(chars(used*8)+13>=chars(words.byteLength))return layerBytes(values);
  const entries=new Uint32Array(used*2);
  let j=0;
  for(let i=0;i<words.length;i++)if(words[i]!==0){
    entries[j++]=i;entries[j++]=words[i];
  }
  return {sparse:layerBytes(entries)};
}

export function packLayers({active,base,items}) {
  const packed=items.map(({opacity,delta,name,locked,hiddenOpacity})=>({
    opacity,delta:encodeLayerDelta(delta),...(name?{name}:{}),...(locked?{locked:true}:{}),...(hiddenOpacity!==undefined?{hiddenOpacity}:{})
  }));
  return {version:packed.some(item=>typeof item.delta!=='string')?3:2,active,base:layerBytes(base),items:packed};
}

export function restoreLayers(data,positions) {
  const fail=()=>{throw Error('Invalid sculpt layers for this mesh.');};
  if(!data||data.version!==undefined&&data.version!==2&&data.version!==3||!Array.isArray(data.items)||!data.items.length||data.items.length>MAX_SCULPT_LAYERS||
    !Number.isInteger(data.active)||!data.items[data.active]||positions.length>maxComponents)fail();
  function buffer(values,delta=false) {
    let result;
    if(data.version===3&&delta&&values&&typeof values==='object'){
      const encoded=values.sparse;
      if(typeof encoded!=='string'||encoded.length>4*Math.ceil(positions.byteLength/3))fail();
      let bytes;
      try{bytes=base64ToBytes(encoded);}catch{fail();}
      if(bytes.length%8||bytes.length>positions.byteLength)fail();
      result=new Float32Array(positions.length);
      const target=new Uint32Array(result.buffer),entries=new Uint32Array(bytes.buffer);
      let last=-1;
      for(let i=0;i<entries.length;i+=2){
        const slot=entries[i];
        if(slot<=last||slot>=target.length||entries[i+1]===0)fail();
        target[slot]=entries[i+1];last=slot;
      }
    }else if(data.version===2||data.version===3){
      const size=positions.length*Float32Array.BYTES_PER_ELEMENT;
      if(typeof values!=='string'||values.length!==4*Math.ceil(size/3))fail();
      let bytes;
      try{bytes=base64ToBytes(values);}catch{fail();}
      if(bytes.length!==size)fail();
      result=new Float32Array(bytes.buffer);
    }else{
      if(!Array.isArray(values)||values.length!==positions.length||!values.every(Number.isFinite))fail();
      result=new Float32Array(values);
    }
    if(!result.every(Number.isFinite))fail();
    return result;
  }
  const state={base:buffer(data.base),active:data.active,items:data.items.map(item=>{
    if(!Number.isFinite(item?.opacity) || item.opacity<0 || item.opacity>1 ||
      item.locked!==undefined&&typeof item.locked!=='boolean'||
      item.hiddenOpacity!==undefined&&(item.opacity!==0||!Number.isFinite(item.hiddenOpacity)||item.hiddenOpacity<=0||item.hiddenOpacity>1)) fail();
    return {opacity:item.opacity,delta:buffer(item.delta,true),...(item.name!==undefined?{name:layerName(item.name)}:{}),
      ...(item.locked?{locked:true}:{}),...(item.hiddenOpacity!==undefined?{hiddenOpacity:item.hiddenOpacity}:{})};
  })};
  checkLayerNames(state.items);
  if(compose(state).some((v,i)=>Math.abs(v-positions[i])>1e-5*Math.max(1,Math.abs(v)))) fail();
  return state;
}

export function requireBaked(mesh) {
  if(layersFor.has(mesh)) throw Error('Bake sculpt layers before changing topology or rigging.');
}

// Build one portable relative morph target without changing the layer stack.
export function sculptLayerShape(state){
  const layer=state?.items[state.active];
  if(!layer?.delta.some(Boolean))throw Error('The active layer has no sculpt detail to export.');
  const base=compose({...state,items:state.items.filter((_,i)=>i!==state.active)});
  const expected=compose(state),actual=compose({base,items:[layer]});
  if(actual.some((v,i)=>Math.abs(v-expected[i])>2e-7*Math.max(1e-20,Math.abs(expected[i]))))
    throw Error('Cannot export this sculpt shape without losing precision.');
  return {name:sculptLayerName(layer,state.active),base,delta:layer.delta.slice()};
}

// Export full authored deltas from the neutral base. Hidden and locked layers
// remain separate targets; editor opacity is not baked into their shapes.
export function sculptLayerTargetSet(state){
  const base=state?.base;
  if(!(base instanceof Float32Array)||!base.every(Number.isFinite))
    throw Error('Choose a sculpt with valid layer data.');
  const targets=[];
  state.items.forEach((item,i)=>{
    const {delta}=item;
    if(!(delta instanceof Float32Array)||delta.length!==base.length||
       delta.some((v,k)=>!Number.isFinite(Math.fround(base[k]+v))))
      throw Error('A sculpt layer cannot be exported at full strength.');
    if(delta.some(Boolean))targets.push({name:sculptLayerName(item,i),delta:delta.slice()});
  });
  if(!targets.length)throw Error('Sculpt at least one layer before exporting.');
  return {base:base.slice(),targets};
}

// Dense layers stay immutable; keep only touched authored deltas in stroke
// history when that is smaller than retaining both whole-layer snapshots.
function captureSparsePositions(from,to,vertices){
  if(vertices.length*28>=from.byteLength+to.byteLength)return null;
  const before=new Float32Array(vertices.length*3),after=new Float32Array(vertices.length*3);
  for(let i=0;i<vertices.length;i++){
    const at=vertices[i]*3;
    before.set(from.subarray(at,at+3),i*3);
    after.set(to.subarray(at,at+3),i*3);
  }
  return {length:from.length,vertices:Uint32Array.from(vertices),before,after};
}

function applySparsePositions(source,patch,direction,message){
  if(!['undo','redo'].includes(direction))throw Error('Invalid layer history direction.');
  const {length,vertices,before,after}=patch;
  const expected=direction==='undo'?after:before,target=direction==='undo'?before:after;
  if(source?.length!==length)throw Error(message);
  if(!vertices)return target;
  for(let i=0;i<vertices.length;i++)for(let k=0;k<3;k++)
    if(!Object.is(source[vertices[i]*3+k],expected[i*3+k]))throw Error(message);
  const result=source.slice();
  for(let i=0;i<vertices.length;i++)result.set(target.subarray(i*3,i*3+3),vertices[i]*3);
  return result;
}

export function captureLayerDab(before,after,vertices){
  const index=before.active,item=before.items[index];
  const patch=captureSparsePositions(item.delta,after.items[index].delta,vertices);
  return patch&&{...patch,index,name:sculptLayerName(item,index)};
}

export function applyLayerDab(state,patch,direction){
  const {index,name}=patch,item=state?.items[index],message='The sculpt layer no longer matches this stroke.';
  if(!item||sculptLayerName(item,index)!==name)throw Error(message);
  const delta=applySparsePositions(item.delta,patch,direction,message);
  const items=state.items.slice();items[index]={...item,delta};
  return {...state,items,active:index};
}

export function captureLayerBasePatch(before,after){
  if(before.length!==after.length||before.length%3)throw Error('Invalid coarse layer base history.');
  const changed=[];
  for(let i=0;i<before.length;i+=3)
    if([0,1,2].some(k=>!Object.is(before[i+k],after[i+k])))changed.push(i/3);
  return captureSparsePositions(before,after,changed)??{length:before.length,before,after};
}

export function applyLayerBasePatch(base,patch,direction){
  return applySparsePositions(base,patch,direction,'The fine layer base no longer matches this coarse edit.');
}
