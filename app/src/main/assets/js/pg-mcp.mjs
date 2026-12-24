// Read-only procedural MCP endpoints. The existing signed MCP transport/access
// layer owns authorization. This module never writes editor state or returns
// mesh arrays, field closures, arbitrary node metadata or texture bytes.
import {registry as defaultRegistry} from './pg-registry.mjs';
import {presets as defaultPresets} from './pg-presets.mjs';
import {normalizeGraph,registryForGraph,evaluateGraphAsync,QUALITY_PROFILES,GRAPH_LIMITS} from './pg-runtime.mjs';
import {createPgWorkerClient} from './pg-worker-client.mjs';

const page={offset:{type:'integer',minimum:0,maximum:10000},limit:{type:'integer',minimum:1,maximum:100}};
const source={graph:{type:'string',minLength:2,maxLength:GRAPH_LIMITS.text,description:'Optional version 1 procedural graph JSON.'},preset:{type:'string',minLength:1,maxLength:120,description:'Optional exact name from the procedural preset catalogue.'}};
const quality={type:'string',enum:Object.keys(QUALITY_PROFILES),description:'Generation budget, not automatic decimation. Default balanced.'};
const tool=(suffix,description,properties={})=>({name:'sculta_procedural_'+suffix,description,inputSchema:{type:'object',properties,required:[],additionalProperties:false}});
export const PG_MCP_TOOLS=[
 tool('list_nodes','List available procedural node types and their input/output socket types. Read-only.',page),
 tool('list_presets','List editable procedural benchmark preset names and categories. Read-only.',page),
 tool('get_graph','Read the current normalized procedural graph document, not baked mesh data. Read-only.'),
 tool('validate','Validate graph JSON, a named preset, or the current graph. Read-only.',source),
 tool('metrics','Evaluate a graph, named preset, or current graph and summarize counts/bounds without returning geometry arrays. Does not create a preview or change the scene.',{...source,quality})
];
export const PG_MCP_TOOL_NAMES=Object.freeze(PG_MCP_TOOLS.map(t=>t.name));
const own=(o,k)=>Object.hasOwn(o,k);
function argsFor(name,args){
 const definition=PG_MCP_TOOLS.find(t=>t.name===name);
 if(!definition)throw Error('Unsupported procedural MCP tool.');
 if(!args||typeof args!=='object'||Array.isArray(args)||![Object.prototype,null].includes(Object.getPrototypeOf(args)))throw Error('Invalid procedural MCP arguments.');
 const props=definition.inputSchema.properties;
 for(const [key,value] of Object.entries(args)){
  if(!own(props,key))throw Error('Unknown argument '+key+'.');
  const spec=props[key];
  if(spec.type==='integer'&&(!Number.isInteger(value)||value<spec.minimum||value>spec.maximum))throw Error('Invalid '+key+'.');
  if(spec.type==='string'&&(typeof value!=='string'||value.length<(spec.minLength??0)||value.length>(spec.maxLength??GRAPH_LIMITS.text)))throw Error('Invalid '+key+'.');
  if(spec.enum&&!spec.enum.includes(value))throw Error('Invalid '+key+'.');
 }
 if(own(args,'graph')&&own(args,'preset'))throw Error('Choose only one graph or preset.');
 return args;
}
function pageOf(items,args){
 const offset=args.offset??0,limit=args.limit??40,end=Math.min(items.length,offset+limit);
 return {total:items.length,offset,items:items.slice(offset,end),next:end<items.length?end:null};
}
function ports(side){return Object.entries(side).map(([name,d])=>{
 const spec=typeof d==='string'?{type:d}:d;
 return {name,type:spec.type,optional:!!spec.optional||own(spec,'default')};
});}
function getSource(args,getGraph,presets){
 if(own(args,'graph'))return args.graph;
 if(own(args,'preset')){
  const found=presets.find(p=>p.name===args.preset);
  if(!found)throw Error('Unknown procedural preset.');
  return found.graph;
 }
 const graph=getGraph();
 if(!graph)throw Error('No procedural graph is open. Supply a graph or preset.');
 return graph;
}
function counts(g){return {nodes:g.nodes.length,edges:g.edges.length,modules:Object.keys(g.subgraphs??{}).length,exposed:Object.keys(g.exposed??{}).length};}
function bounds(){return {min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};}
function add(b,x,y,z){
 const a=[x,y,z];if(!a.every(Number.isFinite))throw Error('Invalid measured position.');
 for(let k=0;k<3;k++){b.min[k]=Math.min(b.min[k],a[k]);b.max[k]=Math.max(b.max[k],a[k]);}
}
function finalBounds(b){return b.min.every(Number.isFinite)?b:null;}
function meshMeasure(parts){
 const b=bounds();let vertices=0,triangles=0,bytes=0;
 for(const p of parts){
  vertices+=p.positions.length/3;triangles+=p.indices.length/3;
  for(const a of [p.positions,p.indices,p.uv,p.normals,p.colors])if(a)bytes+=a.byteLength;
  for(let i=0;i<p.positions.length;i+=3)add(b,p.positions[i],p.positions[i+1],p.positions[i+2]);
 }
 return {parts:parts.length,vertices,triangles,bufferBytes:bytes,bounds:finalBounds(b)};
}
function instanceMeasure(v){
 if(Array.isArray(v.groups)){
  let instances=0,drawTriangles=0,drawVertices=0,prototypeBytes=0,matrixBytes=0;const b=bounds();
  for(const {prototype:p,matrices:m}of v.groups){
   const count=m.length/16,mesh=meshMeasure([p]);instances+=count;drawTriangles+=mesh.triangles*count;drawVertices+=mesh.vertices*count;prototypeBytes+=mesh.bufferBytes;matrixBytes+=m.byteLength;
   const local=mesh.bounds;
   if(!local)continue;
   // Affine-transform all eight local AABB corners; this is a conservative
   // world AABB, explicitly not a measured per-vertex bound.
   for(let i=0;i<m.length;i+=16)for(let bits=0;bits<8;bits++){
    const x=local[(bits&1)?'max':'min'][0],y=local[(bits&2)?'max':'min'][1],z=local[(bits&4)?'max':'min'][2];
    add(b,m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12],m[i+1]*x+m[i+5]*y+m[i+9]*z+m[i+13],m[i+2]*x+m[i+6]*y+m[i+10]*z+m[i+14]);
   }
  }
  return {groups:v.groups.length,placed:v.placed,instances,drawTriangles,drawVertices,prototypeBytes,matrixBytes,bounds:finalBounds(b),boundsApproximate:true};
 }
 const mesh=meshMeasure(v.source.parts),instances=v.points.length/3;
 return {instances,drawTriangles:mesh.triangles*instances,drawVertices:mesh.vertices*instances,prototypeBytes:mesh.bufferBytes,matrixBytes:v.points.byteLength};
}
function pointsMeasure(v){const b=bounds();let points=0;
 if(ArrayBuffer.isView(v)){for(let i=0;i<v.length;i+=3){add(b,v[i],v[i+1],v[i+2]);points++;}}
 else for(const p of v){if(Array.isArray(p)||ArrayBuffer.isView(p))add(b,p[0],p[1],p[2]);else add(b,p.x,p.y,p.z);points++;}
 return {points,bounds:finalBounds(b)};
}
export function summarizePgValue(type,value){
 type=type==='float'?'scalar':type==='bool'?'boolean':type;
 let measured;
 switch(type){
 case 'geometry':case 'mesh':measured=meshMeasure(value.parts);break;
 case 'instances':measured=instanceMeasure(value);break;
 case 'curve':case 'points':measured=pointsMeasure(value);break;
 case 'heightfield':{
  let min=Infinity,max=-Infinity;for(const h of value.heights){min=Math.min(min,h);max=Math.max(max,h);}
  measured={width:value.width,height:value.height??value.width,heightRange:[min,max]};break;
 }
 case 'field':measured={fieldType:value.type};break;
 case 'collection':measured={entries:Array.isArray(value)?value.length:Object.keys(value).length};break;
 case 'vector':case 'color':measured={value:Array.from(value)};break;
 case 'scalar':case 'seed':case 'boolean':measured={value};break;
 case 'material':measured={value:String(value).slice(0,120)};break;
 default:throw Error('Unsupported procedural metrics type.');
 }
 return {type,...measured};
}
export function graphOutputType(g,registry){
 const current=registryForGraph(g,registry),n=g.nodes.find(n=>n.id===g.output?.[0]),d=n&&(current instanceof Map?current.get(n.type):current[n.type]),p=d?.outputs[g.output?.[1]];
 if(!p)throw Error('Choose a procedural output.');
 return typeof p==='string'?p:p.type;
}
async function measure(g,registry,quality,signal){
 const type=graphOutputType(g,registry);
 // Use a dedicated ephemeral worker for signed MCP, independent of the live
 // editor preview worker. Do not interrupt the user's preview or cache.
 if(registry===defaultRegistry&&typeof globalThis.Worker==='function'){
  const client=createPgWorkerClient();
  const ctl=new AbortController(),abort=()=>ctl.abort(),timer=setTimeout(abort,20000);
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  try{return await client.evaluate(g,{quality,signal:ctl.signal,mode:'metrics'});}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);client.dispose();}
 }
 return summarizePgValue(type,await evaluateGraphAsync(g,registry,{quality,signal}));
}
export async function runPgMcpTool(name,args={},{
 getGraph=()=>null,registry=defaultRegistry,presets=defaultPresets,signal
}={}){
 args=argsFor(name,args);
 switch(name){
 case 'sculta_procedural_list_nodes':{
  const entries=registry instanceof Map?[...registry]:Object.entries(registry);
  return pageOf(entries.sort(([a],[b])=>a.localeCompare(b)).map(([type,d])=>({type,label:d.label??type,inputs:ports(d.inputs),outputs:ports(d.outputs)})),args);
 }
 case 'sculta_procedural_list_presets':return pageOf(presets.map(p=>({name:p.name,category:p.category,...counts(p.graph)})),args);
 case 'sculta_procedural_get_graph':return {graph:normalizeGraph(getSource(args,getGraph,presets),registry,{allowIncomplete:true})};
 case 'sculta_procedural_validate':{
  const graph=getSource(args,getGraph,presets);
  try{const normalized=normalizeGraph(graph,registry);return {valid:true,...counts(normalized),outputType:graphOutputType(normalized,registry)};}
  catch(error){if(!error.diagnostics)throw error;return {valid:false,diagnostics:error.diagnostics.map(d=>({nodeId:d.nodeId,code:d.code,message:String(d.message).slice(0,300)})).slice(0,20)};}
 }
 case 'sculta_procedural_metrics':{
  const graph=normalizeGraph(getSource(args,getGraph,presets),registry);
  const quality=args.quality??'balanced';
  const result=await measure(graph,registry,quality,signal);
  return {...result,...counts(graph),quality};
 }
 default:throw Error('Unsupported procedural MCP tool.');
 }
}
