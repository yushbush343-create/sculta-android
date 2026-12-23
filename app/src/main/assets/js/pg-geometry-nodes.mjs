// Typed registry for general procedural geometry operations.
import * as g from './pg-geometry.mjs';
const output={geometry:'geometry'};
const sockets=defaults=>Object.fromEntries(Object.entries(defaults).flatMap(([k,v])=>{const type=typeof v==='number'?'scalar':typeof v==='boolean'?'boolean':Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)?(k==='color'?'color':'vector'):k==='material'?'material':null;return type?[[k,{type,optional:true}]]:[]}));
const create=(fn,defaults)=>({inputs:sockets(defaults),outputs:output,defaults,run:({params={},inputs={}})=>({geometry:fn({...params,...inputs})})});
const modify=(fn,defaults)=>({inputs:{geometry:'geometry',...sockets(defaults)},outputs:output,defaults,run:({inputs,params={},seed=0})=>({geometry:fn(inputs.geometry,{...params,...inputs,seed:params.seed??seed})})});
const scalar=(v)=>g.number(v,-1e8,1e8,'Scalar');
const mathOperation=(operation,a,b)=>{const f={add:()=>a+b,subtract:()=>a-b,multiply:()=>a*b,divide:()=>a/b,min:()=>Math.min(a,b),max:()=>Math.max(a,b),pow:()=>Math.pow(a,b)}[operation];if(!f)throw Error('Unknown math operation');return scalar(f())};
const fieldSample=(field,context)=>{
 if(field?.type!=='scalar'||typeof field.sample!=='function')throw Error('Scalar field required');return scalar(field.sample(context));
};
const value=(type,def,fn)=>({inputs:{},outputs:{value:type},defaults:def,run:({params={},seed=0})=>({value:fn(params,seed)})});
export const geometryNodes={
 box:create(g.box,{width:1,height:1,depth:1}),
 sphere:create(g.sphere,{radius:.5,segments:32,rings:16}),
 cylinder:create(g.cylinder,{radius:.5,topRadius:.5,height:1,segments:24}),
 grid:create(g.grid,{width:1,depth:1,segmentsX:8,segmentsZ:8}),
 revolve:create(g.revolve,{profile:[[0,-.5],[.5,-.5],[.5,.5],[0,.5]],segments:24}),
 loft:create(g.loft,{sections:[[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],[[0,1,0],[1,1,0],[1,1,1],[0,1,1]]],caps:true}),
 sweep:{...create(g.sweep,{path:[[0,0,0],[0,1,0],[1,2,0]],radius:.1,segments:12,caps:true}),inputs:{curve:{type:'curve',optional:true},radius:{type:'scalar',optional:true},segments:{type:'scalar',optional:true},caps:{type:'boolean',optional:true}},run:({params={},inputs={}})=>({geometry:g.sweep({...params,...inputs,...(inputs.curve?{path:inputs.curve}:{})})})},
 curve:{inputs:{},outputs:{curve:'curve'},defaults:{points:[[0,0,0],[0,1,0],[1,2,0]]},run:({params={}})=>{const points=params.points??[[0,0,0],[0,1,0],[1,2,0]];if(!Array.isArray(points)||points.length<2||points.length>128)throw Error('Curve needs 2–128 points');return {curve:points.map(p=>g.vector(p))}}},
 transform:modify(g.transform,{translation:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}),
 repeat:modify(g.repeat,{count:2,offset:[1,0,0]}),
 setMaterial:modify(g.setMaterial,{material:'Default',color:[.7,.7,.7]}),
 subdivide:modify(g.subdivide,{levels:1}),
 displace:modify(g.displace,{amplitude:.1,frequency:2}),
 extrude:modify(g.extrude,{faces:[0],distance:.2}),
 inset:modify(g.inset,{faces:[0],distance:.1}),
 bevel:modify(g.bevel,{edges:[0],width:.05,mode:'selected'}),
 deleteFaces:modify(g.deleteFaces,{faces:[0]}),
 splitConnected:modify(g.splitConnected,{}),
 cleanup:modify(g.cleanupGeometry,{}),
 iterate:modify(g.iterateGeometry,{count:4,offset:[1,0,0],rotation:[0,20,0],scale:[.85,.85,.85]}),
 selectFaces:{inputs:{geometry:'geometry',field:'field',invert:{type:'boolean',optional:true}},outputs:output,defaults:{invert:false},run:({inputs,params={}})=>({geometry:g.selectFaces(inputs.geometry,inputs.field,{...params,...inputs})})},
 paintField:{inputs:{geometry:'geometry',field:'field'},outputs:output,defaults:{minimum:0,maximum:1,colorA:[0,0,0],colorB:[1,1,1]},run:({inputs,params={}})=>({geometry:g.paintField(inputs.geometry,inputs.field,params)})},
 join:{inputs:{geometry:'geometry',other:'geometry'},outputs:output,defaults:{},run:({inputs})=>({geometry:g.join(inputs.geometry,inputs.other)})},
 boolean:{inputs:{geometry:'geometry',other:'geometry'},outputs:output,defaults:{operation:'add'},run:async({inputs,params={}})=>({geometry:await g.booleanMesh(inputs.geometry,inputs.other,params)})},
 distributePoints:{inputs:{geometry:'geometry'},outputs:{points:'points'},defaults:{count:10},run:({inputs,params={},seed=0})=>({points:g.distributePoints(inputs.geometry,{...params,seed:params.seed??seed})})},
 instances:{inputs:{geometry:'geometry',points:'points'},outputs:{instances:'instances'},defaults:{},run:({inputs})=>({instances:g.compactInstances(inputs.geometry,inputs.points)})},
 realizeInstances:{inputs:{instances:'instances'},outputs:output,defaults:{},run:({inputs})=>({geometry:g.realizeInstances(inputs.instances)})},
 fieldDisplace:{inputs:{geometry:'geometry',field:'field',amplitude:{type:'scalar',optional:true},axis:{type:'scalar',optional:true}},outputs:output,defaults:{amplitude:1,axis:1},run:({inputs,params={}})=>({geometry:g.fieldDisplace(inputs.geometry,inputs.field,{...params,...inputs})})},
 positionField:{inputs:{},outputs:{field:'field'},defaults:{axis:0},run:({params={}})=>({field:{type:'scalar',sample:({position})=>g.vector(position)[g.number(params.axis??0,0,2,'Axis',true)]}})},
 mathField:{inputs:{a:'field',b:{type:'field',optional:true},constant:{type:'scalar',optional:true}},outputs:{field:'field'},defaults:{operation:'multiply',constant:1},run:({inputs,params={}})=>({field:{type:'scalar',sample:context=>mathOperation(params.operation??'multiply',fieldSample(inputs.a,context),inputs.b?fieldSample(inputs.b,context):scalar(inputs.constant??params.constant??1))}})},
 compareField:{inputs:{a:'field',b:{type:'field',optional:true},constant:{type:'scalar',optional:true}},outputs:{field:'field'},defaults:{operation:'greater',constant:0},run:({inputs,params={}})=>({field:{type:'boolean',sample:context=>{const a=fieldSample(inputs.a,context),b=inputs.b?fieldSample(inputs.b,context):scalar(inputs.constant??params.constant??0),operation=params.operation??'greater';if(operation==='greater')return a>b;if(operation==='less')return a<b;if(operation==='equal')return Math.abs(a-b)<=1e-7;throw Error('Invalid field comparison')}}})},
 noiseField:{inputs:{},outputs:{field:'field'},defaults:{frequency:1},run:({params={},seed=0})=>({field:{type:'scalar',sample:({position})=>{const p=g.vector(position),f=g.number(params.frequency??1,.001,1000,'Frequency');return g.noise2(p[0]*f,p[2]*f,seed)}}})},
 instancePoints:{inputs:{geometry:'geometry',points:'points'},outputs:output,defaults:{},run:({inputs})=>({geometry:g.instancePoints(inputs.geometry,inputs.points)})},
 scalar:value('scalar',{value:0},p=>scalar(p.value??0)),
 vector:value('vector',{value:[0,0,0]},p=>g.vector(p.value??[0,0,0])),
 random:value('scalar',{min:0,max:1,offset:0},(p,seed)=>{const min=scalar(p.min??0),max=scalar(p.max??1);if(max<min)throw Error('Random max must exceed min');return min+(max-min)*g.noise2((p.offset??0)+.371,17.73,seed)}),
 math:{inputs:{a:{type:'scalar',default:0},b:{type:'scalar',default:1}},outputs:{value:'scalar'},defaults:{operation:'add'},run:({inputs,params={}})=>{const a=scalar(inputs.a),b=scalar(inputs.b);const f={add:()=>a+b,subtract:()=>a-b,multiply:()=>a*b,divide:()=>a/b,min:()=>Math.min(a,b),max:()=>Math.max(a,b),pow:()=>Math.pow(a,b)}[params.operation??'add'];if(!f)throw Error('Unknown math operation');return {value:scalar(f())}}},
 noise:{inputs:{position:{type:'vector',default:[0,0,0]}},outputs:{value:'scalar'},defaults:{frequency:1},run:({inputs,params={},seed=0})=>{const p=g.vector(inputs.position),f=g.number(params.frequency??1,.001,1000,'Frequency');return {value:g.noise2(p[0]*f,p[2]*f,seed)}}},
 booleanValue:value('boolean',{value:true},p=>{if(typeof p.value!=='boolean')throw Error('Boolean value required');return p.value}),
 colorValue:value('color',{value:[.7,.7,.7]},p=>{const c=g.vector(p.value??[.7,.7,.7]);if(c.some(x=>x<0||x>1))throw Error('Color must be 0–1');return c}),
 choose:{inputs:{condition:'boolean',geometry:'geometry',other:'geometry'},outputs:output,defaults:{},run:({inputs})=>({geometry:inputs.condition?inputs.geometry:inputs.other})}
};
