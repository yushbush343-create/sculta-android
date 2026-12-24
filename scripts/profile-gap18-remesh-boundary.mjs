import {readFile} from 'node:fs/promises';
import {loadSculta} from '../app/src/main/assets/engine/sculta-edge.mjs';
import {runRemesh} from '../app/src/main/assets/js/remesh-core.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
const engine=await loadSculta(new Response(await readFile(new URL('../app/src/main/assets/engine/sculta.wasm',import.meta.url))));
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
const mesh=new T.SphereGeometry(1,32,24);
const p={positions:mesh.attributes.position.array,indices:mesh.index.array};
const rows={obj:[],glb:[]};
for(const transport of ['obj','glb'])runRemesh(engine,[p],16,20000,false,{transport});
let reference;
for(let i=0;i<5;i++)for(const transport of i%2?['glb','obj']:['obj','glb']){
 const start=performance.now(),r=runRemesh(engine,[p],16,20000,false,{transport});
 rows[transport].push({...r.boundary,elapsedMs:performance.now()-start});
 if(!reference)reference=r;
 if(!r.indices.every((v,k)=>v===reference.indices[k])||r.indices.length!==reference.indices.length||r.positions.length!==reference.positions.length||!r.positions.every((v,k)=>Object.is(v,reference.positions[k])))throw Error('Transport output diverged');
}
const results=Object.fromEntries(Object.entries(rows).map(([key,r])=>[key,Object.fromEntries(Object.keys(r[0]).filter(k=>k!=='transport').map(k=>[k,median(r.map(x=>x[k]))]))]));
console.log(JSON.stringify({sourceVertices:p.positions.length/3,sourceTriangles:p.indices.length/3,outputTriangles:reference.indices.length/3,results,exactOutput:true},null,2));
