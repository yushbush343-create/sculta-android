// Reproducible offline Gap14 → native mesh → Gap11 Roblox package benchmark.
// No account, server, remote asset IDs or Studio interaction.
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {generateParametricMesh} from '../app/src/main/assets/js/ai-generate.mjs';
import {createAiMesh} from '../app/src/main/assets/js/ai-mesh-result.mjs';
import {projectMaterialIds} from '../app/src/main/assets/js/project-material-groups.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';
import {createProceduralRobloxPackage} from '../app/src/main/assets/js/pg-roblox.mjs';
const out=resolve(process.argv[2]??'/tmp/g14/r8-geometry');
await mkdir(out,{recursive:true});
const names=['small stone house','autumn oak tree','ceramic vase','brass lantern'];
const expected=[{vertices:7098,triangles:3548,parts:9},{vertices:4820,triangles:6972,parts:15},{vertices:3526,triangles:6720,parts:14},{vertices:748,triangles:816,parts:3}];
const reports=[];
for(const [id,prompt] of names.entries()){
 const generated=generateParametricMesh({prompt,seed:11+id,width:3,height:4,depth:2,style:'realistic'});
 const mesh=createAiMesh(generated.data,T),root=new T.Group();
 root.add(mesh);const g=mesh.geometry,slots=Array.isArray(mesh.material)?mesh.material:[mesh.material],labels=projectMaterialIds(mesh);
 const report=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
 assert.equal(generated.metrics.vertices,expected[id].vertices);assert.equal(generated.metrics.triangles,expected[id].triangles);
 assert.equal(new Set(g.index.array).size,g.attributes.position.count);assert.deepEqual(report.errors,[]);assert.ok(!report.warnings.some(w=>/non-unit normals/.test(w)));
 const parts=slots.map((m,slot)=>{
  const source=[],used=new Map();
  for(let f=0;f<g.index.count/3;f++)if((labels?.[f]??0)===slot)for(let k=0;k<3;k++){
   const id=g.index.getX(f*3+k);if(!used.has(id))used.set(id,used.size);source.push(used.get(id));
  }
  const pack=(attr,n)=>Float32Array.from([...used.keys()].flatMap(i=>Array.from({length:n},(_,k)=>attr.getComponent(i,k))));
  return {name:m.name,positions:pack(g.attributes.position,3),normals:pack(g.attributes.normal,3),indices:Uint32Array.from(source),
    ...(g.attributes.uv?{uv:pack(g.attributes.uv,2)}:{}),...(g.attributes.color?{colors:pack(g.attributes.color,3)}:{}),
    material:{name:m.name,color:m.color.toArray(),metalness:m.metalness,roughness:m.roughness}};
 });
 // The tight split deliberately exercises multi-part export even below 20k.
 const options={name:prompt,studsPerUnit:1/.28,maxTriangles:500};
 const payload={parts,metadata:{provider:generated.origin.provider,seed:generated.origin.seed,settings:generated.origin.settings}};
 const pkg=createProceduralRobloxPackage(payload,options);
 assert.deepEqual(pkg.bytes,createProceduralRobloxPackage(payload,options).bytes);
 assert.equal(pkg.manifest.parts.reduce((a,p)=>a+p.triangles,0),generated.metrics.triangles);
 assert.ok(pkg.manifest.parts.every(p=>p.triangles<=500));assert.equal(pkg.manifest.parts.length,expected[id].parts);
 assert.match(pkg.manifest.verification,/not performed/);
 assert.equal(pkg.manifest.parts.reduce((a,p)=>a+p.degenerateTriangles,0),0);
 const leaf=prompt.replaceAll(' ','-');
 await writeFile(resolve(out,leaf+'.zip'),pkg.bytes);await writeFile(resolve(out,leaf+'.glb'),pkg.glb);
 reports.push({name:prompt,sourceTriangles:generated.metrics.triangles,sourceVertices:generated.metrics.vertices,parts:pkg.manifest.parts.length,materials:slots.length,largestPart:Math.max(...pkg.manifest.parts.map(p=>p.triangles)),bytes:pkg.bytes.byteLength,preflight:{errors:report.errors,warnings:report.warnings},studioChecked:false});
 mesh.geometry.dispose();slots.forEach(m=>m.dispose());
}
await writeFile(resolve(out,'gap14-roblox-package-report.json'),JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports));
