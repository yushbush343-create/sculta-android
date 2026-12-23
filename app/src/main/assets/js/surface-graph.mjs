import {epidermis,skinColor,keeledScales} from './surface-organic.mjs';
import {patterns,patternCode,materialFields} from './surface-patterns.mjs';

// Graph documents are data. Only this registry can produce shader expressions.
// Coordinates are top-left, colors are linear inside the graph, scalar fields are unitless.
const number=(value,min=0,max=1,step=.01)=>({value,min,max,step});
const color=value=>({value});
const scale=number(8,1,256,1), seed=number(7,0,65535,1);
const coord={uv:'uv'}, scalar={a:'scalar',b:'scalar'};
const def=(title,output,ports,params,emit)=>({title,output,ports,params,emit});
const math=(title,emit)=>def(title,'scalar',scalar,{a:number(.5,-8,8),b:number(.5,-8,8)},emit);
const field=(title,params,emit)=>def(title,'scalar',coord,{scale,...params},emit);
export const channels={
  map:'Base color', roughnessMap:'Roughness', metalnessMap:'Metalness',
  normalMap:'Height → normal', aoMap:'Occlusion', emissiveMap:'Emission'
};
const optics=Object.fromEntries(Object.entries({
  transmission:number(0),ior:number(1.5,1,2.5),thickness:number(0,0,10),
  anisotropy:number(0),fiberAngle:number(0,-180,180,1),
  sheen:number(0),sheenColor:color('#ffffff'),sheenRoughness:number(1,.07,1),
  clearcoat:number(0),clearcoatRoughness:number(0),skinWrap:number(0)
}).map(([key,spec])=>[key,{...spec,optional:true}]));
export const registry={
  surface:def('PBR surface',null,{map:'color',roughnessMap:'scalar',metalnessMap:'scalar',
    normalMap:'scalar',aoMap:'scalar',emissiveMap:'color'},{relief:number(1,0,8),...optics}),
  value:def('Value','scalar',{},{value:number(.5,-8,8)},p=>p.value),
  color:def('Color','color',{},{color:color('#72c7ae')},p=>p.color),
  ...Object.fromEntries(['dirt','rust','wear','scratch','dust'].map((type,i)=>{
    const title=['Cavity dirt','Rust','Edge wear','Scratches','Settled dust'][i];
    return [type,{...def(title,'scalar',{},{scale,seed,amount:number(.7)},
      p=>'weather(st,'+[p.scale,p.seed,p.amount,i].join(',')+')'),fields:true}];
  })),
  ...Object.fromEntries(['curvature','exposure','upward'].map((type,i)=>[
    type,{...def(['Curvature','Occlusion','Facing up'][i],'scalar',{},{},
      ()=>'texture(meshFields,st).'+['r','g','b'][i]),fields:true}
  ])),
  uv:def('UV coordinates','uv',{},{},()=> 'st'),
  transform:def('Transform','uv',coord,{repeatX:number(1,-32,32),repeatY:number(1,-32,32),
    degrees:number(0,-180,180,1),x:number(0,-4,4),y:number(0,-4,4)},
    p=>'turn('+p.uv+',vec2('+p.repeatX+','+p.repeatY+'),'+p.degrees+')+vec2('+p.x+','+p.y+')'),
  pixel:def('Pixel grid','uv',coord,{scale:number(32,2,512,1)},p=>'(floor('+p.uv+'*'+p.scale+')+0.5)/'+p.scale),
  image:def('Reference image','color',coord,{},p=>'texture(photo,fract('+p.uv+')).rgb'),
  noise:field('Fractal noise',{seed,octaves:number(4,1,6,1),persistence:number(.52)},
    p=>'fbm('+[p.uv,p.scale,p.seed,'int('+p.octaves+')',p.persistence].join(',')+')'),
  cells:field('Cells',{seed},p=>'cellular('+p.uv+','+p.scale+','+p.seed+')'),
  ...Object.fromEntries(Object.entries(patterns).map(([type,[title,freq]])=>[
    type,field(title,{scale:number(freq,1,128,1),seed,wear:number(.55)},
      p=>type+'('+['fract('+p.uv+')',p.scale,p.seed,p.wear].join(',')+')')
  ])),
  epidermis:{...def('Skin microrelief','color',coord,
    {scale:number(30,4,128,1),seed,wrinkles:number(.44),pores:number(.54),scar:number(0)},
    p=>'epidermis('+['fract('+p.uv+')',p.scale,p.seed,p.wrinkles,p.pores,p.scar].join(',')+')'),glsl:epidermis},
  skinColor:{...def('Skin absorption','color',{pigment:'scalar',vessels:'scalar'},
    {tone:color('#f4ccbf'),pigment:number(.5),vessels:number(.5),melanin:number(.18),flush:number(.42),diffusion:number(.71)},
    p=>'skinColor('+[p.tone,p.pigment,p.vessels,p.melanin,p.flush,p.diffusion].join(',')+')'),glsl:skinColor},
  keeledScales:{...def('Keeled scales','color',coord,{scale:number(11,2,64,1),seed,wear:number(.42)},
    p=>'keeledScales('+['fract('+p.uv+')',p.scale,p.seed,p.wear].join(',')+')'),glsl:keeledScales},
  ...Object.fromEntries(Object.entries(materialFields).map(([type,[title,freq]])=>[
    type,def(title,'color',coord,{scale:number(freq,1,128,1),seed,wear:number(.55)},
      p=>'clamp('+type+'('+['fract('+p.uv+')',p.scale,p.seed,p.wear].join(',')+'),0.,1.)')
  ])),
  ...Object.fromEntries(['red','green','blue'].map((type,i)=>[
    type,def('Separate '+type,'scalar',{color:'color'},{color:color('#808080')},p=>p.color+'.'+'rgb'[i])
  ])),
  range:def('Map range','scalar',{a:'scalar'},{a:number(.5),low:number(.2),high:number(.8)},
    p=>'mix('+p.low+','+p.high+',saturate('+p.a+'))'),
  checker:field('Checker',{},p=>'mod(dot(floor(fract('+p.uv+')*'+p.scale+'*2.0),vec2(1.0)),2.0)'),
  wave:def('Wave','scalar',{...coord,warp:'scalar'},{scale,warp:number(0,-2,2)},
    p=>'0.5+0.5*cos(6.28318530718*(fract('+p.uv+').x*'+p.scale+'+'+p.warp+'))'),
  add:math('Add',p=>p.a+'+'+p.b),
  subtract:math('Subtract',p=>p.a+'-'+p.b),
  multiply:math('Multiply',p=>p.a+'*'+p.b),
  divide:math('Divide',p=>'safeDiv('+p.a+','+p.b+')'),
  min:math('Minimum',p=>'min('+p.a+','+p.b+')'),
  max:math('Maximum',p=>'max('+p.a+','+p.b+')'),
  invert:def('Invert','scalar',{a:'scalar'},{a:number(.5)},p=>'1.0-'+p.a),
  mask:def('Range mask','scalar',{a:'scalar'},{a:number(.5),center:number(.5),width:number(.2,.001,2,.001)},
    p=>'smoothstep('+p.center+'-0.5*'+p.width+','+p.center+'+0.5*'+p.width+','+p.a+')'),
  steps:def('Posterize','scalar',{a:'scalar'},{a:number(.5),levels:number(4,2,32,1)},
    p=>'round(saturate('+p.a+')*('+p.levels+'-1.0))/('+p.levels+'-1.0)'),
  luminance:def('Luminance','scalar',{color:'color'},{color:color('#808080')},
    p=>'dot('+p.color+',vec3(0.2126,0.7152,0.0722))'),
  palette:def('Palette','color',{factor:'scalar'},
    {factor:number(.5),dark:color('#17212d'),shadow:color('#3e5266'),middle:color('#687c88'),
      highlight:color('#c5a375'),light:color('#f0e8c8'),steps:number(0,0,1,1)},
    p=>'palette('+[p.factor,p.dark,p.shadow,p.middle,p.highlight,p.light,p.steps].join(',')+')'),
  ramp:def('Color ramp','color',{factor:'scalar'},{low:color('#27151d'),high:color('#edbb78'),factor:number(.5)},
    p=>'mix('+p.low+','+p.high+',saturate('+p.factor+'))'),
  mix:def('Mix colors','color',{a:'color',b:'color',factor:'scalar'},
    {a:color('#13463c'),b:color('#8de09b'),factor:number(.5)},p=>'mix('+p.a+','+p.b+',saturate('+p.factor+'))'),
  tint:def('Tint','color',{color:'color'},{color:color('#ffffff'),tint:color('#77d6b2')},p=>p.color+'*'+p.tint),
};
export function node(type,id,x=0,y=0,params={},links={}){
  if(!Object.hasOwn(registry,type))throw Error('Unknown operation');
  const values=Object.fromEntries(Object.entries(registry[type].params).map(([k,v])=>[k,v.value]));
  return {id,type,x,y,params:{...values,...params},links:{...links}};
}
export const graph=nodes=>({version:1,nodes});
function record(obj,fields,label){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.getPrototypeOf(obj)!==Object.prototype||
    Object.keys(obj).some(k=>!fields.includes(k)))throw Error('Invalid '+label);
}
const validId=id=>typeof id==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(id)&&!Object.hasOwn(Object.prototype,id);
export const validTitle=s=>typeof s==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,31}$/u.test(s);
export function freeId(nodes,prefix='n'){
  const ids=new Set(nodes.map(n=>n.id));
  let i=1;
  while(ids.has(prefix+i))i++;
  return prefix+i;
}

// A custom node is a portable, non-recursive macro. Its unconnected inputs
// become ports and its editable constants become parameters on the instance.
export function describe(n){
  if(n.type!=='group')return registry[n.type];
  const ports={},params={},labels={};
  n.members.forEach((m,i)=>{
    const d=registry[m.type];
    for(const [key,value] of Object.entries(d.params)){
      if(m.links[key])continue;
      const name='p'+i+'_'+key;
      params[name]={...value,value:m.params[key]};
      labels[name]=m.id+' · '+key;
    }
    for(const [key,type] of Object.entries(d.ports))if(!m.links[key]){
      const name='p'+i+'_'+key;
      ports[name]=type;
      labels[name]=m.id+' · '+key;
    }
  });
  return {ports,params,labels,title:n.title,output:registry[n.members.at(-1).type].output};
}

function checkGroup(n){
  const list=n.members;
  if(!validTitle(n.title)||!Array.isArray(list)||!list.length||list.length>16||
    list.some(m=>typeof m?.type!=='string'||!Object.hasOwn(registry,m.type)||m.type==='surface'))
    throw Error('Use a named group with 1–16 ordinary operations.');
  inspect(graph([...list,node('surface',freeId(list))]));
  const needed=new Set([list.at(-1).id]);
  for(let i=list.length-1;i>=0;i--){
    const m=list[i];
    if(!needed.has(m.id))throw Error('Unused or unordered group member.');
    for(const id of Object.values(m.links))needed.add(id);
  }
}

export function makeGroup(g,id,title){
  const {sorted}=inspect(g);
  const needed=new Set([id]);
  for(const n of [...sorted].reverse())if(needed.has(n.id))
    for(const src of Object.values(n.links))needed.add(src);
  const members=structuredClone(sorted.filter(n=>needed.has(n.id)));
  const group={id:freeId(g.nodes,'group'),type:'group',title,members,x:0,y:0,links:{}};
  checkGroup(group);
  group.params=Object.fromEntries(Object.entries(describe(group).params).map(([key,p])=>[key,p.value]));
  return group;
}

function unpack(g,n){
  const nodes=g.nodes.filter(m=>m.id!==n.id),ids=new Map();
  const root=n.members.at(-1);
  n.members.forEach((member,i)=>{
    const m=structuredClone(member);
    m.x=Math.min(16000,Math.max(-16000,n.x+member.x-root.x));
    m.y=Math.min(16000,Math.max(-16000,n.y+member.y-root.y));
    m.id=member===root?n.id:freeId([...nodes,n]);
    ids.set(member.id,m.id);
    for(const key of Object.keys(m.params))m.params[key]=n.params['p'+i+'_'+key]??m.params[key];
    for(const key of Object.keys(registry[m.type].ports)){
      if(m.links[key])m.links[key]=ids.get(m.links[key]);
      else if(n.links['p'+i+'_'+key])m.links[key]=n.links['p'+i+'_'+key];
    }
    nodes.push(m);
  });
  return graph(nodes);
}

export function expandGroup(g,id){
  const n=inspect(g).byId.get(id);
  if(n?.type!=='group')throw Error('Choose a group to expand.');
  return validateGraph(unpack(g,n));
}

function inspect(g){
  record(g,['version','nodes'],'graph');
  if(g.version!==1||!Array.isArray(g.nodes)||!g.nodes.length||g.nodes.length>64)
    throw Error('Expected a version 1 graph with 1–64 nodes.');
  const byId=new Map(),sorted=[],visiting=new Set(),seen=new Set();
  let output,cost=0;
  const fields=['id','type','x','y','params','links'];
  for(const n of g.nodes){
    const group=n?.type==='group';
    record(n,group?[...fields,'members','title']:fields,'node');
    if(group)checkGroup(n);
    cost+=group?n.members.length:1;
    if(cost>64)throw Error('The expanded graph exceeds 64 nodes.');
    if(!validId(n.id)||byId.has(n.id))throw Error('Invalid or duplicate node ID.');
    if(typeof n.type!=='string'||(!group&&!Object.hasOwn(registry,n.type)))throw Error(n.id+' has unknown operation.');
    if(![n.x,n.y].every(t=>Number.isFinite(t)&&Math.abs(t)<=16000))throw Error('Move closer to the graph center.');
    const def=describe(n);
    record(n.links,Object.keys(def.ports),n.id+' port');
    record(n.params,Object.keys(def.params),n.id+' parameter');
    for(const [key,spec] of Object.entries(def.params)){
      const v=n.params[key];
      if(spec.optional&&!Object.hasOwn(n.params,key))continue;
      if(typeof spec.value==='string'?typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v):
        !Number.isFinite(v)||v<spec.min||v>spec.max||(spec.step===1&&!Number.isInteger(v)))
        throw Error(n.id+'.'+key+' requires '+(spec.min===undefined?'a hex color':spec.min+' to '+spec.max));
    }
    if(n.type==='surface'){
      if(output)throw Error('Keep only one PBR surface.');
      output=n;
    }
    byId.set(n.id,n);
  }
  if(!output)throw Error('A PBR surface is required.');
  function visit(n){
    if(visiting.has(n))throw Error('Cycle at '+n.id+'. Break the feedback link.');
    if(seen.has(n))return;
    visiting.add(n);
    for(const [key,id] of Object.entries(n.links)){
      const src=byId.get(id),expected=describe(n).ports[key];
      if(!src)throw Error(n.id+'.'+key+' references a missing node.');
      if(describe(src).output!==expected)throw Error(n.id+'.'+key+' needs '+expected+'.');
      visit(src);
    }
    visiting.delete(n);
    seen.add(n);
    sorted.push(n);
  }
  g.nodes.forEach(visit);
  return {output,sorted,byId};
}
export function validateGraph(g){inspect(g);return g;}
export function editGraph(g,op){
  const next=structuredClone(g);
  if(op.add)next.nodes.push(structuredClone(op.add));
  else if(op.remove){
    next.nodes=next.nodes.filter(n=>n.id!==op.remove);
    for(const n of next.nodes)for(const k of Object.keys(n.links))if(n.links[k]===op.remove)delete n.links[k];
  }else{
    const n=next.nodes.find(n=>n.id===op.id);
    if(!n)throw Error('Missing node.');
    if('port' in op){
      if(!Object.hasOwn(describe(n).ports,op.port))throw Error('Unknown input port.');
      if(op.from===null)delete n.links[op.port];
      else n.links[op.port]=op.from;
    }else if('param' in op){
      if(!Object.hasOwn(describe(n).params,op.param))throw Error('Unknown parameter.');
      n.params[op.param]=op.value;
    }else {n.x=op.x;n.y=op.y;}
  }
  return validateGraph(next);
}
export class GraphHistory {
  constructor(g,limit=32){
    this.value=structuredClone(validateGraph(g));
    this.limit=limit;
    this.past=[];
    this.future=[];
  }
  edit(op){this.replace(editGraph(this.value,op));}
  replace(g){
    const next=structuredClone(validateGraph(g));
    this.past.push(this.value);
    if(this.past.length>this.limit)this.past.shift();
    this.future.length=0;
    this.value=next;
  }
  step(from,to){
    if(!from.length)return false;
    to.push(this.value);
    this.value=from.pop();
    return true;
  }
  undo(){return this.step(this.past,this.future);}
  redo(){return this.step(this.future,this.past);}
}

// Each output is compiled separately. Validate the whole document, including
// disconnected components, then emit each reachable operation exactly once.
const float=v=>v<0?'(-'+float(-v)+')':Number.isInteger(v)?v+'.0':String(v);
function literal(v){
  if(typeof v==='number')return float(v);
  const rgb=v.slice(1).match(/../g).map(h=>parseInt(h,16)/255);
  return 'vec3('+rgb.map(x=>float(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)).join(',')+')';
}
export function shader(g,channel){
  let plan=inspect(g);
  if(g.nodes.some(n=>n.type==='group')){
    for(const n of g.nodes)if(n.type==='group')g=unpack(g,n);
    plan=inspect(g);
  }
  const {output,sorted,byId}=plan;
  if(!Object.hasOwn(channels,channel)||!output.links[channel])throw Error('Connect a source to '+(channels[channel]??'the output')+'.');
  const root=output.links[channel],needed=new Set([root]);
  for(let i=sorted.length-1;i>=0;i--){
    if(needed.has(sorted[i].id))for(const id of Object.values(sorted[i].links))needed.add(id);
  }
  const names=new Map(),lines=[];
  let image=false,pattern=false,fields=false;
  const functions=new Set();
  for(const n of sorted){
    if(!needed.has(n.id))continue;
    const spec=registry[n.type],args={uv:'st'};
    for(const [key,v] of Object.entries(n.params))args[key]=literal(v);
    for(const [key,id] of Object.entries(n.links))args[key]=names.get(id);
    const name='v'+names.size;
    names.set(n.id,name);
    image||=n.type==='image';
    fields||=!!spec.fields;
    pattern||=Object.hasOwn(patterns,n.type);
    if(spec.glsl)functions.add(spec.glsl);
    if(Object.hasOwn(materialFields,n.type))functions.add(materialFields[n.type][2]);
    const type={color:'vec3',scalar:'float',uv:'vec2'}[spec.output];
    lines.push(type+' '+name+'=clamp('+spec.emit(args)+',-65536.0,65536.0);');
  }
  const color=registry[byId.get(root).type].output==='color';
  const body=lines.join('\n')+'\nreturn '+names.get(root)+';\n}';
  const result=channel==='normalMap'?
    'vec2 d=vec2(1.0/resolution,0.0); vec2 slope=vec2(evaluate(q-d)-evaluate(q+d),evaluate(q+d.yx)-evaluate(q-d.yx));'+
    'vec3 rgb=normalize(vec3(slope*resolution*0.005*'+float(output.params.relief)+',1.0))*0.5+0.5;':
    color?'vec3 rgb=toSRGB(evaluate(q));':'vec3 rgb=vec3(evaluate(q));';
  return {image,fields,order:[...names.keys()],source:library+(fields?weatherCode:'')+(pattern?patternCode:'')+[...functions].join('\n')+'\n'+(color?'vec3':'float')+' evaluate(vec2 st){\n'+body+
    '\nvoid main(){vec2 q=(gl_FragCoord.xy+origin)/resolution;'+result+'outPixel=vec4(clamp(rgb,0.0,1.0),1.0);}'};
}

const library=`#version 300 es
precision highp float;
precision highp int;
out vec4 outPixel;
uniform float resolution;
uniform vec2 origin;
uniform sampler2D photo;
uniform highp sampler2D meshFields;
float saturate(float a){return clamp(a,0.,1.);}
float safeDiv(float a,float b){return abs(b)<0.00001?0.:a/b;}
vec3 palette(float f,vec3 a,vec3 b,vec3 c,vec3 d,vec3 e,float steps){
  float t=saturate(f)*4.;
  if(steps>.5)t=floor(t+.5);
  if(t<1.)return mix(a,b,t);
  if(t<2.)return mix(b,c,t-1.);
  if(t<3.)return mix(c,d,t-2.);
  return mix(d,e,t-3.);
}
vec3 toSRGB(vec3 c){
  c=clamp(c,0.,1.);
  return mix(1.055*pow(c,vec3(1./2.4))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));
}
vec2 turn(vec2 p,vec2 freq,float angle){
  float a=radians(angle),c=cos(a),s=sin(a);
  return mat2(c,s,-s,c)*(p-.5)*freq+.5;
}
// Wrap integer lattice addresses before hashing, including negative neighbors.
float lattice(vec2 p,float period,float seed){
  uvec2 cell=uvec2(mod(p,period));
  uint h=cell.x*1597334677u ^ cell.y*3812015801u ^ uint(seed)*2798796415u;
  h=(h^(h>>16))*2246822519u;
  h=(h^(h>>13))*3266489917u;
  return float(h^(h>>16))/4294967295.;
}
float fbm(vec2 st,float period,float seed,int count,float gain){
  float sum=0.,weight=1.,total=0.;
  for(int i=0;i<6;i++){
    if(i>=count)break;
    vec2 p=fract(st)*period,k=floor(p),t=fract(p);
    t=t*t*t*(t*(t*6.-15.)+10.);
    float a=mix(lattice(k,period,seed),lattice(k+vec2(1,0),period,seed),t.x);
    float b=mix(lattice(k+vec2(0,1),period,seed),lattice(k+1.,period,seed),t.x);
    sum+=weight*mix(a,b,t.y);total+=weight;weight*=gain;period*=2.;seed+=1.;
  }
  return sum/total;
}
float cellular(vec2 st,float period,float seed){
  vec2 p=fract(st)*period;
  float d=1.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 k=floor(p)+vec2(i,j);
    vec2 delta=k+vec2(lattice(k,period,seed),lattice(k,period,seed+1.))-p;
    d=min(d,dot(delta,delta));
  }
  return sqrt(d);
}`;

const weatherCode=`// Field channels are unsigned normal change, unoccluded ray fraction, world
// up and coverage. Exposure separates worn ridges from dirt in crevices.
float weather(vec2 st,float freq,float seed,float amount,int kind){
  vec4 f=texture(meshFields,st);
  float edge=smoothstep(.02,.44,f.r),pocket=1.-f.g;
  float up=clamp(f.b*2.-1.,0.,1.);
  float n=fbm(st,freq,seed,4,.6);
  float grain=fbm(st,freq*4.,seed+19.,2,.48);
  float mask=0.;
  if(kind==0){
    mask=saturate(1.75*pocket+.12*(1.-up)+.24*edge*pocket)*(.48+.52*grain);
  }else if(kind==1){
    float wet=.47*pocket+.21*edge+.15*(1.-up);
    mask=smoothstep(.97-.38*amount,1.08-.38*amount,n+.22*(grain-.5)+wet);
  }else if(kind==2){
    mask=edge*f.g*smoothstep(.04,.64,.72*n+.28*grain);
  }else if(kind==3){
    vec2 q=vec2(st.x*3.+st.y,st.y*24.+st.x*2.);
    float score=fbm(q,freq,seed,2,.51);
    mask=smoothstep(.67,.82,score)*(.22+.78*edge)*f.g;
  }else{
    mask=up*up*(.28+.72*n)*(.6+.4*f.g);
  }
  return saturate(mask*amount*f.a);
}
`;
