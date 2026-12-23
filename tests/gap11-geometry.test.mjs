import test from 'node:test';
import assert from 'node:assert/strict';
import {box,transform,validateGeometry,join,repeat} from '../app/src/main/assets/js/pg-geometry.mjs';
test('box topology and finite UVs',()=>{ const g=box({width:2,height:3,depth:4});const p=g.parts[0]; assert.equal(p.indices.length,36); assert.doesNotThrow(()=>validateGeometry(g)); assert.equal(p.uv.length,p.positions.length/3*2);});
test('join and mirrored transform preserve arrays without mutation',()=>{const a=box({width:2}); const b=transform(a,{scale:[-2,1,1],translation:[5,0,0]}); assert.deepEqual(b.parts[0].uv,a.parts[0].uv); assert.notDeepEqual(b.parts[0].positions,a.parts[0].positions); assert.equal(join(a,b).parts.length,2); assert.equal(repeat(a,{count:4,offset:[0,2,0]}).parts.length,4);});
test('reject malformed triangulation and runaway repeat',()=>{assert.throws(()=>validateGeometry({parts:[{positions:new Float32Array([0,0,0,1,0,0,2,0,0]),indices:new Uint32Array([0,1,2])}]}),/degenerate/i);assert.throws(()=>repeat(box(),{count:1000000}));});
import {sphere,cylinder,grid,revolve,loft,sweep,subdivide,displace,setMaterial,booleanMesh,extrude, inset,bevel,deleteFaces,splitConnected,distributePoints,instancePoints} from '../app/src/main/assets/js/pg-geometry.mjs';
import {geometryNodes} from '../app/src/main/assets/js/pg-geometry-nodes.mjs';
const signedVolume=g=>g.parts.reduce((total,p)=>{for(let k=0;k<p.indices.length;k+=3){const [a,b,c]=p.indices.slice(k,k+3).map(x=>x*3),q=p.positions;total+=(q[a]*(q[b+1]*q[c+2]-q[b+2]*q[c+1])+q[a+1]*(q[b+2]*q[c]-q[b]*q[c+2])+q[a+2]*(q[b]*q[c+1]-q[b+1]*q[c]))/6}return total},0);
test('primitive winding and dimensions',()=>{assert.ok(Math.abs(signedVolume(box({width:2,height:3,depth:4}))-24)<1e-5);assert.ok(signedVolume(sphere({radius:2}))>30);assert.ok(signedVolume(cylinder({radius:1,height:2}))>6);assert.equal(grid({segmentsX:3,segmentsZ:2}).parts[0].indices.length,36)});
test('loft with caps, sweep along curved path',()=>{let g=loft({sections:[[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],[[0,2,0],[1,2,0],[1,2,1],[0,2,1]]]});assert.ok(Math.abs(signedVolume(g)-2)<1e-5);assert.doesNotThrow(()=>validateGeometry(sweep({path:[[0,0,0],[0,2,0],[2,3,0]],radius:.25})));});
test('subdivide and displace preserve material, UVs and input',()=>{const a=setMaterial(grid({segmentsX:2,segmentsZ:2}),{material:'stone',color:[.2,.3,.4]});const b=displace(subdivide(a),{seed:77});assert.equal(b.parts[0].indices.length,a.parts[0].indices.length*4);assert.equal(b.parts[0].material,'stone');assert.deepEqual(b,displace(subdivide(a),{seed:77}));assert.notDeepEqual(b,displace(subdivide(a),{seed:78}));assert.ok(a.parts[0].positions.every((v,i)=>i%3!==1||v===0));});
test('real boolean overlap and empty intersection',async()=>{const a=box({width:2,height:2,depth:2}),b=transform(a,{translation:[1,0,0]}); const c=await booleanMesh(a,b,{operation:'intersect'});assert.ok(Math.abs(signedVolume(c)-4)<1e-4);assert.deepEqual((await booleanMesh(a,transform(a,{translation:[10,0,0]}),{operation:'intersect'})).parts,[]);});
test('face operations and point instancing generate real geometry',()=>{const a=grid({segmentsX:1,segmentsZ:1});assert.equal(extrude(a,{faces:[0,1],distance:1}).parts[0].indices.length,36);assert.equal(inset(a,{faces:[0],distance:.1}).parts[0].indices.length,24);assert.equal(deleteFaces(a,{faces:[0]}).parts[0].indices.length,3);const p=distributePoints(a,{count:5,seed:2});assert.equal(p.length,15);assert.deepEqual(p,distributePoints(a,{count:5,seed:2}));assert.equal(instancePoints(box(),p).parts.length,5);});
test('node registry uses actual operations and typed ports',async()=>{const cube=await geometryNodes.box.run({params:{width:2},inputs:{},seed:2});assert.equal(cube.geometry.parts[0].indices.length,36);const o=await geometryNodes.repeat.run({params:{count:3},inputs:{geometry:cube.geometry}});assert.equal(o.geometry.parts.length,3);});
test('vertex color attribute is cloned and interpolated; unsupported edits reject',()=>{const a=grid({segmentsX:1,segmentsZ:1}),p=a.parts[0];p.colors=new Float32Array([1,0,0,0,1,0,0,0,1,1,1,1]);const b=transform(a);b.parts[0].colors[0]=0;assert.equal(p.colors[0],1);const c=subdivide(a).parts[0];assert.equal(c.colors.length,c.positions.length);assert.ok(Array.from(c.colors).includes(.5));assert.throws(()=>extrude(a),/attribute/i);});
test('scalar connections can drive primitive dimensions and transforms',async()=>{const {evaluateGraph}=await import('../app/src/main/assets/js/pg-runtime.mjs');const graph={version:1,seed:12,nodes:[{id:'v',type:'scalar',params:{value:2}},{id:'b',type:'box',params:{depth:1,height:1}}],edges:[{from:['v','value'],to:['b','width']}],output:['b','geometry']};assert.ok(Math.abs(signedVolume(evaluateGraph(graph,geometryNodes))-2)<1e-6);});
test('sphere seam and poles use analytic smooth normals',()=>{const p=sphere({segments:16,rings:8}).parts[0],n=p.normals;for(let i=0;i<n.length;i+=3){const length=Math.hypot(...n.slice(i,i+3));assert.ok(Math.abs(length-1)<1e-5);assert.ok(Math.abs(n[i]-2*p.positions[i])<1e-5)}});
test('instance collection is compact until explicit realization and gets unique points',()=>{const a=box(),p=distributePoints(grid(),{count:8,seed:9}),i=geometryNodes.instances.run({inputs:{geometry:a,points:p}}).instances;assert.equal(i.source.parts.length,1);assert.equal(i.points.length,24);const r=geometryNodes.realizeInstances.run({inputs:{instances:i}}).geometry;assert.equal(r.parts.length,8);});
test('spatial fields drive displacement by position and curve sockets drive sweep',()=>{const source=grid({segmentsX:1,segmentsZ:1});const field={type:'scalar',sample:({position})=>position[0]};const g=geometryNodes.fieldDisplace.run({inputs:{geometry:source,field},params:{amplitude:2}}).geometry;assert.ok(g.parts[0].positions[1]===-1);const curve=geometryNodes.curve.run({params:{points:[[0,0,0],[0,1,0],[1,2,0]]}}).curve;assert.ok(geometryNodes.sweep.run({params:{},inputs:{curve}}).geometry.parts[0].indices.length>0)});
import {validateTopology,cleanupGeometry,selectFaces,paintField,iterateGeometry} from '../app/src/main/assets/js/pg-geometry.mjs';
test('topology check welds UV seams but detects duplicate/winding/nonmanifold/disconnected fans',()=>{
 assert.deepEqual(validateTopology(box(),{closed:true}).boundaryEdges,0);
 assert.throws(()=>validateTopology(grid(),{closed:true}),/boundary/i);
 const a={parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0,0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2,3,4,5])}]};assert.throws(()=>validateTopology(a),/duplicate/i);
 const b={parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0,0,-1,0]),indices:new Uint32Array([0,1,2,0,1,3])}]};assert.throws(()=>validateTopology(b),/winding/i);
 const c={parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0,-1,0,0,0,-1,0]),indices:new Uint32Array([0,1,2,0,3,4])}]};assert.throws(()=>validateTopology(c),/fan/i);
});
test('cleanup removes duplicates, degenerates and unused vertices, retaining UV/color',()=>{const p=grid({segmentsX:1,segmentsZ:1}).parts[0];p.colors=new Float32Array(12).fill(.4);p.indices=new Uint32Array([...p.indices,0,0,0,...p.indices.slice(0,3)]);const q=cleanupGeometry({parts:[p]}).parts[0];assert.equal(q.indices.length,6);assert.equal(q.colors.length,q.positions.length);assert.equal(q.uv.length,q.positions.length/3*2);assert.equal(q.colors[0],p.colors[0]);});
test('field comparison drives face selection and materialized vertex paint',()=>{const src=grid({segmentsX:2,segmentsZ:1});const axis=geometryNodes.positionField.run({params:{axis:0}}).field;const math=geometryNodes.mathField.run({inputs:{a:axis},params:{operation:'multiply',constant:2}}).field;const selection=geometryNodes.compareField.run({inputs:{a:math},params:{operation:'greater',constant:0}}).field;
 assert.equal(selectFaces(src,selection).parts[0].indices.length,6);const colors=paintField(src,axis,{minimum:-.5,maximum:.5}).parts[0].colors;assert.equal(colors[0],0);assert.equal(colors[6],1);
});
test('bounded iterative transform changes scale and angle on every pass',()=>{const a=iterateGeometry(box(),{count:3,offset:[1,0,0],rotation:[0,90,0],scale:[.5,1,1]});assert.equal(a.parts.length,3);assert.ok(a.parts[2].positions.every(Number.isFinite));assert.ok(Math.abs(signedVolume(a)-1.75)<1e-5);assert.throws(()=>iterateGeometry(box(),{count:1000}),/Count/);});
test('loft closes a concave planar L section with exact cap area and rejects crossings',async()=>{
 const {loft,validateTopology}=await import('../app/src/main/assets/js/pg-geometry.mjs');
 const path=[[0,0],[3,0],[3,1],[1,1],[1,3],[0,3]];
 const shape=loft({sections:[path.map(([x,z])=>[x,0,z]),path.map(([x,z])=>[x,2,z])],caps:true});
 const {positions:p,indices:i}=shape.parts[0];let area=0;
 for(let k=0;k<i.length;k+=3){const [a,b,c]=Array.from(i.slice(k,k+3),v=>v*3);if([a,b,c].every(v=>p[v+1]===0))area+=Math.abs((p[b]-p[a])*(p[c+2]-p[a+2])-(p[b+2]-p[a+2])*(p[c]-p[a]))/2;}
 assert.equal(area,5);
 assert.throws(()=>loft({sections:[[[0,0,0],[1,0,1],[1,0,0],[0,0,1]],[[0,1,0],[1,1,1],[1,1,0],[0,1,1]]]}),/cap|polygon|cross/i);
});
test('CSG preserves interpolated RGB channels and UV on compatible colored solids',async()=>{
 const a=box({width:2,height:2,depth:2}),b=transform(a,{translation:[1,0,0]});
 for(const g of [a,b])for(const p of g.parts){
  p.colors=new Float32Array(p.positions.length);
  for(let i=0;i<p.positions.length;i+=3){p.colors[i]=(p.positions[i]+1)/3;p.colors[i+1]=.4;p.colors[i+2]=.6;}
 }
 const c=await booleanMesh(a,b,{operation:'intersect'});
 assert.ok(Math.abs(signedVolume(c)-4)<1e-4);assert.equal(c.parts[0].colors.length,c.parts[0].positions.length);
 for(let i=0;i<c.parts[0].colors.length;i+=3){assert.ok(Math.abs(c.parts[0].colors[i]-(c.parts[0].positions[i]+1)/3)<1e-5);assert.ok(Math.abs(c.parts[0].colors[i+1]-.4)<1e-5);}
});
test('CSG retains original face material runs across intersect and difference, with closed result',async()=>{
 const a=setMaterial(box({width:2,height:2,depth:2}),{material:'redStone',color:[.8,.2,.1]});
 const b=setMaterial(transform(box({width:2,height:2,depth:2}),{translation:[1,0,0]}),{material:'blueStone',color:[.1,.2,.8]});
 for(const operation of ['intersect','subtract']){
  const c=await booleanMesh(a,b,{operation});
  assert.ok(Math.abs(signedVolume(c)-4)<1e-4);
  assert.deepEqual(c.parts.map(p=>p.material).sort(),['blueStone','redStone']);
  assert.equal(validateTopology(c,{closed:true}).boundaryEdges,0);
  for(const p of c.parts){assert.equal(p.uv.length,p.positions.length/3*2);assert.deepEqual(p.color,p.material==='redStone'?[.8,.2,.1]:[.1,.2,.8]);}
 }
 assert.equal(a.parts[0].material,'redStone');assert.equal(b.parts[0].material,'blueStone');
});
test('all-convex bevel supports intersecting cube edge junctions, bounded width and UVs',()=>{
 const original=box({width:2,height:2,depth:2});
 const c=bevel(original,{mode:'allConvex',width:.2});
 assert.ok(signedVolume(c)<8&&signedVolume(c)>7);
 assert.ok(c.parts[0].indices.length>original.parts[0].indices.length);
 assert.equal(validateTopology(c,{closed:true,tolerance:1e-6}).boundaryEdges,0);
 assert.equal(c.parts[0].uv.length,c.parts[0].positions.length/3*2);
 assert.throws(()=>bevel(original,{mode:'allConvex',width:1.1}),/width/i);
 assert.throws(()=>bevel(grid(),{mode:'allConvex',width:.1}),/closed|boundary/i);
});
test('convex bevel preserves nonuniform transformed cube dimensions and arbitrary orientation',()=>{
 const original=transform(box({width:2,height:3,depth:5}),{rotation:[21,37,-13],translation:[11,2,3]});
 const c=bevel(original,{mode:'allConvex',width:.1});
 assert.ok(signedVolume(c)>28&&signedVolume(c)<30);
 assert.equal(validateTopology(c,{closed:true,tolerance:1e-5}).boundaryEdges,0);
 for(const x of c.parts[0].uv)assert.ok(Number.isFinite(x));
});
