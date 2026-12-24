import test from 'node:test';
import assert from 'node:assert/strict';
import {architectureNodes} from '../app/src/main/assets/js/pg-architecture.mjs';
import {cityNodes} from '../app/src/main/assets/js/pg-city.mjs';
import {layoutNodes} from '../app/src/main/assets/js/pg-layout.mjs';
const run=(nodes,name,params={},inputs={},seed=23)=>nodes[name].run({params,inputs,seed}).geometry;
function valid(g){assert(g.parts.length);for(const p of g.parts){assert(p.positions instanceof Float32Array);assert(p.indices instanceof Uint32Array);assert(p.positions.every(Number.isFinite));assert(p.indices.every(i=>i<p.positions.length/3));assert.equal(p.indices.length%3,0);assert.equal(p.uv.length,p.positions.length/3*2);for(let i=0;i<p.indices.length;i+=3){let a=p.indices[i]*3,b=p.indices[i+1]*3,c=p.indices[i+2]*3;let d=[0,1,2].map(k=>p.positions[b+k]-p.positions[a+k]),e=[0,1,2].map(k=>p.positions[c+k]-p.positions[a+k]);assert(Math.hypot(d[1]*e[2]-d[2]*e[1],d[2]*e[0]-d[0]*e[2],d[0]*e[1]-d[1]*e[0])>1e-9)}}}
test('building geometry includes actual segmented openings and floor count',()=>{let g=run(architectureNodes,'building',{width:12,depth:9,floors:2,windows:3});valid(g);assert.equal(g.metadata.floors,2);assert(g.metadata.openings.some(o=>o.kind==='door'));assert(g.metadata.openings.filter(o=>o.kind==='window').length>=12);assert(g.parts.some(p=>p.material==='roof'));assert.deepEqual(g,run(architectureNodes,'building',{width:12,depth:9,floors:2,windows:3}));assert.notDeepEqual(g,run(architectureNodes,'building',{width:12,depth:9,floors:2,windows:3},{},24))});
test('layout is connected, furniture stays inside each room',()=>{let g=run(layoutNodes,'floorPlan',{rooms:6,width:15,depth:12});valid(g);let {rooms,doors,furniture}=g.metadata;assert.equal(rooms.length,6);assert.equal(doors.length,6);for(const item of furniture){let r=rooms.find(r=>r.id===item.room);assert(item.x-item.width/2>r.x0);assert(item.x+item.width/2<r.x1);assert(item.z-item.depth/2>r.z0);assert(item.z+item.depth/2<r.z1)}});
test('road mesh conforms to supplied heightfield, invalid path rejected',()=>{let g=run(cityNodes,'road',{width:2,points:[[0,0,0],[0,0,5],[5,0,10]]},{terrain:{width:2,size:30,heights:[1,1,1,1]}});valid(g);assert(g.parts.every(p=>p.positions.every((y,i)=>i%3!==1||y>=1)));assert.throws(()=>run(cityNodes,'road',{points:[[0,0,0],[0,0,0]]}))});
test('seeded city has connected streets and nonoverlapping parcels',()=>{const p={blocks:3,blockSize:18,density:.9};let a=run(cityNodes,'city',p);valid(a);assert(a.metadata.parcels.length>4);assert(a.metadata.streets.length===8);assert.notDeepEqual(a,run(cityNodes,'city',p,{},24));for(let i=0;i<a.metadata.parcels.length;i++)for(let j=0;j<i;j++){let a0=a.metadata.parcels[i],b=a.metadata.parcels[j];assert(a0.x1<=b.x0||b.x1<=a0.x0||a0.z1<=b.z0||b.z1<=a0.z0)}});
test('door opening is not just metadata: no opaque wall face crosses doorway ray',()=>{
 const g=run(architectureNodes,'building',{width:10,depth:8,windows:3,floors:1});
 const wall=g.parts.find(p=>p.material==='brick');let hits=0;
 for(let k=0;k<wall.indices.length;k+=3){const [a,b,c]=Array.from(wall.indices.slice(k,k+3),i=>Array.from(wall.positions.slice(i*3,i*3+3)));
 if(Math.max(a[2],b[2],c[2])>-3.8)continue;
 const den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(Math.abs(den)<1e-9)continue;
 const u=((b[1]-c[1])*(0-c[0])+(c[0]-b[0])*(1-c[1]))/den,v=((c[1]-a[1])*(0-c[0])+(a[0]-c[0])*(1-c[1]))/den;
 if(u>=0&&v>=0&&u+v<=1)hits++;
 }assert.equal(hits,0);
});
test('hip roof supports broad shallow footprint; stairs have exact nominal rise/run; cancellation works',()=>{
 valid(run(architectureNodes,'building',{width:16,depth:4,roof:'hip'}));let s=run(architectureNodes,'stairs',{height:3,run:4,steps:12});valid(s);assert.equal(s.metadata.tread,4/12);assert.equal(s.metadata.rise,.25);const signal=AbortSignal.abort();assert.throws(()=>architectureNodes.city.run({params:{},seed:2,signal}));assert.throws(()=>run(cityNodes,'city',{blocks:12,chunkX:-1,chunkZ:-1}));assert.throws(()=>run(layoutNodes,'floorPlan',{width:8,rooms:20}));
});
test('chunk and LOD selection preserve exact parcel identities, geometry has finite winding',()=>{
 const p={blocks:2,blockSize:24,density:1,lod:1};let world=run(cityNodes,'city',p);const chunkParcels=[];for(let x=0;x<2;x++)for(let z=0;z<2;z++){const c=run(cityNodes,'city',{...p,chunkX:x,chunkZ:z});valid(c);chunkParcels.push(...c.metadata.parcels)}assert.deepEqual(world.metadata.parcels,chunkParcels);assert.deepEqual(world.metadata.parcels,run(cityNodes,'city',{...p,lod:2}).metadata.parcels);
});
test('typed rectangular heightfield coverage and road face orientation',()=>{
 const terrain={width:4,height:3,origin:[-10,-10],spacing:10,heights:Float32Array.from({length:12},(_,i)=>i%4)};
 let g=run(cityNodes,'road',{width:2,sidewalk:0,lanes:1,points:[[0,0,-5],[0,0,5]]},{terrain});valid(g);for(const p of g.parts)for(let i=0;i<p.indices.length;i+=3){const a=p.indices[i]*3,d=p.indices[i+1]*3,e=p.indices[i+2]*3;const y=(p.positions[d+2]-p.positions[a+2])*(p.positions[e]-p.positions[a])-(p.positions[d]-p.positions[a])*(p.positions[e+2]-p.positions[a+2]);assert(y>0)}
 assert.throws(()=>run(cityNodes,'road',{width:2,points:[[0,0,0],[30,0,5]]},{terrain}),/outside terrain/);
});
test('facade details and roof covering are 3D, editable and bounded',()=>{
 const plain=run(architectureNodes,'building',{width:12,depth:8,detail:0,floors:1});
 const rich=run(architectureNodes,'building',{width:12,depth:8,detail:2,floors:1,roof:'gable'});
 valid(rich);
 assert(rich.parts.some(p=>p.material==='roofTrim'));
 assert(rich.parts.some(p=>p.material==='trim'));
 assert(rich.parts.reduce((a,p)=>a+p.indices.length,0)>plain.parts.reduce((a,p)=>a+p.indices.length,0));
 assert(rich.metadata.details.roofBattens>0);
});
test('L footprint truly omits the upper right notch and ruins have actual broken walls',()=>{
 const l=run(architectureNodes,'building',{width:12,depth:10,footprint:'l',roof:'flat',detail:1,floors:1});
 valid(l);assert.equal(l.metadata.footprint.length,6);
 for(const part of l.parts.filter(p=>p.material==='floor'||p.material==='foundation'))for(let i=0;i<part.indices.length;i+=3){
 let v=Array.from(part.indices.slice(i,i+3),k=>[part.positions[k*3],part.positions[k*3+2]]);
 assert(!(v.every(p=>p[0]>1&&p[1]>1)));
 }
 const ruins=run(architectureNodes,'building',{width:12,depth:8,style:'stone',damage:.7,floors:1});
 valid(ruins);assert(ruins.metadata.details.brokenWalls>0);
 assert(!ruins.parts.some(p=>p.material==='roof'));
 assert(!ruins.parts.some(p=>p.material==='glass'));
});
test('interior furniture includes diverse procedural shapes and validated clearances',()=>{
 let g=run(layoutNodes,'floorPlan',{width:18,depth:12,rooms:6,style:'horror'});valid(g);
 assert(new Set(g.metadata.furniture.map(f=>f.kind)).size>=4);
 assert(g.metadata.walkability.checked);
 assert.equal(g.metadata.walkability.unreachable.length,0);
});
test('radial city network has explicit connected nonorthogonal spokes and bounded detached parcels',()=>{
 const g=run(cityNodes,'city',{network:'radial',blocks:2,blockSize:24,roadWidth:4,density:1,lod:1});
 valid(g);assert.equal(g.metadata.network,'radial');assert(g.metadata.junctions.length>=9);assert(g.metadata.streets.some(e=>e.kind==='ring'));assert(g.metadata.streets.some(e=>e.kind==='spoke'));assert(g.metadata.parcels.length>4);
 const nodes=new Set(g.metadata.junctions.map(j=>j.id));for(const e of g.metadata.streets){assert(nodes.has(e.from));assert(nodes.has(e.to));} 
 const seen=new Set([g.metadata.junctions[0].id]);for(let p=0;p<nodes.size;p++)for(const e of g.metadata.streets){if(seen.has(e.from))seen.add(e.to);if(seen.has(e.to))seen.add(e.from)}assert.equal(seen.size,nodes.size);
});
test('staggered room polygons have angled walls and connectivity; complete horror house shares one floor',()=>{
 const g=run(layoutNodes,'floorPlan',{width:18,depth:13,rooms:6,style:'horror',layout:'staggered'});valid(g);assert(g.metadata.rooms.some(r=>Math.abs(r.polygon[2][0]-r.polygon[1][0])>.01));assert.equal(g.metadata.walkability.unreachable.length,0);
 const house=run(architectureNodes,'horrorHouse',{width:16,depth:13,rooms:6,detail:1,cutaway:true});valid(house);
 assert.equal(house.metadata.interior.rooms.length,6);assert(house.metadata.interior.furniture.length>=6);assert(!house.parts.some(p=>p.material==='roof'));assert.equal(house.parts.filter(p=>p.material==='floor').length,1);assert(house.metadata.openings.some(o=>o.kind==='door'&&o.side==='left'));
});
test('radial city parcels retain clearance from every street; deterministic with seeds',()=>{
 const p={network:'radial',blocks:2,blockSize:24,spokes:8,roadWidth:4,density:1,lod:1};
 const g=run(cityNodes,'city',p),j=new Map(g.metadata.junctions.map(n=>[n.id,n]));
 assert.deepEqual(g,run(cityNodes,'city',p));assert.notDeepEqual(g,run(cityNodes,'city',p,{},24));
 for(const a of g.metadata.parcels){let x=(a.x0+a.x1)/2,z=(a.z0+a.z1)/2,r=Math.hypot(a.x1-x,a.z1-z);for(const e of g.metadata.streets){const A=j.get(e.from),B=j.get(e.to),dx=B.x-A.x,dz=B.z-A.z,t=Math.max(0,Math.min(1,((x-A.x)*dx+(z-A.z)*dz)/(dx*dx+dz*dz)));assert(Math.hypot(x-A.x-t*dx,z-A.z-t*dz)>=r+p.roadWidth/2+.8);}}
});
test('combined horror house is enclosed when roof enabled and exterior entry aligns with inner corridor',()=>{
 let g=run(architectureNodes,'horrorHouse',{cutaway:false});valid(g);assert(g.parts.some(p=>p.material==='roof'));const door=g.metadata.openings.find(o=>o.side==='left'&&o.kind==='door');assert.equal(door.center[1],0);assert(g.metadata.interior.corridor.z0<door.center[1]&&door.center[1]<g.metadata.interior.corridor.z1);assert(g.metadata.interior.walkability.checked);
});
test('custom concave polygon uses exact triangulated slab area and oriented wall openings',()=>{
 const poly=[[-6,-4],[4,-5],[7,-1],[1,0],[2,5],[-5,6]];
 const g=run(architectureNodes,'building',{footprint:'custom',points:poly,roof:'flat',detail:0,floors:1,entranceEdge:1});
 valid(g);assert.equal(g.metadata.footprint.length,poly.length);assert(g.metadata.openings.some(o=>o.kind==='door'&&o.edge===1));
 let area=0;for(let i=0;i<poly.length;i++){let a=poly[i],b=poly[(i+1)%poly.length];area+=(a[0]*b[1]-a[1]*b[0])/2;}
 const floor=g.parts.find(p=>p.material==='floor');let top=0;
 for(let i=0;i<floor.indices.length;i+=3){const [a,b,c]=Array.from(floor.indices.slice(i,i+3),j=>Array.from(floor.positions.slice(j*3,j*3+3)));if([a,b,c].every(v=>Math.abs(v[1]-.12)<1e-5))top+=Math.abs((b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]))/2;}
 assert(Math.abs(top-Math.abs(area))<1e-5);
 const reversed=run(architectureNodes,'building',{footprint:'custom',points:poly.slice().reverse(),roof:'flat',floors:1});valid(reversed);
 assert.throws(()=>run(architectureNodes,'building',{footprint:'custom',points:[[0,0],[4,4],[0,4],[4,0]],roof:'flat'}),/intersect|polygon/i);
 assert.throws(()=>run(architectureNodes,'building',{footprint:'custom',points:[[0,0],[1,0],[1,1]],roof:'flat'}),/edge|polygon/i);
});
test('general road network splits oblique crossing into shared junction and nonoverlapping road polygons',()=>{
 const a=[[-12,0,-4],[12,0,4]],b=[[2,0,-12],[-2,0,12]];
 const g=run(cityNodes,'roadNetwork',{paths:[a,b],width:3,sidewalk:.6,lanes:2});
 valid(g);let j=g.metadata.junctions.find(p=>p.degree===4);assert(j);assert(Math.abs(j.x)<1e-7&&Math.abs(j.z)<1e-7);assert.equal(g.metadata.streets.length,4);assert.equal(g.metadata.components,1);
 const road=g.parts.find(p=>p.material==='road'),areas=[];for(let i=0;i<road.indices.length;i+=3){const v=Array.from(road.indices.slice(i,i+3),j=>[road.positions[j*3],road.positions[j*3+2]]);areas.push(Math.abs((v[1][0]-v[0][0])*(v[2][1]-v[0][1])-(v[1][1]-v[0][1])*(v[2][0]-v[0][0]))/2);}
 assert(areas.reduce((a,b)=>a+b,0)>50);assert(g.metadata.junctions.every(j=>j.radius>=0));
});
test('road network rejects overlap, near-touch and grade separated intersections',()=>{
 assert.throws(()=>run(cityNodes,'roadNetwork',{paths:[[[0,0,0],[10,0,0]],[[2,0,0],[8,0,0]]]}),/overlap/i);
 assert.throws(()=>run(cityNodes,'roadNetwork',{paths:[[[-12,0,0],[12,0,0]],[[0,3,-12],[0,3,12]]]}),/grade/i);
 assert.throws(()=>run(cityNodes,'roadNetwork',{paths:[[[0,0,0],[15,0,0]],[[0,0,1],[15,0,1]]]}),/clearance/i);
});
test('road network conforms to typed terrain and supports T junction',()=>{
 const t={width:5,height:5,origin:[-20,-20],spacing:10,heights:Float32Array.from({length:25},(_,i)=>i%5)};
 const g=run(cityNodes,'roadNetwork',{paths:[[[-15,0,0],[15,0,0]],[[0,0,0],[0,0,15]]],width:3,sidewalk:.5,lanes:2},{terrain:t});valid(g);
 assert(g.metadata.junctions.some(j=>j.degree===3));assert(g.parts.every(p=>p.positions.every((v,i)=>i%3!==1||v>=.1)));assert.equal(g.metadata.components,1);
});
test('constraint floorplan partitions area, satisfies named adjacency, actual door graph, and rejects impossible constraints',()=>{
 const p={layout:'constraint',width:16,depth:12,rooms:5,minRoomSize:3,minRoomArea:10,requiredAdjacency:[[0,1],[1,2],[2,3]],furnished:false};
 const g=run(layoutNodes,'floorPlan',p);valid(g);assert.equal(g.metadata.rooms.length,5);assert.equal(g.metadata.walkability.unreachable.length,0);assert(g.metadata.doors.some(d=>d.connects===1&&d.room===0||d.connects===0&&d.room===1));assert.equal(g.metadata.rooms.reduce((a,r)=>a+(r.x1-r.x0)*(r.z1-r.z0),0),192);
 assert.deepEqual(g,run(layoutNodes,'floorPlan',p));assert.throws(()=>run(layoutNodes,'floorPlan',{...p,width:8,depth:8,minRoomArea:25}),/constraint|area/i);
});
