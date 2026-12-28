// Procedural geometry graph runtime. JSON is untrusted; only registered node
// functions execute. Geometry payloads are independent of Three.js and UI state.
// cacheEntries must cover a full graph: evicting an early node forces every node after it to run again.
export const GRAPH_LIMITS=Object.freeze({nodes:1024,edges:4096,fanOut:1024,text:1<<20,depth:32,subgraphs:32,moduleDepth:8,expandedNodes:2048,cacheEntries:1024,cacheBytes:32<<20,maxBytes:64<<20,maxVertices:500000,maxTriangles:1000000,maxParts:4096});
const budgetKeys=['maxBytes','maxVertices','maxTriangles','maxParts'];
const profiles={
 draft:{maxBytes:12<<20,maxVertices:75000,maxTriangles:50000,maxParts:512},
 preview:{maxBytes:32<<20,maxVertices:200000,maxTriangles:150000,maxParts:2048},
 high:{maxBytes:48<<20,maxVertices:350000,maxTriangles:350000,maxParts:4096},
 final:Object.fromEntries(budgetKeys.map(k=>[k,GRAPH_LIMITS[k]]))
};
export const QUALITY_PROFILES=Object.freeze(Object.fromEntries(Object.entries({...profiles,balanced:profiles.preview}).map(([k,v])=>[k,Object.freeze(v)])));
const TYPES=new Set(['geometry','mesh','curve','points','instances','scalar','float','boolean','bool','vector','color','material','field','seed','collection','heightfield']);
const own=(o,k)=>Object.hasOwn(o,k);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const foliageSpecies=new Set(['oak','pine','willow','dead','grass','fern','flower','shrub','cactus']);
const foliageSeasons=new Set(['spring','summer','autumn','winter']);
const forbidden=new Set(['__proto__','constructor','prototype']);
const validId=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(id)&&!forbidden.has(id);
const finite=Number.isFinite;
const uintSeed=v=>Number.isInteger(v)&&v>=0&&v<=2147483647;
const kind=v=>({float:'scalar',bool:'boolean'}[v]??v);
export class GraphError extends Error{
 constructor(message,{nodeId=null,code='invalid-graph'}={}){super(message);this.name='GraphError';this.diagnostics=[{nodeId,code,message}];}
}
function fail(message,nodeId=null,code='invalid-graph'){throw new GraphError(message,{nodeId,code});}
function json(value,depth=0,context={active:new Set(),units:0}){
 if(depth>GRAPH_LIMITS.depth)fail('Graph parameter nesting exceeds budget.');
 // Conservative early bound (JSON escaping may increase the final size).
 context.units+=typeof value==='string'?value.length+2:8;
 if(context.units>GRAPH_LIMITS.text)fail('Graph parameter data exceeds budget.');
 if(value===null||typeof value==='boolean'||typeof value==='string'||finite(value))return value;
 if(!Array.isArray(value)&&!plain(value))fail('Parameters must be finite JSON data.');
 if(context.active.has(value))fail('Cyclic graph parameter data.');
 context.active.add(value);
 let copy;
 if(Array.isArray(value)){
  if(value.length>GRAPH_LIMITS.text)fail('Parameter array exceeds budget.');
  copy=value.map(v=>json(v,depth+1,context));
 }else{
  const entries=Object.keys(value).sort().map(k=>{if(forbidden.has(k))fail('Unsafe parameter key.');context.units+=k.length+2;return [k,json(value[k],depth+1,context)];});
  copy=Object.fromEntries(entries);
 }
 context.active.delete(value);return copy;
}

function getDef(registry,type){
 const d=registry instanceof Map?registry.get(type):registry&&own(registry,type)?registry[type]:undefined;
 if(!d||typeof d.run!=='function'||!plain(d.inputs)||!plain(d.outputs))fail('Unknown node type: '+type,null,'unknown-type');
 return d;
}
function portSpec(p){const s=typeof p==='string'?{type:p}:p;if(!s||!TYPES.has(s.type))fail('Unsupported port type.');return s;}
function portType(s){return kind(portSpec(s).type);}
function compatible(a,b){return a===b||(a==='seed'&&b==='scalar')||(a==='mesh'&&b==='geometry');}
function boundedString(v){return typeof v==='string'&&v.length<=GRAPH_LIMITS.text;}
function isArray(v){return Array.isArray(v)||(ArrayBuffer.isView(v)&&!(v instanceof DataView));}
function vec(v,len){return isArray(v)&&v.length===len&&Array.from(v).every(finite);}
function scalar(v){return typeof v==='number'&&finite(v);}
function checkMesh(p,nodeId,budget){
 const pos=p?.positions,ix=p?.indices;
 if(!(pos instanceof Float32Array)||pos.length%3||!pos.every(finite))fail('Geometry requires finite Float32 XYZ positions.',nodeId,'invalid-output');
 if(!(ix instanceof Uint32Array)||ix.length%3||!ix.every(i=>i<pos.length/3))fail('Geometry has invalid triangle index.',nodeId,'invalid-output');
 if(pos.length/3>budget.maxVertices||ix.length/3>budget.maxTriangles)fail('Geometry exceeds vertex/triangle budget.',nodeId,'budget');
 if(p.uv!==undefined&&(!(p.uv instanceof Float32Array)||p.uv.length!==pos.length/3*2||!p.uv.every(finite)))fail('Geometry has invalid UVs.',nodeId,'invalid-output');
 if(p.normals!==undefined&&(!(p.normals instanceof Float32Array)||p.normals.length!==pos.length||!p.normals.every(finite)))fail('Geometry has invalid normals.',nodeId,'invalid-output');
 if(p.color!==undefined&&(!vec(p.color,3)||Array.from(p.color).some(x=>x<0||x>1)))fail('Geometry has invalid color.',nodeId,'invalid-output');
 if(p.colors!==undefined&&(!(p.colors instanceof Float32Array)||p.colors.length!==pos.length||!p.colors.every(x=>finite(x)&&x>=0&&x<=1)))fail('Geometry has invalid vertex colors.',nodeId,'invalid-output');
 if(p.material!==undefined&&!boundedString(p.material))fail('Geometry has invalid material.',nodeId,'invalid-output');
 // Topology is indexed. Independent UV seams may intentionally duplicate
 // positions, but each face must reference a unique, non-collinear triple.
 const seen=new Set();
 for(let i=0;i<ix.length;i+=3){
  const a=ix[i],b=ix[i+1],c=ix[i+2];
  if(a===b||b===c||a===c)fail('Geometry has degenerate face.',nodeId,'invalid-output');
  const lo=Math.min(a,b,c),hi=Math.max(a,b,c),mid=a+b+c-lo-hi;
  const key=lo+':'+mid+':'+hi;
  if(seen.has(key))fail('Geometry has duplicate indexed face.',nodeId,'invalid-output');seen.add(key);
  const u0=pos[b*3]-pos[a*3],u1=pos[b*3+1]-pos[a*3+1],u2=pos[b*3+2]-pos[a*3+2];
  const v0=pos[c*3]-pos[a*3],v1=pos[c*3+1]-pos[a*3+1],v2=pos[c*3+2]-pos[a*3+2];
  if(u1*v2-u2*v1===0&&u2*v0-u0*v2===0&&u0*v1-u1*v0===0)fail('Geometry has degenerate zero-area face.',nodeId,'invalid-output');
 }
 return [pos.length/3,ix.length/3];
}
export function validateFoliageInstances(v,budget=GRAPH_LIMITS,nodeId=null){
 if(!plain(v)||!Array.isArray(v.groups)||v.groups.length>Math.min(256,budget.maxParts)||!Number.isInteger(v.placed)||v.placed<0||v.placed>20000||typeof v.season!=='string'||v.season.length>32||!Number.isInteger(v.lod)||v.lod<0||v.lod>2||!Number.isInteger(v.variants)||v.variants<1||v.variants>8)fail('Invalid foliage instance packet.',nodeId,'invalid-output');
 let prototypeVertices=0,prototypeTriangles=0,drawVertices=0,drawTriangles=0,matrices=0;
 const keys=new Set();
 for(const g of v.groups){
  if(!plain(g)||typeof g.key!=='string'||g.key.length>120||keys.has(g.key)||!plain(g.prototype))fail('Invalid foliage instance group.',nodeId,'invalid-output');
  keys.add(g.key);
  if(g.recipe!==undefined){const r=g.recipe;
   if(!plain(r)||!foliageSpecies.has(r.species)||!foliageSeasons.has(r.season)||r.season!==v.season||!Number.isInteger(r.seed)||r.seed<0||r.seed>0xffffffff||![6,9].includes(r.branches)||![2,3].includes(r.depth))fail('Invalid foliage prototype recipe.',nodeId,'invalid-output');
  }
  const [nv,nt]=checkMesh(g.prototype,nodeId,budget);
  if(nv<3||nt<1||!(g.prototype.uv instanceof Float32Array))fail('Invalid foliage prototype.',nodeId,'invalid-output');
  const m=g.matrices;
  if(!(m instanceof Float32Array)||m.length%16||!m.every(finite))fail('Invalid foliage instance matrix buffer.',nodeId,'invalid-output');
  for(let i=0;i<m.length;i+=16){
   // Explicit foliage packet format: uniformly scaled yaw + translation only.
   const [a,z,b,w,c,d,e,f,h,j,k,l,x,y,t,one]=m.subarray(i,i+16);
   if(z!==0||w!==0||c!==0||e!==0||f!==0||j!==0||l!==0||one!==1||d<=0||d>5||Math.abs(a-k)>1e-5||Math.abs(b+h)>1e-5||Math.abs(Math.hypot(a,b)-d)>1e-4)fail('Invalid foliage instance matrix transform.',nodeId,'invalid-output');
  }
  const count=m.length/16;matrices+=count;prototypeVertices+=nv;prototypeTriangles+=nt;drawVertices+=nv*count;drawTriangles+=nt*count;
  if(prototypeVertices>250000||prototypeTriangles>250000||matrices>60000||drawVertices>budget.maxVertices||drawTriangles>budget.maxTriangles)fail('Foliage instance draw budget exceeded.',nodeId,'budget');
 }
 if((v.placed===0)!==(matrices===0)||matrices<v.placed)fail('Inconsistent foliage instance placement count.',nodeId,'invalid-output');
 return {drawVertices,drawTriangles,matrices};
}
function checkValue(type,v,nodeId,budget=GRAPH_LIMITS){
 type=kind(type);
 let ok=true;
 switch(type){
 case 'seed':ok=uintSeed(v);break;
 case 'scalar':ok=scalar(v);break;
 case 'vector':ok=vec(v,3);break;
 case 'boolean':ok=typeof v==='boolean';break;
 case 'color':ok=vec(v,3)&&Array.from(v).every(x=>x>=0&&x<=1);break;
 case 'material':ok=boundedString(v);break;
 case 'geometry':case 'mesh':{
   if(!plain(v)||!Array.isArray(v.parts)||v.parts.length>budget.maxParts)fail('Geometry exceeds part budget or has invalid parts.',nodeId,'invalid-output');
   let nv=0,nt=0;for(const p of v.parts){const [a,b]=checkMesh(p,nodeId,budget);nv+=a;nt+=b;}
   if(nv>budget.maxVertices||nt>budget.maxTriangles)fail('Geometry exceeds vertex/triangle budget.',nodeId,'budget');
   break;
 }
 case 'field':ok=plain(v)&&typeof v.sample==='function'&&TYPES.has(v.type)&&kind(v.type)!=='field';break;
 case 'heightfield':{
   const width=v?.width,height=v?.height??width,heights=v?.heights;
   ok=plain(v)&&Number.isInteger(width)&&width>=2&&Number.isInteger(height)&&height>=2&&isArray(heights)&&heights.length===width*height&&heights.every(finite)&&width*height<=budget.maxVertices;break;
 }
 case 'curve':ok=Array.isArray(v)&&v.length>=2&&v.length<=budget.maxVertices&&v.every(x=>vec(x,3));break;
 case 'points':ok=(v instanceof Float32Array&&v.length%3===0&&v.length/3<=budget.maxVertices&&v.every(finite))||
  (Array.isArray(v)&&v.length<=budget.maxVertices&&v.every(x=>vec(x,3)||(plain(x)&&[x.x,x.y,x.z].every(finite)&&(!own(x,'scale')||finite(x.scale))&&(!own(x,'rotation')||finite(x.rotation))&&(!own(x,'radius')||finite(x.radius)))));break;
 case 'instances':{
  if(plain(v)&&Array.isArray(v.groups)){validateFoliageInstances(v,budget,nodeId);break;}
  ok=plain(v)&&plain(v.source)&&v.points instanceof Float32Array;
  if(ok){
   checkValue('geometry',v.source,nodeId,budget);checkValue('points',v.points,nodeId,budget);
   const count=v.points.length/3,nv=v.source.parts.reduce((n,p)=>n+p.positions.length/3,0),nt=v.source.parts.reduce((n,p)=>n+p.indices.length/3,0);
   if(nv*count>budget.maxVertices||nt*count>budget.maxTriangles)fail('Instance draw budget exceeded.',nodeId,'budget');
  }
  break;
 }
 case 'collection':ok=Array.isArray(v)||plain(v);break;
 default:ok=false;
 }
 if(!ok)fail('Invalid '+type+' value.',nodeId,'type-mismatch');
}
function graphInfo(graph,registry,{allowIncomplete=false,internal=false}={}){
 if(typeof graph==='string'){if(graph.length>GRAPH_LIMITS.text)fail('Graph text exceeds budget.');try{graph=JSON.parse(graph);}catch{fail('Graph is not valid JSON.');}}
 if(!plain(graph)||graph.version!==1)fail('Unsupported graph version.');
 if(!uintSeed(graph.seed))fail('Graph seed must be an integer 0–2147483647.');
 if(!Array.isArray(graph.nodes)||graph.nodes.length>GRAPH_LIMITS.nodes||!Array.isArray(graph.edges)||graph.edges.length>GRAPH_LIMITS.edges)fail('Graph node or edge count exceeds budget.');
 const modules=internal?null:moduleInfo(graph,registry);
 if(modules)registry=modules.registry;
 const nodes=[],byId=new Map(),deps=new Map(),users=new Map(),incoming=new Map();
 for(const raw of graph.nodes){
   if(!plain(raw)||!validId(raw.id)||!validId(raw.type)||byId.has(raw.id))fail('Invalid or duplicate node ID.',raw?.id);
   if(!finite(raw.x??0)||!finite(raw.y??0)||Math.abs(raw.x??0)>1e7||Math.abs(raw.y??0)>1e7||!plain(raw.params??{}))fail('Invalid node layout or parameters.',raw.id);
   const def=getDef(registry,raw.type);for(const ports of [def.inputs,def.outputs])for(const [name,spec] of Object.entries(ports)){if(!validId(name))fail('Invalid socket name.',raw.id);portSpec(spec);}
   const node={id:raw.id,type:raw.type,x:raw.x??0,y:raw.y??0,params:json(raw.params??{})};
   nodes.push(node);byId.set(node.id,{node,def});deps.set(node.id,new Set());users.set(node.id,new Set());incoming.set(node.id,new Map());
 }
 const endpoint=(e,output)=>{
   if(!Array.isArray(e)||e.length!==2||!e.every(validId)||!byId.has(e[0]))fail('Missing node or malformed socket endpoint.',e?.[0]);
   const ports=byId.get(e[0]).def[output?'outputs':'inputs'];if(!own(ports,e[1]))fail('Unknown socket '+e[1]+'.',e[0]);
   return portType(ports[e[1]]);
 };
 const edges=[],fan=new Map();
 for(const edge of graph.edges){
   if(!plain(edge))fail('Malformed link.');
   const a=endpoint(edge.from,true),b=endpoint(edge.to,false),[src,out]=edge.from,[dst,into]=edge.to;
   if(!compatible(a,b))fail('Socket type mismatch: '+a+' cannot feed '+b+'.',dst,'type-mismatch');
   if(incoming.get(dst).has(into))fail('Input already connected: '+into+'.',dst,'multiple-links');
   fan.set(src,(fan.get(src)??0)+1);if(fan.get(src)>GRAPH_LIMITS.fanOut)fail('A node feeds at most '+GRAPH_LIMITS.fanOut+' inputs.',src,'fan-out');
   edges.push({from:[src,out],to:[dst,into]});incoming.get(dst).set(into,[src,out]);deps.get(dst).add(src);users.get(src).add(dst);
 }
 if(graph.output==null){if(!allowIncomplete)fail('Graph requires an output.');}else endpoint(graph.output,true);
 // Validate every connected component, including nodes not contributing to output.
 const pending=new Map([...deps].map(([id,set])=>[id,set.size]));
 const ordered=[...pending.keys()].filter(id=>!pending.get(id));
 for(let i=0;i<ordered.length;i++)for(const id of users.get(ordered[i]))if(pending.set(id,pending.get(id)-1).get(id)===0)ordered.push(id);
 if(ordered.length!==nodes.length)fail('Graph cycle detected.',[...pending].find(([,v])=>v>0)?.[0],'cycle');
 const exposed=graph.exposed===undefined?null:normalizeExposed(graph.exposed,null,byId,incoming);
 if(exposed)for(const p of Object.values(exposed)){
   const node=byId.get(p.nodeId).node;
   if(!own(node.params,p.param))node.params[p.param]=json(p.default);
 }
 for(const {node,def} of byId.values())for(const [name,raw] of Object.entries(def.inputs)){
   const spec=portSpec(raw);if(incoming.get(node.id).has(name))continue;
   if(own(node.params,name)){checkValue(spec.type,node.params[name],node.id);continue;}
   if(own(spec,'default')){checkValue(spec.type,spec.default,node.id);continue;}
   if(!allowIncomplete&&!spec.optional)fail('Required input '+name+' is not connected.',node.id,'missing-input');
 }
 const normalized={version:1,seed:graph.seed,nodes,edges,output:graph.output==null?null:[...graph.output]};
 if(modules)normalized.subgraphs=modules.subgraphs;
 if(exposed)normalized.exposed=exposed;
 if(JSON.stringify(normalized).length>GRAPH_LIMITS.text)fail('Graph text exceeds budget.');
 return {normalized,byId,incoming,deps,ordered};
}
export function normalizeGraph(graph,registry,options){return graphInfo(graph,registry,options).normalized;}
export function seededRandom(seed){
 let state=seed>>>0;
 return ()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
}
function nodeSeed(seed,id){let h=seed^0x811c9dc5;for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),16777619);return h&0x7fffffff;}
export function sampleField(field,context){
 checkValue('field',field,null);const value=field.sample(context);checkValue(field.type,value,null);return value;
}
function clone(v){
 if(ArrayBuffer.isView(v))return v.slice();
 if(Array.isArray(v))return v.map(clone);
 if(plain(v))return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clone(x)]));
 return v;
}
// Count typed-array storage and bounded JSON-like metadata. Runtime-only field
// closures are never serialized and never cached (nor are dependent nodes).
function sizeOf(v,active=new Set(),depth=0){
 if(depth>GRAPH_LIMITS.depth)fail('Runtime output nesting exceeds budget.');
 if(ArrayBuffer.isView(v))return v.byteLength;
 if(v===null||v===undefined)return 4;
 if(typeof v==='string')return v.length*2+16;
 if(typeof v==='number'){if(!finite(v))fail('Non-finite runtime metadata.');return 8;}
 if(typeof v==='boolean')return 8;
 if(typeof v==='function')return 64;
 if(!plain(v)&&!Array.isArray(v))fail('Unexpected runtime value.');
 if(active.has(v))fail('Cyclic runtime value.');
 active.add(v);let sum=32;
 for(const [k,x] of Object.entries(v))sum+=k.length*2+sizeOf(x,active,depth+1);
 active.delete(v);return sum;
}
function positiveLimit(v,max,label){if(v===undefined)return max;if(!Number.isSafeInteger(v)||v<1||v>max)fail('Invalid '+label+' budget.');return v;}
function getBudget(input={},quality='final'){
 if(!own(QUALITY_PROFILES,quality))fail('Unknown procedural quality profile.');
 const caps=QUALITY_PROFILES[quality];
 if(!plain(input)||Object.keys(input).some(k=>!budgetKeys.includes(k)))fail('Unknown procedural budget field.');
 return Object.freeze(Object.fromEntries(budgetKeys.map(k=>[k,positiveLimit(input[k],caps[k],quality+' '+k)])));
}
function abort(signal){if(signal?.aborted){const error=new Error('Procedural evaluation aborted.');error.name='AbortError';throw error;}}
export function createEvaluator(registry,{maxCacheBytes=GRAPH_LIMITS.cacheBytes,maxCacheEntries=GRAPH_LIMITS.cacheEntries}={}){
 maxCacheBytes=positiveLimit(maxCacheBytes,GRAPH_LIMITS.cacheBytes,'cache bytes');maxCacheEntries=positiveLimit(maxCacheEntries,GRAPH_LIMITS.cacheEntries,'cache entries');
 const cache=new Map();let hits=0,misses=0,serial=0,bytes=0,generation=0;
 const clear=()=>{generation++;cache.clear();bytes=0;hits=misses=0;};
 function* evaluateSteps(graph,{signal,onProgress,seed,budget:requested,quality='final',asyncMode=false,_ledger}={}){
   abort(signal);const budget=getBudget(requested,quality),epoch=generation,ledger=_ledger??{bytes:0};const {normalized,byId,incoming,deps,ordered}=graphInfo(graph,registry);
   const graphSeed=seed??normalized.seed;if(!uintSeed(graphSeed))fail('Invalid evaluation seed.');
   const reached=new Set(),stack=[normalized.output[0]];
   while(stack.length){const id=stack.pop();if(reached.has(id))continue;reached.add(id);stack.push(...deps.get(id));}
   const working=new Map(),staged=new Map();let completed=0,newHits=0,newMisses=0;
   // Commit new cache entries and LRU touches only on successful completion.
   for(const id of ordered){
     if(!reached.has(id))continue;abort(signal);
     const {node,def}=byId.get(id),links=incoming.get(id),inputs={};let cacheable=def.cache!==false;
     const revisions=[];
     for(const [name,wire] of [...links].sort(([a],[b])=>a.localeCompare(b))){
       const source=working.get(wire[0]);cacheable&&=source.cacheable;revisions.push([name,wire[0],wire[1],source.token]);
     }
     cacheable&&=Object.values(def.outputs).every(s=>portType(s)!=='field');
     const key=JSON.stringify([node.type,node.params,graphSeed,revisions,budget,quality,def.signature??null]),prev=cache.get(id);
     let entry;
     if(cacheable&&prev?.key===key){entry=prev;newHits++;}
     else{
       newMisses++;
       for(const [name,raw] of Object.entries(def.inputs)){
         const spec=portSpec(raw),wire=links.get(name);
         if(wire)inputs[name]=clone(working.get(wire[0]).value[wire[1]]);
         else if(own(node.params,name))inputs[name]=clone(node.params[name]);
         else if(own(spec,'default'))inputs[name]=clone(spec.default);
       }
       let result;
       try{result=yield def.run({params:clone(node.params),inputs,seed:nodeSeed(graphSeed,id),graphSeed,signal,budget,nodeId:id,asyncMode,quality,_ledger:ledger});}
       catch(error){if(signal?.aborted)abort(signal);if(error instanceof GraphError)throw error;fail('Node '+id+': '+String(error?.message??error),id,'node-failed');}
       abort(signal);if(!plain(result))fail('Node must return named output values.',id,'invalid-output');
       for(const [name,spec] of Object.entries(def.outputs)){if(!own(result,name))fail('Node did not produce '+name+'.',id,'invalid-output');checkValue(portType(spec),result[name],id,budget);}
       if(Object.keys(result).some(k=>!own(def.outputs,k)))fail('Node returned an unknown output.',id,'invalid-output');
       const size=sizeOf(result);entry={key,token:++serial,value:clone(result),size,cacheable};
     }
     ledger.bytes+=entry.size;if(ledger.bytes>budget.maxBytes)fail('Evaluation exceeds cumulative '+quality+' output memory budget; reduce graph detail or choose a higher generation budget.',id,'budget');
     working.set(id,entry);if(cacheable&&entry.size<=maxCacheBytes)staged.set(id,entry);
     onProgress?.({completed:++completed,total:reached.size,nodeId:id,fraction:completed/reached.size});abort(signal);
   }
   const result=clone(working.get(normalized.output[0]).value[normalized.output[1]]);
   if(epoch!==generation)return result;
   for(const [id,entry] of staged){const old=cache.get(id);if(old){bytes-=old.size;cache.delete(id);}cache.set(id,entry);bytes+=entry.size;}
   while(cache.size>maxCacheEntries||bytes>maxCacheBytes){const [id,entry]=cache.entries().next().value;cache.delete(id);bytes-=entry.size;}
   hits+=newHits;misses+=newMisses;
   return result;
 }
 function evaluate(graph,options){
   const steps=evaluateSteps(graph,options);let next=steps.next();
   while(!next.done){
     if(next.value&&typeof next.value.then==='function'){
       Promise.resolve(next.value).catch(()=>{});steps.return();
       fail('Async node requires evaluateGraphAsync or evaluator.evaluateAsync.');
     }
     next=steps.next(next.value);
   }
   return next.value;
 }
 async function evaluateAsync(graph,options={}){
   const steps=evaluateSteps(graph,{...options,asyncMode:true});let next=steps.next(),count=0;
   while(!next.done){
     let value;try{value=await next.value;}catch(error){next=steps.throw(error);continue;}
     // Yield to the event loop periodically, not only to microtasks, so
     // cancellation and progress UI can be serviced between nodes.
     if(++count%4===0)await new Promise(resolve=>setTimeout(resolve,0));
     next=steps.next(value);
   }
   return next.value;
 }
 return {evaluate,evaluateAsync,clear,get stats(){return {hits,misses,entries:cache.size,bytes};}};
}
export function evaluateGraph(graph,registry,options){return createEvaluator(registry).evaluate(graph,options);}

export function evaluateGraphAsync(graph,registry,options){return createEvaluator(registry).evaluateAsync(graph,options);}
export function validateGeometryOutput(value,{budget,quality='final'}={}){const caps=getBudget(budget,quality);checkValue('geometry',value,null,caps);if(sizeOf(value)>caps.maxBytes)fail('Geometry exceeds output memory budget.',null,'budget');return value;}

const MODULE_PREFIX='module.';
const plainParameterTypes=new Set(['scalar','seed','boolean','vector','color','material']);
function isParameterType(type){return plainParameterTypes.has(kind(type));}

// Reusable module bodies use only the ordinary graph schema and a typed
// mapping from exposed sockets to currently unconnected internal input ports.
function moduleInfo(graph,base){
 if(graph.subgraphs===undefined)return null;
 if(!plain(graph.subgraphs)||Object.keys(graph.subgraphs).length>GRAPH_LIMITS.subgraphs)fail('Invalid or excessive subgraph library.');
 const registry=Object.assign(Object.create(null),base instanceof Map?Object.fromEntries(base):base),descriptors=Object.create(null);
 for(const [id,raw] of Object.entries(graph.subgraphs)){
  if(!validId(id)||id.length>56||!plain(raw)||!plain(raw.graph)||raw.graph.subgraphs!==undefined||!plain(raw.inputs)||!TYPES.has(raw.outputType))fail('Invalid subgraph definition '+id+'.');
  if(Object.keys(raw.inputs).length>64)fail('Too many subgraph sockets.');
  const inputs=Object.create(null),mapping=Object.create(null);
  for(const [name,port] of Object.entries(raw.inputs)){
   if(!validId(name)||!plain(port)||!validId(port.nodeId)||!validId(port.port)||!TYPES.has(port.type))fail('Invalid subgraph input socket.');
   const d={nodeId:port.nodeId,port:port.port,type:kind(port.type)};
   if(own(port,'default')){d.default=json(port.default);checkValue(d.type,d.default,null);}
   mapping[name]=d;inputs[name]=own(d,'default')?{type:d.type,default:d.default}:d.type;
  }
  const type=MODULE_PREFIX+id;
  if(own(registry,type))fail('Conflicting module node type '+type+'.');
  const outputType=kind(raw.outputType);
  descriptors[id]={graph:raw.graph,inputs:mapping,outputType};
  registry[type]={label:id,category:'Subgraphs',inputs,outputs:{out:outputType},cache:false,run:args=>runModule(descriptors[id],registry,args)};
 }
 // Reject recursion in every library body, including unused modules.
 const visit=(id,stack=[])=>{
  if(stack.includes(id))fail('Recursive subgraph: '+[...stack,id].join(' → ')+'.');
  if(stack.length>=GRAPH_LIMITS.moduleDepth)fail('Subgraph nesting exceeds budget.');
  const d=descriptors[id];if(!d)fail('Unknown subgraph '+id+'.');
  if(!Array.isArray(d.graph.nodes))fail('Invalid subgraph body.');
  let n=d.graph.nodes.length;
  for(const node of d.graph.nodes)if(typeof node?.type==='string'&&node.type.startsWith(MODULE_PREFIX)){
   n+=visit(node.type.slice(MODULE_PREFIX.length),[...stack,id]);
   if(n>GRAPH_LIMITS.expandedNodes)fail('Expanded subgraph exceeds node budget.');
  }
  return n;
 };
 for(const id of Object.keys(descriptors))visit(id);
 let expanded=graph.nodes?.length??0;
 for(const node of graph.nodes??[])if(typeof node?.type==='string'&&node.type.startsWith(MODULE_PREFIX)){
  expanded+=visit(node.type.slice(MODULE_PREFIX.length));
  if(expanded>GRAPH_LIMITS.expandedNodes)fail('Expanded graph exceeds node budget.');
 }
 for(const [id,d] of Object.entries(descriptors)){
  const info=graphInfo(d.graph,registry,{allowIncomplete:true,internal:true}),used=new Set();
  for(const [name,p] of Object.entries(d.inputs)){
   const target=info.byId.get(p.nodeId),spec=target?.def.inputs[p.port],key=p.nodeId+'/'+p.port;
   if(!spec||portType(spec)!==p.type||info.incoming.get(p.nodeId).has(p.port)||used.has(key))fail('Invalid mapped subgraph input socket '+id+'/'+name+'.');
   used.add(key);
  }
  for(const {node,def} of info.byId.values())for(const [name,raw]of Object.entries(def.inputs)){
   const p=portSpec(raw);
   if(!info.incoming.get(node.id).has(name)&&!used.has(node.id+'/'+name)&&!own(node.params,name)&&!own(p,'default')&&!p.optional)fail('Unmapped required subgraph socket '+id+'/'+node.id+'/'+name+'.');
  }
  if(!info.normalized.output)fail('Subgraph requires an output.');
  const [nodeId,port]=info.normalized.output;
  if(portType(info.byId.get(nodeId).def.outputs[port])!==d.outputType)fail('Subgraph output type mismatch.');
  d.graph=info.normalized;
 }
 return {registry,subgraphs:Object.fromEntries(Object.entries(descriptors))};
}
export function registryForGraph(graph,registry){
 if(typeof graph==='string'){try{graph=JSON.parse(graph);}catch{fail('Invalid graph text.');}}
 return moduleInfo(graph,registry)?.registry??registry;
}
function runModule(module,registry,{inputs,graphSeed,signal,budget,asyncMode,quality,_ledger}){
 const body=clone(module.graph),runtime=Object.assign(Object.create(null),registry);
 // The virtual nodes live only in this execution's private registry. Actual
 // geometry/field inputs are never written into JSON module parameters.
 let k=0;
 for(const [name,port] of Object.entries(module.inputs)){
  const value=inputs[name];
  let id='moduleInput'+(++k);while(body.nodes.some(n=>n.id===id)||own(runtime,id))id+='x';
  runtime[id]={inputs:{},outputs:{out:port.type},cache:false,run:()=>({out:value})};
  body.nodes.push({id,type:id,x:0,y:0,params:{}});
  body.edges.push({from:[id,'out'],to:[port.nodeId,port.port]});
 }
 if(asyncMode)return evaluateGraphAsync(body,runtime,{seed:graphSeed,signal,budget,quality,_ledger}).then(out=>({out}));
 return {out:evaluateGraph(body,runtime,{seed:graphSeed,signal,budget,quality,_ledger})};
}
function normalizeExposed(input,graph,byId,incoming){
 if(!plain(input)||Object.keys(input).length>64)fail('Invalid exposed parameters.');
 const used=new Set(),pairs=[];
 for(const [name,raw] of Object.entries(input)){
  if(!validId(name)||!plain(raw)||!validId(raw.nodeId)||!validId(raw.param)||!TYPES.has(raw.type)||!isParameterType(raw.type))fail('Invalid exposed parameter '+name+'.');
  const target=byId.get(raw.nodeId),p=raw.param,key=raw.nodeId+'/'+p;
  if(!target||used.has(key)||incoming.get(raw.nodeId).has(p))fail('Exposed parameter must target an unlinked unique node parameter.');
  const type=kind(raw.type),socket=target.def.inputs[p];
  if(socket&&portType(socket)!==type)fail('Exposed parameter type mismatch.',raw.nodeId);
  if(!socket&&!own(target.node.params,p)&&!own(target.def.defaults??{},p)&&!own(target.def.params??{},p))fail('Unknown exposed node parameter.',raw.nodeId);
  const fallback=own(raw,'default')?raw.default:own(target.node.params,p)?target.node.params[p]:target.def.defaults?.[p]??(socket&&portSpec(socket).default);
  if(fallback===undefined)fail('Exposed parameter needs a default value.');
  checkValue(type,fallback,raw.nodeId);if(own(target.node.params,p))checkValue(type,target.node.params[p],raw.nodeId);
  used.add(key);pairs.push([name,{nodeId:raw.nodeId,param:p,type,default:json(fallback)}]);
 }
 return Object.fromEntries(pairs);
}
export function exposeParameter(graph,{name,nodeId,param,type,...options},registry){
 const g=normalizeGraph(graph,registry,{allowIncomplete:true});
 if(!validId(name)||own(g.exposed??{},name))fail('Duplicate or invalid exposed name.');
 const next={...g,exposed:{...g.exposed,[name]:{nodeId,param,type,...(own(options,'default')?{default:options.default}:{})}}};

 return normalizeGraph(next,registry,{allowIncomplete:true});
}
export function setExposedParameter(graph,name,value,registry){
 const g=normalizeGraph(graph,registry,{allowIncomplete:true}),p=g.exposed?.[name];if(!p)fail('Unknown exposed parameter.');
 checkValue(p.type,value,p.nodeId);
 const node=g.nodes.find(n=>n.id===p.nodeId);node.params[p.param]=json(value);
 return normalizeGraph(g,registry,{allowIncomplete:true});
}
export function collapseToSubgraph(graph,ids,name,registry){
 const g=normalizeGraph(graph,registry),all=registryForGraph(g,registry),selected=new Set(ids);
 if(!validId(name)||name.length>56||own(g.subgraphs??{},name)||!selected.size||[...selected].some(id=>!g.nodes.some(n=>n.id===id)))fail('Choose a unique module name and existing nodes.');
 if(Object.values(g.exposed??{}).some(p=>selected.has(p.nodeId)))fail('Unexpose the selected node parameters before grouping.');
 const byId=new Map(g.nodes.map(n=>[n.id,n])),inside=g.nodes.filter(n=>selected.has(n.id)),inner=[],outgoing=[],incoming=[],outside=[];
 for(const edge of g.edges){
  const a=selected.has(edge.from[0]),b=selected.has(edge.to[0]);
  (a&&b?inner:a?outgoing:b?incoming:outside).push(edge);
 }
 const outputs=new Map(outgoing.map(e=>[JSON.stringify(e.from),e.from]));
 if(selected.has(g.output[0]))outputs.set(JSON.stringify(g.output),g.output);
 if(outputs.size!==1)fail('Grouping requires exactly one distinct output.');
 const output=[...outputs.values()][0],outputType=portType(getDef(all,byId.get(output[0]).type).outputs[output[1]]);
 let callId='group-'+name.slice(0,48);while(byId.has(callId))callId+='x';if(!validId(callId))fail('Cannot allocate subgraph node ID.');
 const socketInputs={},callParams={};
 for(const [i,edge] of incoming.entries()){
  const [nodeId,port]=edge.to,spec=portSpec(getDef(all,byId.get(nodeId).type).inputs[port]),socket='input'+(i+1);
  socketInputs[socket]={nodeId,port,type:kind(spec.type)};
  if(own(spec,'default'))socketInputs[socket].default=json(spec.default);
  if(own(byId.get(nodeId).params,port))callParams[socket]=byId.get(nodeId).params[port];
  outside.push({from:edge.from,to:[callId,socket]});
 }
 for(const edge of outgoing)outside.push({from:[callId,'out'],to:edge.to});
 const subgraphs={...g.subgraphs,[name]:{graph:{version:1,seed:g.seed,nodes:inside,edges:inner,output},inputs:socketInputs,outputType}};
 const call={id:callId,type:MODULE_PREFIX+name,x:Math.min(...inside.map(n=>n.x)),y:Math.min(...inside.map(n=>n.y)),params:callParams};
 return normalizeGraph({...g,nodes:[...g.nodes.filter(n=>!selected.has(n.id)),call],edges:outside,output:selected.has(g.output[0])?[callId,'out']:g.output,subgraphs},registry);
}
