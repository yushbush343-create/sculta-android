// Data-only node groups over the existing Motion & Effects recipe. Numeric
// ports cannot carry PCM bytes, paths, URLs, shaders or executable callbacks.
// SFX exclusively edits parameters of an already user-imported WAV track.
import {groups,trackFields,recipe} from './effects-core.mjs';
import {validateJsonData,assertStableId} from './gap1519-contract.mjs';
const VFX=Object.freeze(Object.fromEntries(Object.entries(Object.assign({},...Object.entries(groups).filter(([name])=>/^(Particles|Light|Grade)/.test(name)).map(([,spec])=>spec))).filter(([key,spec])=>typeof spec[0]==='number'&&key!=='spreadScale')));
const SFX=Object.freeze(Object.fromEntries(Object.entries(trackFields).filter(([,spec])=>typeof spec[0]==='number')));
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const id=x=>typeof x==='string'&&/^[a-z][a-z0-9_-]{0,23}$/i.test(x);
const finite=n=>Number.isFinite(n)&&Math.abs(n)<=1e5;
function bad(message='Invalid effect node group.'){throw Error(message);}
function specFor(kind){if(kind==='vfx')return VFX;if(kind==='sfx')return SFX;bad('Unknown effect node domain.');}
function checkValue(spec,value){if(!Number.isFinite(value)||value<spec[1]||value>spec[2]||spec[3]===1&&!Number.isInteger(value))bad('Invalid effect control output bounds.');return value;}
function refs(n){return n.op==='add'||n.op==='multiply'||n.op==='min'||n.op==='max'?[n.a,n.b]:n.op==='clamp'||n.op==='round'?[n.input]:[];}
function validateMember(n,spec){
 if(!id(n?.id))bad();
 switch(n.op){
   case 'input':if(!fields(n,['id','op','field'])||!Object.hasOwn(spec,n.field))bad('Unsupported typed effect input.');break;
   case 'constant':if(!fields(n,['id','op','value'])||!finite(n.value))bad();break;
   case 'add':case 'multiply':case 'min':case 'max':if(!fields(n,['id','op','a','b'])||!id(n.a)||!id(n.b))bad();break;
   case 'round':if(!fields(n,['id','op','input'])||!id(n.input))bad();break;
   case 'clamp':if(!fields(n,['id','op','input','min','max'])||!id(n.input)||!finite(n.min)||!finite(n.max)||n.min>n.max)bad();break;
   default:bad('Unsupported effect node operation.');
 }
}
export function validateEffectsGroup(input){
 const g=validateJsonData(input,{maxBytes:16384,maxDepth:8,maxNodes:512});
 const kind=g?.type==='vfx-group'?'vfx':g?.type==='sfx-group'?'sfx':null,spec=specFor(kind);
 if(!fields(g,['type','title','members','outputs'])||typeof g.title!=='string'||!g.title.trim()||g.title.trim()!==g.title||g.title.length>64||/[\x00-\x1f\x7f]/.test(g.title)||!Array.isArray(g.members)||!g.members.length||g.members.length>16||!g.outputs||Array.isArray(g.outputs)||typeof g.outputs!=='object'||!Object.keys(g.outputs).length||Object.keys(g.outputs).length>8)bad();
 const rows=new Map();for(const n of g.members){validateMember(n,spec);if(rows.has(n.id))bad('Duplicate effect node.');rows.set(n.id,n);}
 for(const [field,key] of Object.entries(g.outputs))if(!Object.hasOwn(spec,field)||!id(key))bad('Unknown typed effect output.');
 const active=new Set(),done=new Set();
 function visit(key){if(active.has(key))bad('Cycle in effect node group.');if(done.has(key))return;const n=rows.get(key);if(!n)bad('Missing effect node.');active.add(key);refs(n).forEach(visit);active.delete(key);done.add(key);}
 Object.values(g.outputs).forEach(visit);if(done.size!==rows.size)bad('Unused effect node.');
 return g;
}
export function controlsFor(input,trackIndex){
 const r=recipe(input),pick=(spec,obj)=>Object.fromEntries(Object.keys(spec).map(k=>[k,obj[k]]));
 if(!Number.isSafeInteger(trackIndex)||trackIndex<0||trackIndex>7)bad('Invalid WAV track index.');
 return {vfx:pick(VFX,r),sfx:r.tracks[trackIndex]?pick(SFX,r.tracks[trackIndex]):null};
}
export function validateEffectsContext(input){
 const s=validateJsonData(input,{maxBytes:8192,maxDepth:6,maxNodes:256});
 if(!fields(s,['root','target','revision','track','controls']))bad('Invalid effects context.');
 assertStableId(s.root);assertStableId(s.target);
 if(!Number.isSafeInteger(s.revision)||s.revision<0||!Number.isSafeInteger(s.track)||s.track<0||s.track>7||!fields(s.controls,['vfx','sfx']))bad('Invalid effects revision or track.');
 for(const kind of ['vfx','sfx']){
  if(kind==='sfx'&&s.controls.sfx===null)continue;
  const spec=specFor(kind),c=s.controls[kind];if(!fields(c,Object.keys(spec)))bad('Invalid effect input ports.');
  for(const [k,v] of Object.entries(c))checkValue(spec[k],v);
 }
 return s;
}
export function evaluateEffectsGroup(input,controls){
 const g=validateEffectsGroup(input),kind=g.type==='vfx-group'?'vfx':'sfx',spec=specFor(kind),values=controls?.[kind];
 if(!fields(values,Object.keys(spec)))bad(kind==='sfx'?'Choose an existing WAV track first.':'Effect controls required.');
 const rows=new Map(g.members.map(m=>[m.id,m])),memo=new Map();
 function evaluate(key){if(memo.has(key))return memo.get(key);const n=rows.get(key);let x;
  switch(n.op){
   case 'input':x=checkValue(spec[n.field],values[n.field]);break;
   case 'constant':x=n.value;break;
   case 'add':x=evaluate(n.a)+evaluate(n.b);break;
   case 'multiply':x=evaluate(n.a)*evaluate(n.b);break;
   case 'min':x=Math.min(evaluate(n.a),evaluate(n.b));break;
   case 'max':x=Math.max(evaluate(n.a),evaluate(n.b));break;
   case 'round':x=Math.round(evaluate(n.input));break;
   case 'clamp':x=Math.min(n.max,Math.max(n.min,evaluate(n.input)));break;
  }
  if(!finite(x))bad('Effect node intermediate bounds exceeded.');memo.set(key,x);return x;
 }
 return Object.fromEntries(Object.entries(g.outputs).map(([field,key])=>[field,checkValue(spec[field],evaluate(key))]));
}
export function applyEffectControls(input,kind,trackIndex,changes){
 const r=recipe(input),spec=specFor(kind),safe=validateJsonData(changes,{maxBytes:2048,maxDepth:2,maxNodes:32});
 if(!safe||typeof safe!=='object'||Array.isArray(safe)||!Object.keys(safe).length||Object.keys(safe).some(k=>!Object.hasOwn(spec,k)))bad('Unknown effect control field.');
 for(const [k,v] of Object.entries(safe))checkValue(spec[k],v);
 if(kind==='vfx')return recipe({...r,...safe});
 if(!Number.isSafeInteger(trackIndex)||trackIndex<0||trackIndex>=r.tracks.length)bad('Choose an existing WAV track first.');
 r.tracks[trackIndex]={...r.tracks[trackIndex],...safe};return recipe(r);
}
