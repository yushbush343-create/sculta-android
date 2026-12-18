export const defaults={seed:17,trees:60,spacing:.8,detail:48,credit:'',reference:[],brushes:[],
  nodes:[{id:'ridge',op:'noise',value:4},{id:'hill',op:'hill',value:2},
    {id:'land',op:'add',input:'ridge',other:'hill'}],output:'land'};

function range(n,lo,hi,label,integer=false){
  if(!Number.isFinite(n)||n<lo||n>hi||(integer&&!Number.isInteger(n))) throw Error(label+' must be '+lo+' to '+hi+'.');
  return n;
}
function name(id){
  if(typeof id!=='string'||!/^[a-zA-Z][\w-]{0,23}$/.test(id)) throw Error('Use short node names starting with a letter.');
  return id;
}
export function validate(o){
  if(!o||!Array.isArray(o.nodes)||!o.nodes.length||o.nodes.length>24) throw Error('Use 1 to 24 nodes.');
  const map=new Map(),nodes=[],active=new Set(),done=new Set();
  for(const n of o.nodes){
    const id=name(n.id),op=n.op;
    if(map.has(id)) throw Error('Duplicate node '+id);
    const item={id,op};
    switch(op){
      case 'noise':item.value=range(n.value,1,16,id,true);break;
      case 'scale':item.input=name(n.input);
        // Scale and hill both use a signed amplitude.
      case 'hill':item.value=range(n.value,-8,8,id);break;
      case 'add':item.input=name(n.input);item.other=name(n.other);break;
      case 'reference':break;
      default:throw Error('Use noise, hill, scale, add or reference.');
    }
    map.set(id,item);
  }
  function visit(id){
    if(active.has(id)) throw Error('Cycle at '+id+'. Remove a return link.');
    if(done.has(id)) return;
    const n=map.get(id);
    if(!n) throw Error('Missing node '+id);
    active.add(id);
    if(n.input) visit(n.input);
    if(n.other) visit(n.other);
    active.delete(id);done.add(id);nodes.push(n);
  }
  for(const id of map.keys()) visit(id);
  visit(name(o.output));
  if(!Array.isArray(o.reference)||![0,256].includes(o.reference.length)||
     (!o.reference.length&&nodes.some(n=>n.op==='reference'))) throw Error('Load a 16 × 16 height reference.');
  if(!Array.isArray(o.brushes)||o.brushes.length>128) throw Error('Undo a stroke before adding more than 128.');
  if(typeof o.credit!=='string'||o.credit.length>160) throw Error('Keep credits under 161 characters.');
  if(![24,48,96].includes(o.detail)) throw Error('Choose 24, 48 or 96 subdivisions.');
  return {nodes,output:o.output,credit:o.credit,detail:o.detail,seed:range(o.seed,0,2147483647,'Seed',true),
    trees:range(o.trees,0,500,'Trees',true),spacing:range(o.spacing,.1,10,'Spacing'),
    reference:o.reference.map(x=>range(x,0,1,'Reference')),
    brushes:o.brushes.map(b=>({x:range(b.x,0,1,'X'),y:range(b.y,0,1,'Y'),
      radius:range(b.radius,.01,1,'Radius'),height:range(b.height,-3,3,'Height')}))};
}

function noise(x,z,seed){
  const i=Math.floor(x),j=Math.floor(z);
  function hash(a,b){
    let n=Math.imul(a,374761393)^Math.imul(b,668265263)^Math.imul(seed,69069);
    n=Math.imul(n^(n>>>13),1274126177);
    return (n^(n>>>16))/2147483648;
  }
  const mix=(a,b,t)=>a+(b-a)*t*t*(3-2*t);
  return mix(mix(hash(i,j),hash(i+1,j),x-i),mix(hash(i,j+1),hash(i+1,j+1),x-i),z-j);
}
export function generate(input){
  const spec=validate(input),n=spec.detail,width=n+1,heights=[],values=new Map();
  for(let j=0;j<=n;j++) for(let i=0;i<=n;i++){
    const x=i/n,z=j/n;
    for(const node of spec.nodes){
      const {op,value,input,other}=node;
      let h;
      switch(op){
        case 'hill':h=value*Math.max(0,1-4*((x-.5)**2+(z-.5)**2))**2;break;
        case 'noise':h=noise(x*value,z*value,spec.seed);break;
        case 'reference':h=spec.reference[Math.round(z*15)*16+Math.round(x*15)];break;
        case 'scale':h=values.get(input)*value;break;
        case 'add':h=values.get(input)+values.get(other);break;
      }
      values.set(node.id,h);
    }
    let y=values.get(spec.output);
    for(const b of spec.brushes) y+=b.height*Math.max(0,1-Math.hypot(x-b.x,z-b.y)/b.radius)**2;
    if(Math.abs(y)>16) throw Error('Terrain exceeds ±16 units. Reduce scale or undo a stroke.');
    heights.push(y);
  }
  let state=spec.seed;
  const points=[];
  for(let tries=0;tries<spec.trees*15&&points.length<spec.trees;tries++){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    const index=Math.floor(state/4294967296*heights.length);
    const x=(index%width/n-.5)*12,z=(Math.floor(index/width)/n-.5)*12;
    if(points.every(p=>(x-p.x)**2+(z-p.z)**2>=spec.spacing**2)) points.push({x,z,index,y:heights[index]});
  }
  return {spec,width,heights,points};
}

// Read-only MCP analysis. Return a graph the user can paste into Preview graph.
export function plan(input,json){
  const base=validate(input??defaults);
  const edits=JSON.parse(json??'{}');
  const allowed=['nodes','output','trees','seed','detail','spacing'];
  if(!edits||typeof edits!=='object'||Array.isArray(edits)||Object.keys(edits).some(k=>!allowed.includes(k)))
    throw Error('Change only '+allowed.join(', '));
  const {spec,heights,points}=generate({...base,...edits});
  const suggestions=[];
  if(points.length<spec.trees) suggestions.push('Reduce spacing or request fewer trees.');
  const low=Math.min(...heights),high=Math.max(...heights);
  if(high-low>6) suggestions.push('Reduce hill height or scale before scattering vegetation.');
  if(spec.detail===96) suggestions.push('Try 48 subdivisions for a lighter preview.');
  return {graph:{nodes:spec.nodes,output:spec.output},seed:spec.seed,trees:spec.trees,spacing:spec.spacing,
    detail:spec.detail,placed:points.length,heightRange:[low,high],strokes:spec.brushes.length,
    reference:!!spec.reference.length,suggestions};
}
