// Legacy landscape JSON has no version. Its normalized recipe is retained
// verbatim under a single typed terrain adapter node, including brush/reference
// metadata and exact old height/seed/scatter semantics.
import {validate,generate} from './landscape-core.mjs';

export const legacyRegistry=Object.freeze({
 legacyTerrain:{label:'Legacy terrain recipe',inputs:{},outputs:{out:'heightfield'},run:({params,graphSeed})=>({out:generate({...params.spec,seed:graphSeed})})},
 legacyHeightfield:{label:'Legacy heightfield converter',inputs:{terrain:'heightfield'},outputs:{out:'heightfield'},run:({inputs})=>({out:standardField(inputs.terrain)})},
 legacyGeometry:{label:'Legacy terrain and trees',inputs:{terrain:'heightfield'},outputs:{out:'geometry'},run:({inputs})=>({out:legacyMesh(inputs.terrain)})}
});
export function legacyToGraph(spec){
 const old=validate(spec);
 return {version:1,seed:old.seed,nodes:[{id:'landscape',type:'legacyTerrain',x:0,y:0,params:{spec:old}}],edges:[],output:['landscape','out']};
}
export function graphToLegacy(graph){
 const terrain=graph?.nodes?.find(n=>n.type==='legacyTerrain');
 if(graph?.version!==1||!terrain||graph.nodes.filter(n=>n.type==='legacyTerrain').length!==1)throw Error('Graph does not contain an unambiguous legacy terrain recipe.');
 return validate({...terrain.params.spec,seed:graph.seed});
}

function standardField(terrain){
 if(!terrain?.spec||!Array.isArray(terrain.heights)||!Array.isArray(terrain.points))throw Error('Expected original legacy terrain output.');
 return {width:terrain.width,height:terrain.width,origin:[-6,-6],spacing:12/(terrain.width-1),heights:Float32Array.from(terrain.heights),fields:{},seaLevel:-16,
 metadata:{legacyRecipe:terrain.spec,legacyPoints:terrain.points}};
}
function legacyMesh(terrain){
 const {width,spacing,heights}=standardField(terrain),positions=new Float32Array(heights.length*3),uv=new Float32Array(heights.length*2),indices=new Uint32Array((width-1)**2*6);
 for(let j=0;j<width;j++)for(let i=0;i<width;i++){const k=j*width+i;positions.set([i*spacing-6,heights[k],j*spacing-6],k*3);uv.set([i/(width-1),1-j/(width-1)],k*2);}
 let at=0;
 for(let j=0;j<width-1;j++)for(let i=0;i<width-1;i++){const a=j*width+i,b=a+width,c=b+1,d=a+1;indices.set([a,b,d,b,c,d],at);at+=6;}
 const parts=[{positions,indices,uv,material:'terrain',color:[0.596,0.678,0.455]}],tiles=new Map();
 // Match actual legacy terrain tree placement, cone profile, tile batching
 // and original triangle order exactly; do not claim synthesized foliage.
 for(const {x,y,z,index} of terrain.points){
   const key=Math.min(3,Math.floor((x+6)/3))+4*Math.min(3,Math.floor((z+6)/3));
   if(!tiles.has(key))tiles.set(key,[]);const vertices=tiles.get(key),r=.15+(index%5)*.02;
   for(let i=0;i<6;i++){const edge=k=>[x+r*Math.cos(k*Math.PI/3),y-.08,z+r*Math.sin(k*Math.PI/3)];vertices.push(...edge(i),x,y+4*r,z,...edge(i+1),...edge(i),...edge(i+1),x,y-.08,z);}
 }
 for(const vertices of tiles.values())parts.push({positions:Float32Array.from(vertices),indices:Uint32Array.from({length:vertices.length/3},(_,i)=>i),material:'legacyTrees',color:[.129,.369,.278]});
 return {parts,metadata:{legacyRecipe:terrain.spec}};
}
export function legacyToGeometryGraph(spec){
 const graph=legacyToGraph(spec);
 graph.nodes.push({id:'bake',type:'legacyGeometry',x:260,y:0,params:{}});
 graph.edges.push({from:['landscape','out'],to:['bake','terrain']});
 graph.output=['bake','out'];
 return graph;
}
