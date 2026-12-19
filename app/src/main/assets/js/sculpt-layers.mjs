// Layers stay attached to the original indexed mesh. History shares immutable
// base and untouched layer buffers, copying only the layer that received a dab.
export const layersFor=new WeakMap();
const limit=4;
const maxComponents=3*40000;

export const sculptLayerName=(item,index)=>item?.name??'Layer '+(index+1);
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


export function compose(state) {
  const result=state.base.slice();
  for(const {opacity,delta} of state.items) {
    if(!opacity) continue;
    for(let i=0;i<result.length;i++) result[i]+=delta[i]*opacity;
  }
  if(!result.every(Number.isFinite)) throw Error('Invalid sculpt layer result.');
  return result;
}

export function changeLayers(state,positions,action,value) {
  if(positions.length>maxComponents) throw Error('Use a mesh with up to 40,000 vertices.');
  const items=state?.items.slice()??[];
  const nameItems=()=>items.forEach((item,i)=>{if(!item.name)items[i]={...item,name:sculptLayerName(item,i)};});
  let active=state?.active??0;
  if(action==='add') {
    if(items.length>=limit) throw Error('Bake layers before adding more than four.');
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
  } else if(action==='rename'){
    nameItems();items[active]={...items[active],name:layerName(value)};
    checkLayerNames(items);
  } else if(action==='lock'&&typeof value==='boolean'){
    items[active]={...items[active],locked:value};
  } else if(action==='opacity' && Number.isFinite(value) && value>=0 && value<=1) {
    items[active]={...items[active],opacity:value};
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

export function packLayers({active,base,items}) {
  return {active,base:Array.from(base),items:items.map(({opacity,delta,name,locked})=>({
    opacity,delta:Array.from(delta),...(name?{name}:{}),...(locked?{locked:true}:{})
  }))};
}

export function restoreLayers(data,positions) {
  const fail=()=>{throw Error('Invalid sculpt layers for this mesh.');};
  if(!data || !Array.isArray(data.items) || !data.items.length || data.items.length>limit ||
    !Number.isInteger(data.active) || !data.items[data.active] || positions.length>maxComponents) fail();
  function buffer(values) {
    if(!Array.isArray(values) || values.length!==positions.length || !values.every(Number.isFinite)) fail();
    const result=new Float32Array(values);
    if(!result.every(Number.isFinite)) fail();
    return result;
  }
  const state={base:buffer(data.base),active:data.active,items:data.items.map(item=>{
    if(!Number.isFinite(item?.opacity) || item.opacity<0 || item.opacity>1 ||
      item.locked!==undefined&&typeof item.locked!=='boolean') fail();
    return {opacity:item.opacity,delta:buffer(item.delta),...(item.name!==undefined?{name:layerName(item.name)}:{}),
      ...(item.locked?{locked:true}:{})};
  })};
  checkLayerNames(state.items);
  if(compose(state).some((v,i)=>Math.abs(v-positions[i])>1e-5*Math.max(1,Math.abs(v)))) fail();
  return state;
}

export function requireBaked(mesh) {
  if(layersFor.has(mesh)) throw Error('Bake sculpt layers before changing topology or rigging.');
}
