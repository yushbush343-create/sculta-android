// Declarative custom geometry-node group for the existing heightfield graph.
// A single scalar height input/output becomes editable ordinary terrain nodes.
import {validateJsonData} from './gap1519-contract.mjs';
import {validate,generate,defaults} from './landscape-core.mjs';
const clean=v=>validateJsonData(v,{maxBytes:16384,maxDepth:8,maxNodes:512});
const validId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,23}$/i.test(v);
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function invalid(){throw Error('Invalid terrain node group.');}
export function validateTerrainNode(input){
 const g=clean(input);
 if(!fields(g,['type','title','input','members','output'])||g.type!=='terrain-group'||typeof g.title!=='string'||!g.title.trim()||g.title.trim()!==g.title||g.title.length>32||!validId(g.input)||!validId(g.output)||!Array.isArray(g.members)||!g.members.length||g.members.length>8)invalid();
 const rows=new Map();for(const n of g.members){
   if(!n||!validId(n.id)||n.id===g.input||rows.has(n.id))invalid();
   const keys={noise:['id','op','value'],hill:['id','op','value'],scale:['id','op','input','value'],add:['id','op','input','other']}[n.op];
   if(!Array.isArray(keys)||!fields(n,keys))invalid();rows.set(n.id,n);
 }
 const used=new Set(),active=new Set();
 function visit(x){if(active.has(x))throw Error('Cycle in terrain node group.');if(used.has(x))return;used.add(x);if(x===g.input)return;const n=rows.get(x);if(!n)invalid();active.add(x);for(const p of ['input','other'])if(n[p]!==undefined)visit(n[p]);active.delete(x);}
 visit(g.output);if(!used.has(g.input)||used.size!==rows.size+1)invalid();
 // Reuse native graph validation and numeric bounds; dummy input is a hill.
 validate({...defaults,trees:0,reference:[],brushes:[],nodes:[{id:g.input,op:'hill',value:0},...g.members],output:g.output});return g;
}
export function expandTerrainNode(input,group){
 const g=validateTerrainNode(group),base=validate(input);
 if(base.nodes.length+g.members.length>24)throw Error('Terrain node quota: expanded graph exceeds 24 nodes.');
 const used=new Set(base.nodes.map(n=>n.id)),names=new Map([[g.input,base.output]]);let seq=1;
 for(const n of g.members){let id;do{id='addon'+seq++;}while(used.has(id));used.add(id);names.set(n.id,id);}
 const members=g.members.map(n=>({...n,id:names.get(n.id),...(n.input!==undefined?{input:names.get(n.input)}:{}),...(n.other!==undefined?{other:names.get(n.other)}:{})}));
 // Validate the exact expanded recipe, including finite heights and placement,
 // before the editor publishes it or records undo history.
 const next={...base,nodes:[...base.nodes,...members],output:names.get(g.output)};return generate(next).spec;
}
