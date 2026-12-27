import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BoxGeometry,PlaneGeometry,Matrix4} from '../app/src/main/assets/vendor/three/build/three.core.js';
import {createModifier,evaluateModifierStack as run} from '../app/src/main/assets/js/modifier-core.mjs';
import {TREE_KINDS,MAKE_LIMITS,textMesh,treeMesh,scatterMesh} from '../app/src/main/assets/js/make-core.mjs';

const fonts=['sans','serif'].map(f=>JSON.parse(readFileSync(new URL(`../app/src/main/assets/fonts/droid-${f}-bold.json`,import.meta.url))));
const data=g=>({positions:Array.from(g.attributes.position.array),normals:Array.from(g.attributes.normal.array),uv:Array.from(g.attributes.uv.array),indices:Array.from(g.index.array)});
function measure({positions:p,indices:t}) {
  let volume=0;const low=[1e9,1e9,1e9],high=[-1e9,-1e9,-1e9],edges=new Map(),key=i=>[0,1,2].map(k=>p[3*i+k]).join();
  p.forEach((x,i)=>{low[i%3]=Math.min(low[i%3],x);high[i%3]=Math.max(high[i%3],x);});
  for(let i=0;i<t.length;i+=3) for(let j=0;j<3;j++) {
    const [a,b,c]=[3*t[i],3*t[i+1],3*t[i+2]];
    volume+=p[a+j]*(p[b+(j+1)%3]*p[c+(j+2)%3]-p[b+(j+2)%3]*p[c+(j+1)%3])/6;
    const u=key(t[i+j]),v=key(t[i+(j+1)%3]);
    if(edges.get(v+'|'+u)) edges.set(v+'|'+u,edges.get(v+'|'+u)-1); else edges.set(u+'|'+v,(edges.get(u+'|'+v)??0)+1);
  }
  return {volume,low,high,open:[...edges.values()].filter(Boolean).length};
}
const box=data(new BoxGeometry(2,2,2)),mod=(type,more)=>({...createModifier(type,type),...more});

test('smooth subdivision matches the Catmull-Clark cube and keeps sharp edges and open borders',()=>{
  const one=run(box,[mod('subsurf',{levels:1})]),r=measure(one);
  assert.equal(one.indices.length/3,48); assert.equal(r.open,0);
  // Cube corner (1,1,1): F=1/3, R=2/3, n=3 gives 5/9. Face centres stay at 1.
  const points=new Set(); for(let i=0;i<one.positions.length;i+=3) points.add([...one.positions.slice(i,i+3)].map(x=>Math.abs(x).toFixed(4)).sort().join());
  assert.deepEqual([...points].sort(),['0.0000,0.0000,1.0000','0.0000,0.7500,0.7500','0.5556,0.5556,0.5556']);
  assert.ok(Math.abs(measure(run(box,[mod('subsurf',{levels:3,sharp:60})])).volume-8)<1e-5);
  const flat=run(data(new PlaneGeometry(2,2)),[mod('subsurf',{levels:2})]); assert.ok(flat.positions.every((x,i)=>i%3<2||x===0)); assert.equal(flat.uv.length,flat.positions.length/3*2);
  assert.throws(()=>run(box,[mod('subsurf',{levels:5})]));
});
test('letters are closed solids of the asked size',()=>{
  for(const font of fonts) for(const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!?&%#@') { const r=measure(textMesh(font,{text:c,size:3})); assert.equal(r.open,0,c); assert.ok(r.volume>0,c); assert.ok(Math.abs(r.low[1])<1e-6); }
  const H=measure(textMesh(fonts[0],{text:'H',size:10,depth:.5,bevel:0})); assert.ok(H.high[1]>6.5&&H.high[1]<11,String(H.high)); assert.ok(Math.abs(H.high[2]-H.low[2]-5)<1e-3);
  assert.throws(()=>textMesh(fonts[0],{text:'  '}),/Type some text/); assert.throws(()=>textMesh(fonts[0],{text:'\u{1F600}'}),/no /); assert.throws(()=>textMesh(fonts[0],{text:'a'.repeat(81)}),/80/);
});
test('trees repeat by seed, reach the asked height and stay in budget',()=>{
  for(const kind of TREE_KINDS) {
    const a=treeMesh({kind,seed:5,size:4}),r=measure(a);
    assert.deepEqual(a,treeMesh({kind,seed:5,size:4})); assert.notDeepEqual(a.positions,treeMesh({kind,seed:6,size:4}).positions);
    assert.ok(Math.abs(r.high[1]-4)<1e-6&&a.indices.length/3<=MAKE_LIMITS.triangles&&a.positions.every(Number.isFinite),kind);
    assert.ok(treeMesh({kind,leaves:0}).indices.length<a.indices.length,kind);
  }
  assert.throws(()=>treeMesh({kind:'cactus'}),/Choose/);
});
test('scatter stands copies on flat enough ground without overlap',()=>{
  const id=new Matrix4().toArray(),ground={...data(new BoxGeometry(20,1,20)),matrix:id},source={...box,matrix:new Matrix4().makeScale(.5,.5,.5).toArray()};
  const r=scatterMesh(source,ground,{count:20,vary:0,seed:3}); assert.equal(r.copies,20); assert.equal(r.indices.length,20*36);
  const m=measure(r); assert.ok(Math.abs(m.volume-20)<1e-3); assert.ok(Math.abs(m.low[1]-.5)<1e-6&&Math.abs(m.high[1]-1.5)<1e-6);
  const mirrored=measure(scatterMesh({...box,matrix:new Matrix4().makeScale(-.5,.5,.5).toArray()},ground,{count:3})); assert.ok(mirrored.volume>0);
  assert.ok(scatterMesh(source,ground,{count:500}).copies<500);
  assert.throws(()=>scatterMesh(source,{...ground,matrix:new Matrix4().makeScale(0,1,1).toArray()}),/flat enough/); assert.throws(()=>scatterMesh(source,ground,{count:501}),/between/);
});
