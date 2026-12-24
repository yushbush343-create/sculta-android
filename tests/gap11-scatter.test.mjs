import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scatterPoints,realizeFoliage} from '../app/src/main/assets/js/pg-scatter.mjs';
const field=(fn=()=>0)=>{const width=33,height=33,spacing=1,origin=[-16,-16];return {width,height,spacing,origin,heights:Float32Array.from({length:width*height},(_,i)=>fn(i%width-16,Math.floor(i/width)-16))}};
test('seeded world point ids reproduce across chunks and minimum spacing',()=>{
 const h=field(),p={spacing:1.5,density:1,maxPoints:1000},a=scatterPoints(h,p,8);
 assert.ok(a.length>30);assert.deepEqual(a,scatterPoints(h,p,8));assert.notDeepEqual(a,scatterPoints(h,p,9));
 const left=scatterPoints(h,{...p,bounds:[-16,-16,0,16]},8),right=scatterPoints(h,{...p,bounds:[0,-16,16,16]},8);
 const ids=a=>a.map(p=>p.id).sort();assert.deepEqual(ids(a),ids([...left,...right]));
 for(let i=0;i<a.length;i++)for(let j=0;j<i;j++)assert.ok(Math.hypot(a[i].x-a[j].x,a[i].z-a[j].z)>=1.5-1e-8);
});
test('altitude, slope, masks, species and path exclusions act on actual points',()=>{
 const h=field((x,z)=>x<0?x*2:2); h.fields={mask:Float32Array.from(h.heights,(_,i)=>Math.floor(i/33)<16?0:1)};
 const a=scatterPoints(h,{spacing:1,density:1,minAltitude:0,maxAltitude:3,maxSlope:15,weights:{pine:1,fern:0},exclusions:[{kind:'path',points:[[3,0],[3,16]],width:3}],maxPoints:1000},3);
 assert.ok(a.length>4);for(const p of a){assert.equal(p.species,'pine');assert.ok(p.x>=0&&p.z>=-1);assert.ok(Math.abs(p.x-3)>=1.5);assert.ok(p.y>=0&&p.y<=3);}
 assert.equal(scatterPoints(h,{density:0},2).length,0);
});
test('manual exclusions/overrides deterministic and durable',()=>{
 const h=field(),p={spacing:2,density:1,maxPoints:1000},a=scatterPoints(h,p,1),first=a[0];
 const b=scatterPoints(h,{...p,overrides:[{id:first.id,remove:true},{id:'hand',x:1,z:1,species:'flower'}]},1);
 assert.ok(!b.some(p=>p.id===first.id));assert.equal(b.find(p=>p.id==='hand').species,'flower');
 assert.ok(b.every(p=>p.id==='hand'||Math.hypot(p.x-1,p.z-1)>=2-1e-8));
});
test('realize actual foliage transformed to requested ground with bounded budgets',()=>{
 const p=[{id:'a',x:20,y:10,z:30,species:'grass',scale:1,rotation:0},{id:'b',x:-20,y:12,z:-30,species:'pine',scale:.5,rotation:2}];
 const a=realizeFoliage(p,{lod:1},5);
 assert.ok(a.parts.length);assert.equal(a.metadata.placed,2);
 const lo=Math.min(...a.parts.flatMap(p=>[...p.positions].filter((_,i)=>i%3===0))),hi=Math.max(...a.parts.flatMap(p=>[...p.positions].filter((_,i)=>i%3===0)));
 assert.ok(lo<-19&&hi>19);
 assert.throws(()=>realizeFoliage(p,{maxTriangles:5},1),/budget/i);
 assert.throws(()=>scatterPoints(field(),{spacing:0},1));
 assert.throws(()=>scatterPoints(field(),{},1,{aborted:true}),/abort/i);
});
test('ecosystem placements turn actual terrain species and heights into geometry',async()=>{
 const {ecosystemFoliage}=await import('../app/src/main/assets/js/pg-scatter.mjs');
 const h=field();h.placements=['tree','cactus','alpine','shrub','grass'].map((species,i)=>({species,index:i,x:i*2,y:3,z:1,scale:1}));
 const a=ecosystemFoliage(h,{lod:2},8);assert.equal(a.metadata.placed,5);
 assert.ok(a.parts.some(p=>p.material==='cactus'));assert.ok(a.parts.some(p=>p.material==='bark'));
});
test('compact foliage instances reproduce baked placement transforms within 20k part budget',async()=>{
 const {buildFoliageInstances,realizeFoliageInstances}=await import('../app/src/main/assets/js/pg-scatter.mjs');
 const p=Array.from({length:24},(_,i)=>({id:String(i),x:i*2,y:i%3,z:5,species:'pine',scale:.7+i*.01,rotation:i*.2}));
 const a=buildFoliageInstances(p,{lod:2,variants:2},22);
 assert.ok(a.groups.length<=6);assert.equal(a.placed,24);
 assert.ok(a.groups.every(g=>g.matrices instanceof Float32Array&&g.matrices.length%16===0));assert.deepEqual(a,buildFoliageInstances(p,{lod:2,variants:2},22));
 const b=realizeFoliageInstances(a,{maxTriangles:80000});
 assert.ok(b.parts.every(p=>p.indices.length/3<=20000));assert.equal(b.metadata.placed,24);
 const vertices=b.parts.flatMap(p=>[...p.positions].filter((_,i)=>i%3===0));
 assert.ok(Math.min(...vertices)<1&&Math.max(...vertices)>45);
 const baked=b.parts.reduce((n,p)=>n+p.positions.byteLength+p.indices.byteLength+p.uv.byteLength,0),
 compact=a.groups.reduce((n,g)=>n+g.prototype.positions.byteLength+g.prototype.indices.byteLength+g.prototype.uv.byteLength+g.matrices.byteLength,0);
 assert.ok(compact<baked*.2);
 assert.throws(()=>realizeFoliageInstances(a,{maxTriangles:1}),/budget/);
});
