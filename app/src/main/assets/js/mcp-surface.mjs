// Use the editor's typed graph and renderer. Requests never supply shader
// source, file paths, browser events or URLs.
import {editGraph,node,registry,shader,validateGraph} from './surface-graph.mjs';
import {studio,driftwood,variation} from './surface-presets.mjs';
import {physicalStudio,finishFor} from './surface-physical.mjs';
import {weathered} from './surface-weather.mjs';
import {fieldBinding,geometryMaps} from './surface-fields.mjs';
import {referenceImage} from './surface-library.mjs';
import {SurfaceRenderer} from './surface-renderer.mjs';
import {SampleLight} from './surface-light.mjs';
import {bytesToBase64} from './core.mjs';

const presets={driftwood,...studio,...physicalStudio,weather:weathered};
export function describeSurface(){
  return {presets:Object.keys(presets),nodes:Object.fromEntries(Object.entries(registry)
    .map(([name,{title,output,ports,params}])=>[name,{title,output,ports,params}]))};
}
function json(text,label){
  try{return JSON.parse(text);}
  catch{throw Error('Invalid '+label+' JSON.');}
}
function keys(value,list){
  return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>list.includes(k));
}
function operation(op){
  if(keys(op,['add'])&&keys(op.add,['id','type','params','links','x','y'])){
    const {id,type,params,links,x,y}=op.add;
    if(typeof type!=='string'||(params!==undefined&&!keys(params,Object.keys(registry[type]?.params??{}))))
      throw Error('Check node type and parameters.');
    if(links!==undefined&&!keys(links,Object.keys(registry[type]?.ports??{})))throw Error('Invalid input ports.');
    return {add:node(type,id,x,y,params,links)};
  }
  if(keys(op,['remove'])&&typeof op.remove==='string'&&op.remove)return op;
  if(typeof op?.id==='string'&&(
    (keys(op,['id','param','value'])&&typeof op.param==='string'&&'value' in op)||
    (keys(op,['id','port','from'])&&typeof op.port==='string'&&(op.from===null||typeof op.from==='string'))||
    (keys(op,['id','x','y'])&&'x' in op&&'y' in op)))return op;
  throw Error('Use one add, remove, parameter, connection or position change.');
}

export function surfacePlan({preset,graph,seed,changes},current){
  if(preset&&graph)throw Error('Use either preset or graph.');
  if(preset&&!Object.hasOwn(presets,preset))throw Error('Unknown preset. See sculta_surface_inspect.');
  let g=validateGraph(graph?json(graph,'graph'):preset?presets[preset]():structuredClone(current??driftwood()));
  if(seed!==undefined)g=variation(g,seed);
  if(changes!==undefined){
    const ops=json(changes,'changes');
    if(!Array.isArray(ops)||!ops.length||ops.length>32)throw Error('Use an array of 1–32 changes.');
    for(const [i,op] of ops.entries()){
      try{g=editGraph(g,operation(op));}
      catch(error){throw Error('Edit '+(i+1)+' · '+error.message);}
    }
  }
  if(!Object.keys(g.nodes.find(n=>n.type==='surface').links).length)throw Error('Connect a surface output.');
  return g;
}

function png(canvas,channel){
  return {channel,width:canvas.width,height:canvas.height,mimeType:'image/png',encoding:'base64',
    data:canvas.toDataURL('image/png').split(',')[1]};
}
function snapshot(source,n,channel){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=n;
  const ctx=canvas.getContext('2d');
  if(source instanceof ImageData)ctx.putImageData(source,0,0);
  else ctx.drawImage(source,0,0,n,n);
  return png(canvas,channel);
}

// Detached images are fully evaluated before the single history write.
export async function surfaceGraph(args,{mesh,graph,photo,base,size,composite,signal,check,apply}){
  const channel=args.channel??'lit',n=apply?size:Number(args.size??'128');
  if(channel==='committed'){
    if(['graph','preset','changes','seed','angle','turn'].some(k=>k in args))
      throw Error('Committed reads only the current layer composite.');
    return snapshot(composite,n,channel);
  }
  const g=surfacePlan(args,graph),binding=fieldBinding(mesh);
  const outputs=Object.keys(g.nodes.find(n=>n.type==='surface').links);
  const lit=channel==='lit'||channel==='mesh';
  const targets=lit?outputs:[channel],plans=targets.map(name=>shader(g,name));
  const finish=finishFor(g);
  function verify(){
    check();
    if(!binding.valid())throw Error('The mesh changed during rendering.');
  }
  const input=plans.some(p=>p.image)?await referenceImage(base,photo):null;
  verify();
  const maps=new Map(),renderer=new SurfaceRenderer();
  try{
    if(plans.some(p=>p.fields)){
      const res=Math.min(size,256);
      const fields=await geometryMaps(mesh,res,signal,verify);
      verify();
      renderer.setFields(fields,res);
    }
    for(const name of targets){
      const pixels=await renderer.render(g,name,n,{image:input?.image,signal,progress:verify});
      verify();
      maps.set(name,pixels);
    }
  }finally{renderer.dispose();}
  verify();
  if(apply){
    apply(g,maps,input?.png,finish);
    return {outputs,graph:g,size};
  }
  const images=Object.fromEntries([...maps].map(([key,pixels])=>[key,new ImageData(pixels,n)]));
  if(!lit)return {...snapshot(images[channel],n,channel),graph:g};
  const sample=new SampleLight(n);
  try{
    sample.set(images,finish);
    if(channel==='mesh')sample.subject(mesh,args.turn);
    sample.render(args.angle??35);
    return {...png(sample.canvas,channel),graph:g};
  }finally{sample.dispose();}
}

export async function surfaceZip(mesh,args,signal,check,root,paintings){
  const {studioPackage,studioParts}=await import('./surface-roblox.mjs');
  check();
  // Reserve space for base64 and the MCP envelope on polling transports.
  const multi=args.scope==='painted',limit=Number(args.limit??512),budget=3*1024*1024;
  const {bytes,info}=multi?await studioParts(root,paintings,limit,signal,budget):
    await studioPackage(mesh,limit,signal,budget);
  check();
  return {mimeType:'application/zip',encoding:'base64',filename:multi?'Sculta-Parts.zip':'Sculta-Studio.zip',data:bytesToBase64(bytes),info};
}

export function layerEdit({action,channel,index,...params}){
  const style=['name','visible','opacity','blend','generator','cutoff','invert','scale','seed',
    'brightness','contrast','saturation'];
  const marking=['paint','mask-hide','mask-show'].includes(action);
  const allowed=marking?['u','v','radius',...(action==='paint'?['color']:[])]:action==='style'?style:[];
  if(!keys(params,allowed))throw Error('Unexpected options for '+action+'.');
  if(marking&&allowed.some(k=>!Object.hasOwn(params,k)))throw Error(action+' requires '+allowed.join(', ')+'.');
  if(action==='style'&&!Object.keys(params).length)throw Error('Provide style properties.');
  const patch={},assign={};
  if(action==='style')for(const [k,v] of Object.entries(params)){
    if(['visible','opacity','blend'].includes(k))assign[k]=v;
    else patch[k]=v;
  }
  return {action,channel,index,patch,assign,marking};
}
