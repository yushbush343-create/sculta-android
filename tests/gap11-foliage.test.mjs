import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as f from '../app/src/main/assets/js/pg-foliage.mjs';
const tris=g=>g.parts.reduce((n,p)=>n+p.indices.length/3,0);
function validate(g){
  assert.ok(g.parts.length>0);
  for(const p of g.parts){
    assert.ok(p.positions instanceof Float32Array);
    assert.ok(p.indices instanceof Uint32Array);
    assert.equal(p.uv.length,p.positions.length/3*2);
    for(const x of p.positions) assert.ok(Number.isFinite(x));
    for(const i of p.indices) assert.ok(i<p.positions.length/3);
    for(let i=0;i<p.indices.length;i+=3){
      const [a,b,c]=p.indices.slice(i,i+3).map(v=>v*3);
      const u=[0,1,2].map(j=>p.positions[b+j]-p.positions[a+j]),v=[0,1,2].map(j=>p.positions[c+j]-p.positions[a+j]);
      assert.ok(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])>1e-10,'degenerate triangle');
    }
  }
}
test('deterministic detailed grammar tree responds to seed and species',()=>{
  const a=f.generateTree({species:'oak'},11);
  validate(a);assert.ok(tris(a)>200);
  assert.deepEqual(a,f.generateTree({species:'oak'},11));
  assert.notDeepEqual(a,f.generateTree({species:'oak'},12));
  assert.notDeepEqual(a,f.generateTree({species:'pine'},11));
  assert.ok(a.metadata.branches>10);
});
test('colonization produces bounded connected growth rather than identical grammar',()=>{
  const a=f.generateTree({algorithm:'colonization',height:4},1),b=f.generateTree({algorithm:'grammar',height:4},1);
  validate(a);assert.notDeepEqual(a.parts,b.parts);assert.ok(a.metadata.branches>8);
  assert.ok(a.metadata.branches<512);
});
test('LOD reduces geometry and winter removes deciduous foliage',()=>{
  const a=f.generateTree({species:'oak',lod:0},9),b=f.generateTree({species:'oak',lod:1},9),c=f.generateTree({species:'oak',lod:2},9);
  assert.ok(tris(c)<tris(b)&&tris(b)<tris(a));validate(b);validate(c);
  const winter=f.generateTree({species:'oak',season:'winter'},9);
  assert.ok(!winter.parts.some(p=>p.material==='leaves'));assert.ok(a.parts.some(p=>p.material==='leaves'));
  const fall=f.generateTree({species:'oak',season:'autumn'},9);
  assert.notDeepEqual(fall.parts.find(p=>p.material==='leaves').color,a.parts.find(p=>p.material==='leaves').color);
});
test('grass fern flower and shrub are distinct finite closed meshes',()=>{
  const shapes=['grass','fern','flower','shrub'].map(species=>f.generatePlant({species},15));
  shapes.forEach(validate);assert.equal(new Set(shapes.map(tris)).size,4);
  for(const g of shapes)for(const p of g.parts){
    const keys=new Map();
    for(let i=0;i<p.indices.length;i+=3)for(let j=0;j<3;j++){
      const a=p.indices[i+j],b=p.indices[i+(j+1)%3],key=[a,b].sort((a,b)=>a-b).join(':');keys.set(key,(keys.get(key)??0)+1);
    }
    assert.ok([...keys.values()].every(n=>n===2));
  }
});
test('invalid params and hard branch bounds rejected transactionally',()=>{
  for(const p of [{height:0},{lod:9},{branches:99},{algorithm:'garbage'},{radius:NaN}])assert.throws(()=>f.generateTree(p,1));
  assert.throws(()=>f.generatePlant({leaves:300},0));
  assert.throws(()=>f.generateTree({},1,{aborted:true}),/abort/i);
});
test('low detail tips stay attached to retained visible branches',()=>{
 const g=f.generateTree({species:'oak',lod:2},1),b=g.parts.find(p=>p.material==='bark'),l=g.parts.find(p=>p.material==='leaves');
 for(let i=0;i<l.positions.length;i+=18){
   const c=[0,1,2].map(k=>(l.positions[i+k]+l.positions[i+3+k])*.5);
   let dist=Infinity;
   for(let j=0;j<b.positions.length;j+=3)dist=Math.min(dist,Math.hypot(c[0]-b.positions[j],c[1]-b.positions[j+1],c[2]-b.positions[j+2]));
   assert.ok(dist<.7,'detached foliage at LOD2');
 }
});
test('main trunk is a continuous indexed shell with enough leafy canopy',()=>{
 const g=f.generateTree({species:'oak',height:5,lod:0},42),b=g.parts.find(p=>p.material==='bark'),l=g.parts.find(p=>p.material==='leaves');
 // A continuous trunk has >60 connected vertices without disconnected cylinder caps.
 const adjacent=Array.from({length:b.positions.length/3},()=>[]);
 for(let i=0;i<b.indices.length;i+=3)for(let j=0;j<3;j++){const a=b.indices[i+j],z=b.indices[i+(j+1)%3];adjacent[a].push(z);adjacent[z].push(a);}
 const seen=new Set([0]),todo=[0];while(todo.length){for(const j of adjacent[todo.pop()])if(!seen.has(j)){seen.add(j);todo.push(j);}}
 assert.ok(seen.size>60,'main trunk still segmented');
 assert.ok(l.indices.length/3>3000,'canopy too sparse');
});
test('oak crown foliage spans the interior rather than terminal tufts only',()=>{
 const g=f.generateTree({species:'oak',lod:0},12),b=g.parts.find(p=>p.material==='bark'),l=g.parts.find(p=>p.material==='leaves');
 let maxR=0;for(let i=0;i<b.positions.length;i+=3){maxR=Math.max(maxR,Math.hypot(b.positions[i],b.positions[i+2]));}
 let inner=0,outer=0;
 for(let i=0;i<l.positions.length;i+=18){const c=[0,1,2].map(k=>(l.positions[i+k]+l.positions[i+3+k])*.5),r=Math.hypot(c[0],c[2]);
   if(c[1]>2&&r<maxR*.6)inner++;if(r>maxR*.6)outer++;}
 assert.ok(inner>300&&outer>300,'no interior/outer canopy coverage: '+inner+'/'+outer);
 const pine=f.generateTree({species:'pine',lod:0},12),oak=f.generateTree({species:'oak',lod:0},12);
 const width=g=>{let w=0;for(const p of g.parts)for(let i=0;i<p.positions.length;i+=3)w=Math.max(w,Math.hypot(p.positions[i],p.positions[i+2]));return w;};
 assert.ok(width(pine)>0&&width(oak)>0);assert.notDeepEqual(pine.parts,oak.parts);
});
test('preview instance packets include deterministic source recipe for lower LODs',async()=>{
 const {buildFoliageInstances}=await import('../app/src/main/assets/js/pg-scatter.mjs');
 const packet=buildFoliageInstances([{id:'x',x:0,y:0,z:0,species:'pine',scale:1,rotation:.2}],{lod:0},8);
 assert.ok(packet.groups.every(g=>g.recipe?.species==='pine'&&Number.isInteger(g.recipe.seed)&&g.recipe.branches===9&&g.recipe.depth===3));
 const groups=new Set(packet.groups.map(g=>g.recipe.seed));assert.equal(groups.size,1);
});
test('medium forest tier retains distributed branch foliage within a mobile mesh budget',()=>{
 for(const species of ['oak','pine','willow']){
   const g=f.generateTree({species,lod:1,branches:6,depth:2},71),b=g.parts.find(p=>p.material==='bark'),l=g.parts.find(p=>p.material==='leaves');
   assert.ok(l.indices.length/3>=1200,'underdetailed medium-tier crown '+species);
   assert.ok(tris(g)<5000,'medium tree exceeds foliage budget '+species);
   assert.ok(l.indices.length>b.indices.length*.75,'sparse branch foliage '+species);
   validate(g);
 }
});
